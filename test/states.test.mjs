// Interruptions, double presses and half-finished work: every wish is either looked at again or asks for help,
// and a grant reaches the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { until, world } from './helpers.mjs';
import { createReset } from '../elf/adapters/reset.mjs';
import { githubRepo } from '../elf/rules.mjs';

test('"Look now" on a wish that needs you still takes two looks and then grants', async (t) => {
  const w = await world(t);
  const { id } = await w.train();
  w.store.updateWant(id, { status: 'needs_help' });
  w.web.price = '18.00';
  await w.look(id);
  assert.deepEqual([w.want(id).status, w.push.received.length], ['granted', 1]);
  assert.deepEqual(w.store.checks(id).slice(0, 2).map((c) => c.attempt), [2, 1]);
});

test('paused during the first look: no push, and resuming starts from the first look again', async (t) => {
  const w = await world(t, { confirmMs: 300 });
  const { id } = await w.train();
  w.web.price = '18.00';
  const run = w.look(id);
  await until(() => w.want(id).pending_confirm);
  await w.post(`/api/wishes/${id}/pause`);
  await run;
  assert.deepEqual([w.want(id).status, w.push.received.length], ['paused', 0]);
  await w.post(`/api/wishes/${id}/resume`);
  const before = w.store.checks(id).length;
  await w.look(id);
  assert.deepEqual([w.store.checks(id).length - before, w.push.received.length], [2, 1]);
});

test('taken down in the middle of a run: the other wishes are still looked at, no push for the gone one', async (t) => {
  const w = await world(t, { confirmMs: 200 });
  const a = await w.train();
  const b = await w.train({ title: 'Second train' });
  w.web.price = '18.00';
  for (const x of [a, b]) w.store.updateWant(x.id, { next_check_at: new Date().toISOString() });
  const run = w.checker.runDue();
  await until(() => w.want(a.id).pending_confirm && w.want(b.id).pending_confirm);
  w.store.deleteWant(a.id);
  await run;
  assert.deepEqual(w.push.received.map((p) => p.title), ['Wish granted: Second train']);
});

test('one site with an unusable answer does not stop the others or cry wolf', async (t) => {
  const w = await world(t);
  const a = await w.train();
  const b = await w.train({ title: 'Second train' });
  const real = w.checker.sendJob;
  let n = 0;
  w.checker.sendJob = async (u, job) => (n++ < 2 ? '{"nonsense":true}' : real(u, job));
  w.web.price = '18.00';
  for (const x of [a, b]) w.store.updateWant(x.id, { next_check_at: new Date().toISOString() });
  const r = await w.checker.runDue();
  assert.equal(r.scout_down, undefined);
  assert.equal(w.push.received.length, 1);
  assert.equal(w.store.wants().filter((x) => x.fail_count === 1).length, 1);
});

test('pressing send twice hangs one wish', async (t) => {
  const w = await world(t);
  const draft_id = crypto.randomUUID();
  const a = await w.train({ draft_id });
  const b = await w.train({ draft_id });
  assert.deepEqual([a.id, w.store.wants().length], [b.id, 1]);
});

test('two runs cannot send the same push, and a send that never finished comes back later', async (t) => {
  const w = await world(t);
  w.store.queueNotification({ dedupe_key: 'x', title: 't', message: 'm' });
  const n = w.store.claimNotification();
  assert.equal(w.store.claimNotification(), null);
  w.store.db.prepare('UPDATE notifications SET sent_at = ? WHERE id = ?').run(new Date(Date.now() - 700_000).toISOString(), n.id);
  assert.equal(w.store.claimNotification().id, n.id);
});

test('a run that lost its turn stops without pushing', async (t) => {
  const w = await world(t, { confirmMs: 250 });
  const { id } = await w.train();
  w.web.price = '18.00';
  const run = w.look(id);
  await until(() => w.want(id).pending_confirm);
  w.store.db.prepare("UPDATE locks SET owner = 'someone else', expires_at = ?").run(Date.now() + 60_000);
  assert.equal((await run).steps.at(-1).busy, true);
  assert.equal(w.push.received.length, 0);
});

test('a grant and its push are saved together or not at all', async (t) => {
  const w = await world(t);
  const { id } = await w.train();
  assert.throws(() => w.store.grant(id, { status: 'granted' }, { dedupe_key: 'y', title: undefined, message: 'm' }));
  assert.equal(w.want(id).status, 'watching');
});

test('a scheduled run that needs you says so on the phone, once a day', async (t) => {
  const w = await world(t);
  const { id } = await w.train();
  w.web.price = '1.00';
  for (let i = 0; i < 2; i++) { w.store.updateWant(id, { status: 'watching', next_check_at: new Date().toISOString() }); await w.checker.runDue(); }
  assert.deepEqual(w.push.received.map((p) => p.title), ['Needs you: Red wooden train']);
  assert.match(w.push.received[0].message, /fell a lot/);
});

test('an address that keeps failing asks for help after five looks', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://tricky.example/down' });
  for (let i = 0; i < 4; i++) await w.look(id);
  assert.equal(w.want(id).status, 'needs_help');
});

test('two prices under one name: the pick holds, and a changed page asks again', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ title: 'Loco', source_url: 'https://numbers.example/twins', match: ['train'], value: '10' });
  assert.equal(w.last(id).evidence.choices.length, 2);
  await w.post(`/api/wishes/${id}/pick`, { choice: 1 });
  await w.look(id);
  assert.deepEqual([w.last(id).outcome, w.last(id).observed_value], ['not_met', '30.00']);
});

test('a scout that lies about being clean is wiped anyway', async () => {
  let restores = 0;
  const fetchImpl = async (url) => (url.endsWith('/health') ? Response.json({ boot_id: restores, clean: true }) : (restores++, new Response('{}')));
  const tokenFile = fileURLToPath(new URL('../package.json', import.meta.url)); // any readable file will do
  const r = createReset({ method: 'token', tokenFile, pollMs: 1 }, { fetchImpl });
  await r.acquire();
  assert.equal(restores, 0);
  await r.acquire({ mustWipe: true });
  assert.equal(restores, 1);
});

test('the elf remembers a scout it could not wipe, even after a restart', async (t) => {
  const w = await world(t);
  await w.train();
  assert.equal(w.store.getMeta('scout_out'), '0');
  w.sprites.stats.refuseRestore = true;
  await w.train();
  assert.equal(w.store.getMeta('scout_out'), '1');
});

test('fork: a copy left behind by a crash is deleted on the next run', async (t) => {
  const w = await world(t, { method: 'fork' });
  let left = 'wantnote-scout-job-old';
  const gone = [];
  const r = createReset(w.config.reset, { exec: async (_, a) => { gone.push(a.at(-1)); return w.sprites.exec(_, a).catch(() => ({ out: '', code: 0 })); }, ledger: { get: () => left, set: (v) => { left = v; } } });
  const lease = await r.acquire();
  assert.deepEqual([gone, left.startsWith('wantnote-scout-job-')], [['wantnote-scout-job-old'], true]);
  await lease.release();
  assert.equal(left, '');
});

test('a release wish without an address becomes a form, not an error', () => assert.equal(githubRepo(null), null));

test('sold out at a good price: not yet, and it says why', async (t) => {
  const w = await world(t);
  const { id } = await w.train({ source_url: 'https://numbers.example/gone' });
  assert.deepEqual([w.last(id).outcome, w.want(id).note], ['not_met', 'The page says it is sold out.']);
});

test('true on the very first look: it asks at once when the person is watching, and pushes only after their yes', async (t) => {
  const w = await world(t);
  w.web.price = '18.00';
  const { id, steps } = await w.train();
  assert.equal(w.want(id).status, 'needs_help');
  assert.ok(!steps.some((s) => s.step === 'confirm_wait'), 'no minute of waiting before a question');
  assert.equal(w.push.received.length, 0);
  await w.post(`/api/wishes/${id}/pick`, { choice: 0 });
  await w.look(id);
  assert.deepEqual([w.want(id).status, w.push.received.length], ['granted', 1]);
  await w.look(id);
  assert.equal(w.push.received.length, 1);
});

test('the picked item sells out between the two looks: no push', async (t) => {
  const w = await world(t, { confirmMs: 300 });
  const { id } = await w.train();
  w.store.updateWant(id, { condition: { ...w.want(id).condition, pick: { label: w.last(id).evidence.candidates[0].label, nth: 0, of: 1 }, vouched: '24.00' } });
  w.web.price = '18.00';
  const run = w.look(id);
  await until(() => w.want(id).pending_confirm);
  w.web.name = 'Blue wooden train';
  await run;
  assert.equal(w.push.received.length, 0);
});
