// npm run dev: the whole thing on one computer. Everything outside WantNote's own code is pretend.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeWeb } from './fake-web.mjs';
import { createFakeSprites } from './fake-sprites.mjs';
import { createFakePushover } from './fake-pushover.mjs';
import { wire } from '../elf/wire.mjs';
import { createServer } from '../elf/server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const listen = (s, port = 0) => new Promise((r) => s.listen(port, '127.0.0.1', () => r(s.address().port)));
const web = createFakeWeb();
const webPort = await listen(web.server);
const sprites = await createFakeSprites({ webPort });
const push = createFakePushover();
await listen(push.server);
const port = Number(process.env.PORT ?? 8080);
const config = {
  port, dir: process.env.WN_DATA ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wn-dev-')), publicUrl: `http://localhost:${port}`, timeZone: 'Asia/Taipei', hour: 8,
  confirmMs: Number(process.env.WN_CONFIRM_MS ?? 5000), budgetMs: 480_000, keepAwake: false,
  reset: { method: 'grant', socket: sprites.socket, urlFor: sprites.urlFor, pollMs: 50 },
  pushover: { user: 'demo-user', base: push.base() }, claude: { bin: path.join(here, 'fake-claude.mjs') },
};
const parts = wire(config);
await listen(createServer({ ...parts, config }), port);

console.log(`WantNote (all pretend) on http://localhost:${port}
Try: Tell me when the red wooden train drops below $20 https://santas-toy-shop.example/
Type a new price and press Enter to change the shop. Type "release v0.2.0" for a new release.`);
process.stdin.on('data', (d) => {
  const s = String(d).trim();
  if (/^\d+(\.\d+)?$/.test(s)) { web.state.price = Number(s).toFixed(2); console.log(`shop price is now $${web.state.price}`); }
  else if (s.startsWith('release ')) { web.state.release = s.slice(8); console.log(`newest release is now ${web.state.release}`); }
});
let seen = 0;
setInterval(() => { for (; seen < push.state.received.length; seen++) console.log('PHONE BUZZES:', push.state.received[seen].title, '|', push.state.received[seen].message.replaceAll('\n', ' | ')); }, 300).unref();
process.on('SIGINT', async () => { await sprites.close(); process.exit(0); });
process.on('SIGTERM', async () => { await sprites.close(); process.exit(0); });
