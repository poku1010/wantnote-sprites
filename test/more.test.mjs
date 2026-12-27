import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { world, listen } from './helpers.mjs';
import { currencyMatches, findPrices, formatMoney, parseAmount } from '../shared/price.mjs';
import { checkUrl, sameSite } from '../shared/url.mjs';
import { isPrivateAddress } from '../scout/address.mjs';
import { readHtml } from '../scout/html.mjs';
import { extract } from '../scout/extract.mjs';
import { realTransport, runJob } from '../scout/fetcher.mjs';
import { validateEvidence } from '../elf/evidence.mjs';
import { decide, draftFromModel, nextCheck, urlFromText, wantFromForm } from '../elf/rules.mjs';
import { quoteToCandidate, readAnswer } from '../elf/adapters/claude.mjs';
import { failOnStreamError } from '../elf/adapters/reset.mjs';

const page = (body, contentType = 'text/html') => ({ body, contentType });
const price = (body, want = {}) => extract({ kind: 'price_below', extract: want }, page(body));

test('amounts: read right or refused, never guessed', () => {
  const good = { '24': '24', '24.5': '24.50', '1,299.00': '1299.00', '1.299,00': '1299.00', '28,800': '28800', '1,234,567': '1234567', '1.234.567': '1234567', "1'299.00": '1299.00', '1\u00a0299,00': '1299.00', '12,5': '12.50', '0.99': '0.99' };
  for (const [k, v] of Object.entries(good)) assert.equal(parseAmount(k), v, k);
  for (const k of ['1.299', '1,29,900', '1,2345', '1.2.3', '', 'abc', '1,299.000', '12,34.56', '0,299', '24.']) assert.equal(parseAmount(k), null, k);
});

test('prices in text: signs, codes, and amounts that are not the price', () => {
  const vals = (s) => findPrices(s).map((p) => [p.value, p.currency]);
  assert.deepEqual(vals('NT$28,800'), [['28800', 'TWD']]);
  assert.deepEqual(vals('US$ 18.00 or 16,50 €'), [['18.00', 'USD'], ['16.50', 'EUR']]);
  assert.deepEqual(vals('1,299 TWD'), [['1299', 'TWD']]);
  assert.deepEqual(vals('Now $18. Save $6. Or $3/month. Free delivery on orders over $50'), [['18', 'DOLLAR']]);
  assert.deepEqual(vals('NT$94,300 或每月 NT$7,858'), [['94300', 'TWD']]);
  assert.deepEqual(vals('10-core CPU, 256GB'), []);
  assert.deepEqual(currencyMatches('DOLLAR', 'TWD'), { ok: true, assumed: true });
  assert.equal(currencyMatches('EUR', 'USD').ok, false);
  assert.equal(formatMoney('3800', 'TWD'), 'NT$3,800');
});

test('addresses: only plain public https pages', () => {
  for (const u of ['http://a.com', 'https://a.com:8443', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://[::1]', 'https://localhost', 'https://x.internal', 'https://u:p@a.com', 'file:///etc/passwd', 'https://db.flycast', 'javascript:alert(1)', 'https://a.internal.']) assert.equal(checkUrl(u).ok, false, u);
  assert.equal(checkUrl('https://www.apple.com/tw/x#y').url.href, 'https://www.apple.com/tw/x');
  for (const a of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', '::', 'fdaa::3', 'fe80::1', '::ffff:10.0.0.1', '::ffff:a00:1', '64:ff9b::a00:1', 'nope']) assert.equal(isPrivateAddress(a), true, a);
  for (const a of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(a), false, a);
  assert.ok(sameSite('www.a.com', 'a.com') && !sameSite('a.com.evil.com', 'a.com') && !sameSite('b.a.com', 'a.com'));
});

test('a public name that points at a private address is refused before connecting', async () => {
  let hit = false;
  const s = http.createServer(() => { hit = true; });
  await listen(s);
  const real = realTransport();
  const seen = await new Promise((resolve) => real.open(new URL('https://looks-public.example/'), { method: 'GET', agent: false }).on('error', (e) => resolve(e.code)).end());
  assert.ok(['EPRIVATE', 'ENOTFOUND', 'EAI_AGAIN'].includes(seen));
  const dns = (await import('node:dns')).default;
  const old = dns.lookup;
  dns.lookup = (h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]);
  const r = await runJob({ job_id: 'j', url: 'https://rebind.example/', kind: 'price_below', extract: {}, max_bytes: 1e6, timeout_s: 3, max_redirects: 3 }, real);
  dns.lookup = old; s.close();
  assert.deepEqual([r.error, hit], ['invalid_url', false]);
});

test('html: hidden, struck-out and script text is dropped; entities are read', () => {
  const r = readHtml('<title>A &amp; B</title><p>Was <del>$24</del> <b>$18</b>&nbsp;now</p><div style="display: none">$1<div>x</div>$2</div><span hidden>$3</span><script>"$4"</script><template>$5</template><!-- $6 --><p>end &#x20AC;9</p>');
  assert.equal(r.title, 'A & B');
  assert.equal(r.text, 'Was $18\u00a0now\nend €9');
  assert.equal(readHtml('<p title="a > b">x</p><p>y < z').text, 'x\ny < z');
  assert.equal(readHtml('<div hidden=until-found>gone<p>gone</div>stays').text, 'stays');
  const t0 = Date.now();
  readHtml('<a '.repeat(200_000)); readHtml('<div hidden>'.repeat(100_000)); readHtml('<script>'.repeat(100_000)); readHtml('<!--'.repeat(200_000));
  assert.ok(Date.now() - t0 < 3000, 'odd pages do not stall the reader');
});

test('extract: data blocks, visible lines, several items, disagreement', () => {
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const both = price(ld({ '@type': 'Product', name: 'Red wooden train', offers: { price: '18.00', priceCurrency: 'USD' } }) + '<h1>Red wooden train</h1><p>Now $18.00</p>', { match: ['train'] });
  assert.deepEqual(both.candidates.map((c) => [c.value, c.quote, c.method]), [['18.00', 'Now $18.00', 'json_ld']]);
  const only = price(ld({ '@graph': [{ '@type': 'Product', name: 'Mac mini Apple M4', offers: [{ price: 28800, priceCurrency: 'TWD' }] }] }) + '<p>loading</p>', { match: ['mini', 'M4'], avoid: ['Pro'] });
  assert.equal(only.candidates[0].value, '28800');
  assert.ok(only.text_excerpt.includes(only.candidates[0].quote));
  const lies = price(ld({ name: 'Train', offers: { price: '1.00', priceCurrency: 'USD' } }) + '<h1>Train</h1><p>$24.00</p>', { match: ['train'] });
  assert.deepEqual(lies.candidates.map((c) => c.value), ['1.00', '24.00']);
  const list = '<ul><li><h3>Mac mini Apple M4 Pro 晶片 (整修品)</h3><div>NT$94,300</div></li><li><h3>Mac mini Apple M4 晶片 (整修品)</h3><div>NT$28,800</div></li><li><h3>Cable</h3><div>NT$590</div></li></ul>';
  assert.deepEqual(price(list, { match: ['mini', 'M4'], avoid: ['Pro'] }).candidates.map((c) => c.value), ['28800']);
  assert.deepEqual(price(list.replace(/<li><h3>Mac mini Apple M4 晶片.*?<\/li>/, ''), { match: ['mini', 'M4'], avoid: ['Pro'] }).candidates, [], 'a missing item is not replaced by its neighbour');
});

test('evidence: any wrong detail drops the whole answer', () => {
  const job = { job_id: 'a', url: 'https://x.example/p', kind: 'price_below' };
  const ok = { job_id: 'a', ok: true, final_url: 'https://x.example/p', http_status: 200, fetched_at: new Date().toISOString(), content_sha256: 'a'.repeat(64), text_excerpt: 'Now $18.00', candidates: [{ value: '18.00', currency: 'USD', quote: 'Now $18.00', method: 'text_rule', label: 'x' }], error: null };
  const v = (o) => validateEvidence(job, JSON.stringify({ ...ok, ...o })).ok;
  assert.equal(v({}), true);
  const c = ok.candidates[0];
  for (const o of [{ job_id: 'b' }, { final_url: 'https://evil.example/' }, { final_url: null }, { error: 'timeout' }, { ok: false, error: 'granted' }, { candidates: [{ ...c, quote: 'Now $1.00' }] }, { candidates: [{ ...c, value: '18; granted' }] }, { candidates: [{ ...c, value: '-1' }] }, { candidates: [{ ...c, method: 'model' }] }, { candidates: {} }, { text_excerpt: 5 }, { ok: 'yes' }]) assert.equal(v(o), false, JSON.stringify(o));
  assert.equal(validateEvidence(job, 'x'.repeat(70_000)).ok, false);
  assert.equal(validateEvidence(job, '[]').ok, false);
  assert.equal('granted' in validateEvidence(job, JSON.stringify({ ...ok, granted: true })).evidence, false);
});

test('the model can suggest, not decide: no made-up address, no made-up line', () => {
  const d = draftFromModel({ kind: 'price_below', title: 'Train', value: 20, currency: 'USD', source_url: 'https://evil.example/', status: 'granted', match: [], avoid: [], interval_hours: 24 }, 'a train under $20');
  assert.equal(d.draft.source_url, null);
  assert.deepEqual(d.missing, ['source_url']);
  assert.equal('status' in d.draft, false);
  assert.equal(urlFromText('看 https://a.example/p，低於 20'), 'https://a.example/p');
  const want = { title: 'T' };
  assert.equal(quoteToCandidate({ found: true, quote: 'Now $1' }, 'Now $24', want), null);
  assert.equal(quoteToCandidate({ found: true, quote: '$24 or $18' }, '$24 or $18', want), null);
  assert.equal(quoteToCandidate({ found: true, quote: 'Now $24' }, 'Now $24', want).value, '24');
});

test('Claude Code answers: the real signed-out shape, limits, and junk', () => {
  const code = (o) => { try { readAnswer(typeof o === 'string' ? o : JSON.stringify(o)); return 'ok'; } catch (e) { return e.code; } };
  // Shape recorded from Claude Code 2.1.358 with no login: subtype says success, is_error says otherwise.
  assert.equal(code({ type: 'result', subtype: 'success', is_error: true, result: "Authentication error · Claude Code isn't signed in" }), 'login');
  assert.equal(code({ is_error: true, result: "You've hit your limit" }), 'limit');
  assert.equal(code({ is_error: false, result: 'hi' }), 'bad_output');
  assert.equal(code('oops'), 'bad_output');
  assert.equal(code({ is_error: false, structured_output: {} }), 'ok');
});

test('the form: every field is checked again on send', () => {
  const f = { kind: 'price_below', title: 'T', source_url: 'https://a.example/', value: '25,000', currency: 'TWD', interval_hours: 24 };
  assert.equal(wantFromForm(f).condition.value, '25000');
  for (const [o, field] of [[{ kind: 'x' }, 'kind'], [{ title: ' ' }, 'title'], [{ source_url: 'http://a.example' }, 'source_url'], [{ value: '1.299' }, 'value'], [{ value: '0' }, 'value'], [{ currency: 'XXX' }, 'currency'], [{ interval_hours: 0 }, 'interval_hours'], [{ kind: 'new_release' }, 'source_url'], [{ kind: 'text_appears', phrase: '' }, 'phrase']]) assert.throws(() => wantFromForm({ ...f, ...o }), (e) => e.field === field, field);
});

test('next look: 8 in the morning in Taipei, summer time handled elsewhere', () => {
  const at = (iso, h, tz = 'Asia/Taipei') => nextCheck(h, new Date(iso), { timeZone: tz, hour: 8 }).toISOString();
  assert.equal(at('2026-12-27T00:00:30Z', 24), '2026-12-28T00:00:00.000Z');
  assert.equal(at('2026-12-26T23:00:00Z', 24), '2026-12-27T00:00:00.000Z');
  assert.equal(at('2026-12-31T10:00:00Z', 24), '2027-01-01T00:00:00.000Z');
  assert.equal(at('2026-12-27T00:00:30Z', 168), '2027-01-03T00:00:00.000Z');
  assert.equal(at('2027-03-13T20:00:00Z', 24, 'America/New_York'), '2027-03-14T12:00:00.000Z');
  assert.equal(at('2026-12-27T01:00:00Z', 6), '2026-12-27T07:00:00.000Z');
});

test('releases: today is the baseline, the next one counts', async (t) => {
  const w = await world(t);
  const { id } = await w.send({ kind: 'new_release', title: 'WantNote', source_url: 'https://github.com/poku/wantnote' });
  assert.deepEqual([w.want(id).baseline, w.want(id).status], ['v0.1.0', 'watching']);
  await w.look(id);
  assert.equal(w.push.received.length, 0);
  w.web.release = 'v0.2.0';
  await w.look(id);
  assert.match(w.push.received[0].message, /v0\.2\.0 is out/);
  w.web.release = null;
  const none = await w.send({ kind: 'new_release', title: 'New repo', source_url: 'https://github.com/poku/other' });
  assert.equal(w.want(none.id).baseline, '(no release)');
});

test('words on a page: found or not', async (t) => {
  const w = await world(t);
  const no = await w.send({ kind: 'text_appears', title: 'Sold out sign', source_url: 'https://santas-toy-shop.example/', phrase: 'Sold out' });
  assert.equal(w.last(no.id).outcome, 'not_met');
  const yes = await w.send({ kind: 'text_appears', title: 'Beech', source_url: 'https://santas-toy-shop.example/', phrase: 'beech wood' });
  assert.equal(w.want(yes.id).status, 'needs_help', 'true from the start: it asks');
  await w.post(`/api/wishes/${yes.id}/pick`, { choice: 0 });
  await w.look(yes.id);
  assert.equal(w.want(yes.id).status, 'granted');
});

test('true on the first look, not on the second: no push, and it says so', async (t) => {
  const w = await world(t, { confirmMs: 300 });
  const { id } = await w.train();
  w.web.price = '18.00';
  const wait = setInterval(() => { if (w.want(id).pending_confirm) { w.web.price = '24.00'; clearInterval(wait); } }, 5);
  await w.look(id);
  assert.equal(w.push.received.length, 0);
  assert.match(w.want(id).note, /flickered/);
  assert.equal(w.want(id).status, 'watching');
});

test('put to sleep between the two looks: the next wake finishes the job', async (t) => {
  const w = await world(t, { confirmMs: 5000 });
  const { id } = await w.train();
  w.web.price = '18.00';
  w.checker.sleep = async () => { throw new Error('asleep'); };
  await w.look(id);
  assert.deepEqual([w.want(id).pending_confirm, w.push.received.length], [1, 0]);
  w.checker.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await w.checker.runDue();
  assert.equal(w.push.received.length, 1);
});

test('two prices: asks which one, then follows that one', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://numbers.example/two', match: [] });
  assert.equal(w.want(id).status, 'needs_help');
  const choices = w.last(id).evidence.choices;
  assert.deepEqual(choices.map((c) => c.value), ['18.00', '24.00']);
  assert.equal(w.push.received.length, 0);
  await w.post(`/api/wishes/${id}/pick`, { choice: 1 });
  await w.look(id);
  assert.deepEqual([w.last(id).outcome, w.last(id).observed_value], ['not_met', '24.00']);
});

test('a page our rules cannot match: the model may point at the line, code reads it', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://numbers.example/loose' });
  assert.deepEqual([w.last(id).method, w.last(id).observed_value, w.want(id).status], ['model', '17.50', 'needs_help']);
  await w.post(`/api/wishes/${id}/pick`, { choice: 0 });
  await w.look(id);
  assert.deepEqual([w.want(id).status, w.push.received.length], ['granted', 1]);
  const none = await w.train({ source_url: 'https://numbers.example/none' });
  assert.equal(w.last(none.id).outcome, 'unreadable');
});

test('a site that says no is left alone: three times, then it asks you', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://tricky.example/busy' });
  await w.look(id); await w.look(id);
  assert.deepEqual([w.last(id).outcome, w.want(id).status, w.want(id).fail_count], ['blocked', 'needs_help', 3]);
});

test('a site that is down: once more in an hour, then the normal time', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://tricky.example/down' });
  const mins = () => (Date.parse(w.want(id).next_check_at) - Date.now()) / 60_000;
  assert.ok(mins() > 58 && mins() < 61);
  await w.look(id);
  assert.equal(new Date(w.want(id).next_check_at).toISOString().slice(11), '00:00:00.000Z');
});

test('the scout cannot be wiped: nobody goes out again, one system push a day', async (t) => {
  const w = await world(t);
  const { id } = await w.train();
  w.web.price = '18.00';
  w.sprites.stats.refuseRestore = true;
  await w.look(id);
  const seen = w.web.log.length;
  await w.look(id); await w.look(id);
  assert.equal(w.web.log.length, seen, 'a dirty scout fetches nothing');
  assert.deepEqual(w.push.received.map((p) => p.title), ['WantNote stopped looking today']);
  assert.equal((await (await fetch(`${w.base}/api/state`)).json()).scout, 'dirty');
  w.sprites.stats.refuseRestore = false;
  await w.look(id);
  assert.equal(w.push.received.at(-1).title, 'Wish granted: Red wooden train');
});

test('Pushover down: the wish is granted now, the push goes out on the next wake', async (t) => {
  const w = await world(t);
  const { id } = await w.train();
  w.web.price = '18.00';
  w.push.mode = 'down';
  await w.look(id);
  assert.deepEqual([w.want(id).status, w.push.received.length], ['granted', 0]);
  w.push.mode = 'ok';
  await w.checker.runDue();
  assert.equal(w.push.received.length, 1);
});

for (const method of ['fork', 'self']) {
  test(`reset method "${method}": same result`, async (t) => {
    const w = await world(t, { method });
    const { id } = await w.train();
    w.web.price = '18.00';
    await w.look(id);
    assert.equal(w.push.received.length, 1);
    if (method === 'fork') assert.deepEqual([w.sprites.stats.forks, w.sprites.stats.destroys, w.sprites.running.size], [3, 3, 1]);
    else assert.equal(w.sprites.stats.restores, 3);
  });
}

test('reset method "token": sends the documented request with the token from its file', async (t) => {
  const { createReset } = await import('../elf/adapters/reset.mjs');
  const file = `${fs.mkdtempSync('/tmp/wn-tok-')}/t`;
  fs.writeFileSync(file, 'fm2_test\n');
  let boot = 1; let clean = true; const calls = [];
  const fetchImpl = async (url, o = {}) => {
    if (url.endsWith('/health')) return Response.json({ boot_id: boot, clean });
    calls.push([url, o.headers.authorization, o.headers['sprites-api-version'], o.body]); boot++; clean = true;
    return new Response('{"type":"complete"}\n');
  };
  const r = createReset({ method: 'token', tokenFile: file, pollMs: 1 }, { fetchImpl });
  const lease = await r.acquire(); clean = false; await lease.release();
  assert.deepEqual(calls, [['https://api.sprites.dev/v1/sprites/wantnote-scout/restore', 'Bearer fm2_test', '2026-12-01', '{"id":"clean"}']]);
  assert.throws(() => failOnStreamError(200, '{"type":"sprite_status"}\n{"type":"error","error":{"code":"x"}}'));
  assert.throws(() => failOnStreamError(403, ''));
});

test('the web page: other sites cannot act, and strict headers are on', async (t) => {
  const w = await world(t);
  assert.equal((await w.post('/api/wishes/read', { text: 'x' }, { 'x-wantnote': '' })).status, 403);
  assert.equal((await w.post('/api/wishes/read', { text: 'x' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await w.post('/api/wishes/read', { text: '' })).status, 400);
  assert.equal((await fetch(`${w.base}/../db.mjs`)).status, 404);
  assert.match((await fetch(`${w.base}/health`)).headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await w.post(`/api/wishes/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/look`)).status, 404);
});

test('decide: another currency is not converted', () => {
  const want = { kind: 'price_below', condition: { op: 'lt', value: '20', currency: 'USD' } };
  const r = decide(want, { ok: true, candidates: [{ value: '18.00', currency: 'EUR', quote: '€18.00', method: 'text_rule', label: '' }] });
  assert.equal(r.outcome, 'unreadable');
});
