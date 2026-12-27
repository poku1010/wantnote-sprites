// Stands in for the platform: runs the scout as its own process with its own disk folder, and answers
// the management socket. "restore" stops the process, puts the clean folder back and starts it again.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function createFakeSprites({ webPort, scoutPort = 0, self = false }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-sprites-'));
  const socket = path.join(root, 'api.sock');
  const running = new Map();
  const stats = { restores: 0, forks: 0, destroys: 0, refuseRestore: false, failInStream: false };
  const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

  const start = async (name, port) => {
    const dir = path.join(root, name);
    const child = fork(path.join(here, 'fake-scout.mjs'), { env: { PATH: process.env.PATH, PORT: String(port), WN_SCOUT_DIR: dir, WN_FAKE_WEB_PORT: String(webPort), ...(self ? { WN_SIM_SELF: '1' } : {}) }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    running.set(name, { child, port, dir });
    child.on('message', (m) => { if (m === 'self-reset') restore(name); });
    await new Promise((r) => child.on('message', (m) => m === 'ready' && r()));
  };
  const stop = async (name) => {
    const s = running.get(name);
    if (!s) return;
    running.delete(name);
    if (s.child.exitCode === null && s.child.signalCode === null) { const gone = new Promise((r) => s.child.once('exit', r)); s.child.kill('SIGKILL'); await gone; }
    fs.rmSync(s.dir, { recursive: true, force: true });
  };
  const restore = async (name) => { const { port } = running.get(name); stats.restores++; await stop(name); await start(name, port); };

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const m = req.url.match(/^\/v1\/sprites\/([\w-]+)\/control\/(restore|fork)$/);
    const line = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/x-ndjson' }); res.end(`${JSON.stringify(o)}\n`); };
    if (req.method !== 'POST' || !m || !running.has(m[1])) return line({ error: { code: 'not_found' } }, 404);
    if (stats.refuseRestore) return line({ error: { code: 'forbidden', message: 'no grant' } }, 403);
    if (stats.failInStream) return line({ type: 'error', error: { code: 'storage_busy' } });
    const j = JSON.parse(body);
    if (j.id !== 'clean') return line({ type: 'error', error: { code: 'not_found' } });
    if (m[2] === 'restore') { await restore(m[1]); return line({ type: 'complete' }); }
    stats.forks++;
    await start(j.new_sprite_name, await freePort());
    return line({ type: 'fork' });
  });
  await new Promise((r) => server.listen(socket, r));
  await start('wantnote-scout', scoutPort || await freePort());

  return {
    socket, stats, running,
    urlFor: (name) => `http://127.0.0.1:${running.get(name)?.port ?? 9}`,
    exec: async (_cmd, args) => { const name = args.at(-1); stats.destroys++; await stop(name); return { code: 0, out: '{"status":"deleted"}' }; },
    kill: (name = 'wantnote-scout') => running.get(name).child.kill('SIGKILL'),
    restart: async (name = 'wantnote-scout') => { const { port } = running.get(name); await stop(name); await start(name, port); },
    async close() { for (const n of [...running.keys()]) await stop(n); await new Promise((r) => server.close(r)); fs.rmSync(root, { recursive: true, force: true }); },
  };
}
