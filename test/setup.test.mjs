import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world } from './helpers.mjs';
import { signInUrl } from '../elf/setup.mjs';

test('setup: the user key is checked, stored for this user only, and never sent back', async (t) => {
  const w = await world(t);
  assert.equal((await w.post('/api/setup/pushover', { user: 'too short' })).status, 400);
  const key = 'k'.repeat(30);
  assert.deepEqual(await w.post('/api/setup/pushover', { user: key }), { status: 200, ok: true });
  const file = path.join(w.config.dir, 'config.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pushover.user, key);
  const seen = await (await fetch(`${w.base}/api/setup`)).text();
  assert.ok(!seen.includes(key));
  assert.equal(JSON.parse(seen).scout, true);
  await w.post('/api/setup/test-push');
  assert.equal(w.push.received.at(-1).user, key, 'used at once, without a restart');
  assert.equal((await w.post('/api/setup/pushover', { user: key }, { 'x-wantnote': '' })).status, 403);
});

test('setup: Claude Code signs in through its own link and code', { skip: process.platform !== 'linux' && 'the elf is Linux, and `script` takes other options elsewhere' }, async (t) => {
  const home = process.env.HOME;
  const w = await world(t);
  process.env.HOME = w.config.dir;
  t.after(() => { process.env.HOME = home; });
  assert.equal((await w.post('/api/setup/claude/code', { code: 'good-code#123' })).status, 400, 'nothing under way');
  assert.equal((await w.post('/api/setup/claude/start')).url, 'https://claude.com/cai/oauth/authorize?code=true&state=x');
  assert.equal((await w.post('/api/setup/claude/code', { code: 'bad-code-999' })).status, 400);
  await w.post('/api/setup/claude/start');
  assert.equal((await w.post('/api/setup/claude/code', { code: 'good-code#123' })).ok, true);
  assert.equal((await (await fetch(`${w.base}/api/setup`)).json()).claude, true);
});

test('setup: a sign-in link to anywhere else is refused', () => {
  assert.equal(signInUrl('visit: https://claude.com.evil.example/x \n'), null);
  assert.equal(signInUrl('visit: https://claude.com/a?b=1'), null, 'not finished printing yet');
  assert.equal(signInUrl('visit: https://claude.com/a?b=1\r\n'), 'https://claude.com/a?b=1');
});

test('the Sprite is held awake while the person signs in on Claude\'s page', async (t) => {
  const { createSetup } = await import('../elf/setup.mjs');
  const held = [];
  const setup = createSetup({ config: { claude: { bin: '/bin/true' }, pushover: {} }, store: { getMeta() {}, setMeta() {} }, notifier: {}, findConnector: async () => {}, scoutHealth: async () => true, keepAwake: (x) => held.push(x) });
  setup['POST /api/setup/claude/start']().catch(() => {});
  assert.deepEqual(held, ['15m']);
});
