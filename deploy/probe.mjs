// Runs on the elf and tries one real part at a time, through the same code the app uses.
//   node deploy/probe.mjs health | job [url] | reset | claude | push
// Every probe ends with a line that starts with OK or FAIL. It never prints a key.
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../elf/config.mjs';
import { createReset } from '../elf/adapters/reset.mjs';
import { httpScout } from '../elf/adapters/scout-http.mjs';
import { pushover } from '../elf/adapters/pushover.mjs';
import { claudeCode } from '../elf/adapters/claude.mjs';
import { draftFromModel, sentence } from '../elf/rules.mjs';
import { validateEvidence } from '../elf/evidence.mjs';

const [what, arg] = process.argv.slice(2);
const config = loadConfig();
let scout = ''; // found by health()
const names = [`${config.reset.scoutName ?? 'wantnote-scout'}--default`, config.reset.scoutName ?? 'wantnote-scout'].map((n) => `http://fetch--${n}.sprite.internal`);
const secs = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;
const job = (url) => ({ job_id: randomUUID(), url, kind: 'text_appears', extract: { phrase: 'example' }, max_bytes: 2_000_000, timeout_s: 20, max_redirects: 3 });
const health = async () => {
  let last;
  for (const n of scout ? [scout] : names) {
    try { const r = await fetch(`${n}/health`, { signal: AbortSignal.timeout(60_000) }); const h = await r.json(); scout = n; return h; } catch (e) { last = e; }
  }
  throw last;
};

const probes = {
  async health() { const t = Date.now(); const h = await health(); if (!h.ok) throw new Error(JSON.stringify(h)); return `${new URL(scout).hostname} answered in ${secs(t)}, clean: ${h.clean}`; },
  async job() {
    await health();
    const j = job(arg ?? 'https://example.com/');
    const raw = await httpScout()(scout, j);
    const v = validateEvidence(j, raw);
    if (!v.ok) throw new Error(`the answer was not acceptable: ${v.why}`);
    if (!v.evidence.ok) throw new Error(`the scout said ${v.evidence.error} (${v.evidence.http_status ?? 'no status'})`);
    return `read ${v.evidence.final_url}, status ${v.evidence.http_status}`;
  },
  // Lease, fetch, wipe, and check that a new, clean scout is there. This is what every look does.
  async reset() {
    let left = '';
    const r = createReset(config.reset, { ledger: { get: () => left, set: (v) => { left = v; } } });
    const t = Date.now();
    const lease = await r.acquire();
    const before = secs(t);
    const j = job('https://example.com/');
    const got = validateEvidence(j, await httpScout()(lease.baseUrl, j));
    if (!got.ok || !got.evidence.ok) throw new Error(`the fetch failed first: ${got.why ?? got.evidence.error}`);
    const t2 = Date.now();
    await lease.release();
    if (r.method !== 'fork') { const h = await health(); if (!h.clean) throw new Error('still dirty after the wipe'); }
    return `method "${r.method}": ready in ${before}, wiped in ${secs(t2)}`;
  },
  async claude() {
    const t = Date.now();
    const text = 'Tell me when the red wooden train drops below twenty dollars. https://santas-toy-shop.example/';
    const { draft, missing } = draftFromModel(await claudeCode(config.claude).parseWish(text), text);
    if (missing.length) throw new Error(`it left out ${missing.join(', ')}`);
    return `${sentence(draft)} (${secs(t)})`;
  },
  async push() {
    const r = await pushover(config.pushover).send({ title: 'WantNote test', message: 'The elf can reach your phone.', link: config.publicUrl });
    if (r.status !== 'sent') throw new Error(`${r.status}: ${r.reason}`);
    return 'sent, look at your phone';
  },
};
if (!probes[what]) { console.log(`Use one of: ${Object.keys(probes).join(', ')}`); process.exit(2); }
try { console.log(`OK   ${what}: ${await probes[what]()}`); }
catch (e) { console.log(`FAIL ${what}: ${e.code ? `${e.code} ` : ''}${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ''}`); process.exit(1); }
