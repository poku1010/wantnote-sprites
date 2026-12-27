import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeWeb } from '../dev/fake-web.mjs';
import { createFakeSprites } from '../dev/fake-sprites.mjs';
import { createFakePushover } from '../dev/fake-pushover.mjs';
import { wire } from '../elf/wire.mjs';
import { createServer } from '../elf/server.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Waits for something another part of the program does.
export async function until(f, ms = 4000) { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) throw new Error('waited too long'); await new Promise((r) => setTimeout(r, 5)); } }
export const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

// The real elf, the real scout in its own process, and stand-ins for everything WantNote does not own.
export async function world(t, { method = 'grant', claudeEnv = {}, confirmMs = 40, ...extra } = {}) {
  const web = createFakeWeb();
  const webPort = await listen(web.server);
  const sprites = await createFakeSprites({ webPort, self: method === 'self' });
  const push = createFakePushover();
  await listen(push.server);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-test-'));
  const claudeLog = path.join(dir, 'claude.log');
  const config = {
    dir, publicUrl: 'https://elf.example', timeZone: 'Asia/Taipei', hour: 8, confirmMs, budgetMs: 60_000, keepAwake: false,
    reset: { method, socket: sprites.socket, urlFor: sprites.urlFor, pollMs: 20, settleMs: 5_000 },
    pushover: { user: 'u-test', base: push.base(), retryMs: 10 },
    claude: { bin: path.join(root, 'dev', 'fake-claude.mjs'),  extraEnv: { WN_FAKE_CLAUDE_LOG: claudeLog, ...claudeEnv } }, ...extra,
  };
  const parts = wire(config);
  if (method === 'fork') { const { createReset } = await import('../elf/adapters/reset.mjs'); parts.checker.reset = createReset(config.reset, { exec: sprites.exec }); }
  const elf = createServer({ ...parts, config });
  const elfPort = await listen(elf);
  const base = `http://127.0.0.1:${elfPort}`;
  t.after(async () => {
    elf.closeAllConnections(); elf.close(); web.server.closeAllConnections(); web.server.close(); push.server.close();
    await sprites.close(); parts.store.close(); fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = async (p, body = {}, headers = {}) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-wantnote': '1', ...headers }, body: JSON.stringify(body) });
    const text = await r.text();
    if (r.headers.get('content-type').includes('ndjson')) return { status: r.status, steps: text.trim().split('\n').map((l) => JSON.parse(l)) };
    return { status: r.status, ...JSON.parse(text) };
  };
  const send = async (form) => { const r = await post('/api/wishes/send', { kind: 'price_below', op: 'lt', currency: 'USD', interval_hours: 24, ...form }); return { id: r.steps?.find((s) => s.want_id)?.want_id, ...r }; };
  const train = (over = {}) => send({ title: 'Red wooden train', source_url: 'https://santas-toy-shop.example/', value: '20', match: ['train'], ...over });
  return { ...parts, config, web: web.state, sprites, push: push.state, base, post, send, train, claudeLog, look: (id) => post(`/api/wishes/${id}/look`), want: (id) => parts.store.want(id), last: (id) => parts.store.lastCheck(id) };
}
