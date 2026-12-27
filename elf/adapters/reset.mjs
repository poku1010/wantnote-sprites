// Ways to give the scout a clean disk between pages. All of them offer the same two steps:
//   acquire() -> { baseUrl, release() }   and release() only resolves once the disk is clean again.
//
//   grant  the platform lets this Sprite restore the scout (service grant "sprite.restore"). No key anywhere.
//   fork   every page gets a brand-new copy of the scout, deleted afterwards ("sprite.fork" and "sprite.destroy"). No key.
//   token  a scoped token that can only restore the scout. The token file lives on the elf.
//   self   the scout restores itself. Weakest: a scout that was taken over could refuse.
import http from 'node:http';
import fs from 'node:fs';
import { HEALTH_PATH, RESET_PATH } from '../../shared/contract.mjs';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function createReset(config, deps = {}) {
  const c = { scoutName: 'wantnote-scout', service: 'fetch', cleanId: 'clean', socket: '/.sprite/api.sock', api: 'https://api.sprites.dev', settleMs: 60_000, pollMs: 500, ...config };
  const fetchImpl = deps.fetchImpl ?? fetch;
  // The platform prints the long name (with the space, "default"); its documents also use the short one. Whichever answers is kept.
  const namesFor = (name) => (c.urlFor ? [c.urlFor(name)] : [`${name}--default`, name].map((n) => `http://${c.service}--${n}.sprite.internal`));
  let scoutUrls = namesFor(c.scoutName);

  const health = async (base) => {
    try {
      const r = await fetchImpl(base + HEALTH_PATH, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const firstOf = async (urls) => { for (const url of urls) { const h = await health(url); if (h) return { url, h }; } return null; };
  const scoutHealth = async () => { const a = await firstOf(scoutUrls); if (a) scoutUrls = [a.url]; return a?.h ?? null; };
  const check = async () => (await scoutHealth())?.ok === true;
  const waitClean = async (oldBoot) => {
    const end = Date.now() + c.settleMs;
    for (;;) {
      const h = await scoutHealth();
      if (h?.clean === true && h.boot_id !== oldBoot) return h;
      if (Date.now() > end) throw new Error('the scout did not come back clean in time');
      await pause(c.pollMs);
    }
  };

  const restore = {
    grant: () => control(c.socket, `/v1/sprites/${c.scoutName}/control/restore`, { id: c.cleanId }),
    token: async () => {
      const token = fs.readFileSync(c.tokenFile, 'utf8').trim();
      const r = await fetchImpl(`${c.api}/v1/sprites/${c.scoutName}/restore`, {
        method: 'POST', body: JSON.stringify({ id: c.cleanId }), signal: AbortSignal.timeout(60_000),
        headers: { authorization: `Bearer ${token}`, 'sprites-api-version': '2026-12-01', 'content-type': 'application/json' },
      });
      failOnStreamError(r.status, await r.text());
    },
    self: async () => {
      const r = await fetchImpl(scoutUrls[0] + RESET_PATH, { method: 'POST', signal: AbortSignal.timeout(20_000) });
      if (r.status !== 202) throw new Error(`the scout refused to reset (${r.status})`);
    },
  }[c.method];

  const ledger = deps.ledger ?? { get: () => '', set: () => {} };
  if (c.method === 'fork') {
    let n = 0;
    return {
      method: 'fork', check,
      async acquire() {
        const left = ledger.get(); // the elf stopped before it could delete this one
        if (left) { await destroySprite(left, deps.exec).catch(() => {}); ledger.set(''); }
        const name = `${c.scoutName}-job-${Date.now().toString(36)}${n++}`;
        ledger.set(name);
        await control(c.socket, `/v1/sprites/${c.scoutName}/control/fork`, { id: c.cleanId, new_sprite_name: name });
        const up = await firstOf(namesFor(name));
        return { baseUrl: up?.url ?? namesFor(name)[0], release: async () => { await destroySprite(name, deps.exec); ledger.set(''); } };
      },
    };
  }
  if (!restore) throw new Error(`unknown reset method: ${c.method}`);

  return {
    method: c.method, check,
    // mustWipe: the elf's own note says the scout went out and was never wiped. Its word that it is clean doesn't count.
    async acquire({ mustWipe = false } = {}) {
      let h = null;
      for (let i = 0; i < 6 && !h; i++) { h = await scoutHealth(); if (!h) await pause(c.pollMs); }
      if (mustWipe || !h || h.clean !== true) { await restore(); h = await waitClean(h?.boot_id ?? null); }
      return {
        baseUrl: scoutUrls[0],
        release: async () => { await restore(); await waitClean(h.boot_id); },
      };
    },
  };
}

// The Sprite's own management socket. The platform checks the grant on every call.
function control(socketPath, path, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const limit = setTimeout(() => req.destroy(new Error('the platform took too long')), 120_000); // for the whole answer, not per line
    const stop = (fn) => (v) => { clearTimeout(limit); fn(v); };
    resolve = stop(resolve); reject = stop(reject);
    const req = http.request({ socketPath, path, method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }, timeout: 90_000 }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (text.length < 100_000) text += d; });
      res.on('end', () => { try { failOnStreamError(res.statusCode, text); resolve(); } catch (e) { reject(e); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('the platform did not answer')));
    req.on('error', reject);
    req.end(payload);
  });
}

// Lifecycle calls answer 200 and may still report a failure on a later line.
export function failOnStreamError(status, text) {
  if (status < 200 || status >= 300) throw new Error(`refused (${status}): ${text.slice(0, 200)}`);
  for (const line of text.split('\n')) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j?.type === 'error' || j?.error) throw new Error(`failed: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
  }
}

async function destroySprite(name, exec) {
  const { out, code } = await (exec ?? run)('sprite-env', ['sprite', 'destroy', name]);
  if (code !== 0 || /status=4\d\d|status=5\d\d/.test(out)) throw new Error(`could not delete ${name}: ${out.slice(0, 200)}`);
}

async function run(cmd, args) {
  const { execFile } = await import('node:child_process');
  const env = { ...process.env, PATH: `/.sprite/bin:${process.env.PATH}` };
  return new Promise((resolve) => execFile(cmd, args, { env, timeout: 60_000 }, (err, stdout, stderr) => resolve({ code: err ? err.code ?? 1 : 0, out: `${stdout}${stderr}` })));
}
