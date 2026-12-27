// The real scout server, wired to the pretend internet.
import fs from 'node:fs';
import { createScout } from '../scout/server.mjs';
import { fakeTransport } from './fake-web.mjs';

const { PORT, WN_SCOUT_DIR, WN_FAKE_WEB_PORT, WN_SIM_SELF } = process.env;
fs.mkdirSync(WN_SCOUT_DIR, { recursive: true });
createScout({
  dir: WN_SCOUT_DIR, transport: fakeTransport(Number(WN_FAKE_WEB_PORT)),
  selfReset: WN_SIM_SELF ? () => process.send?.('self-reset') : null,
}).listen(Number(PORT), '127.0.0.1', () => process.send?.('ready'));
