// wantnote-scout: reads one page per clean disk, then waits to be wiped.
// It holds no key, no login and no connector, and nothing here can send a notification.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { HEALTH_PATH, JOB_PATH, KINDS, LIMITS, RESET_PATH } from '../shared/contract.mjs';
import { realTransport, runJob } from './fetcher.mjs';

export function createScout({ dir, transport, selfReset = null }) {
  const marker = path.join(dir, 'dirty');
  const bootId = randomUUID();
  const isClean = () => !fs.existsSync(marker);

  return http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      const { pathname } = new URL(req.url, 'http://scout');
      if (req.method === 'GET' && pathname === HEALTH_PATH) return reply(200, { ok: true, boot_id: bootId, clean: isClean() });
      if (req.method === 'POST' && pathname === JOB_PATH) {
        const job = parseJob(await readJson(req));
        if (!job) return reply(400, { error: 'bad job' });
        if (!isClean()) return reply(409, { error: 'dirty' });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(marker, job.job_id); // from here on this disk has met the outside world
        return reply(200, await runJob(job, transport));
      }
      if (req.method === 'POST' && pathname === RESET_PATH && selfReset) {
        reply(202, { ok: true });
        return void setTimeout(selfReset, 100);
      }
      return reply(404, { error: 'not found' });
    } catch {
      if (!res.headersSent) reply(400, { error: 'bad request' });
    }
  });
}

function parseJob(j) {
  const words = (x) => Array.isArray(x) && x.length <= 12 && x.every((w) => typeof w === 'string' && w.length <= 60);
  if (!j || typeof j !== 'object') return null;
  if (typeof j.job_id !== 'string' || typeof j.url !== 'string' || !KINDS.includes(j.kind)) return null;
  const e = j.extract ?? {};
  if (!words(e.match ?? []) || !words(e.avoid ?? [])) return null;
  if (j.kind === 'text_appears' && (typeof e.phrase !== 'string' || !e.phrase.trim())) return null;
  const num = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);
  return {
    job_id: j.job_id.slice(0, 64), url: j.url, kind: j.kind,
    extract: { match: e.match ?? [], avoid: e.avoid ?? [], phrase: e.phrase },
    max_bytes: num(j.max_bytes, LIMITS.maxBytes), timeout_s: num(j.timeout_s, LIMITS.timeoutS),
    max_redirects: Number.isInteger(j.max_redirects) && j.max_redirects >= 0 ? j.max_redirects : LIMITS.maxRedirects,
  };
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) { size += c.length; if (size > 16_384) throw new Error('too big'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.env.WN_SCOUT_DIR ?? path.join(process.env.HOME ?? '.', 'wantnote-scout-data');
  fs.mkdirSync(dir, { recursive: true });
  // Only for the "self" reset method. The id is fixed at setup, never taken from a request.
  const id = process.env.WN_SELF_RESET_ID;
  const selfReset = id ? () => execFile('/.sprite/bin/sprite-env', ['checkpoints', 'restore', id], () => {}) : null;
  const transport = realTransport({ dnsGuard: process.env.WN_DNS_GUARD !== 'off' });
  const port = Number(process.env.PORT ?? 8080);
  createScout({ dir, transport, selfReset }).listen(port, '0.0.0.0', () => console.log(`scout listening on ${port}`));
}
