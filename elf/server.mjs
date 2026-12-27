// wantnote-elf: the page you write wishes on. Its address is private: only the owner's Fly.io login opens it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { wire } from './wire.mjs';
import { createApi } from './api.mjs';
import { createSetup } from './setup.mjs';
import { RuleError } from './rules.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'], '/tokens.css': ['tokens.css', 'text/css; charset=utf-8'] };
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};

export function createServer({ store, checker, claude, config, setupParts, keepAwake = holdAwake }) {
  const setup = setupParts ? createSetup({ store, config, ...(config.keepAwake && { keepAwake }), ...setupParts }) : {};
  const handle = createApi({ store, checker, claude, config });

  // Streams progress lines. The first byte leaves at once and the open request keeps the Sprite awake.
  const look = async (res, run) => {
    res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson' });
    const line = (o) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(o)}\n`); };
    line({ step: 'started' });
    if (config.keepAwake) keepAwake(); // a locked phone drops the connection: the second look must still happen
    const beat = setInterval(() => line({ step: 'tick' }), 10_000);
    try { line({ step: 'done', ...(await run(line)) }); }
    catch (e) { console.error('look failed', e); line({ step: 'done', failed: true }); }
    finally { clearInterval(beat); res.end(); }
  };

  return http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    try {
      const { pathname } = new URL(req.url, 'http://elf');
      if (req.method === 'GET' && FILES[pathname]) {
        const [file, type] = FILES[pathname];
        res.writeHead(200, { ...HEADERS, 'content-type': type });
        return void res.end(fs.readFileSync(path.join(PUBLIC, file)));
      }
      if (req.method === 'GET' && pathname === '/health') return reply(200, { ok: true });
      const readBody = () => {
        // A page on another site can't set this header, so it can't act with the owner's login.
        if (req.headers['x-wantnote'] !== '1' || !['same-origin', undefined].includes(req.headers['sec-fetch-site'])) throw Object.assign(new Error('Refused.'), { status: 403 });
        return readJson(req);
      };
      const own = setup[`${req.method} ${pathname}`];
      if (own) return reply(200, await own(req.method === 'POST' ? await readBody() : {}));
      const { run, json } = await handle(req.method, pathname, readBody);
      if (run) await look(res, run); else reply(200, json);
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof RuleError) return reply(400, { error: e.message, field: e.field });
      if (e.status) return reply(e.status, { error: e.message });
      console.error(e);
      reply(500, { error: 'Something broke on the elf. Try again.' });
    }
  });
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) { size += c.length; if (size > 32_768) throw Object.assign(new Error('Too long.'), { status: 413 }); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}; } catch { throw Object.assign(new Error('Bad request.'), { status: 400 }); }
}

function holdAwake(time = '3m') {
  execFile('sprite-env', ['keep-awake', '--for', time], { env: { ...process.env, PATH: `/.sprite/bin:${process.env.PATH}` }, timeout: 10_000 }, () => {});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const parts = wire(config);
  createServer({ ...parts, config }).listen(config.port, '0.0.0.0', () => console.log(`elf listening on ${config.port}`));
}
