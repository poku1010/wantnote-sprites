// The setup screen: the two things only the owner can bring, typed into the elf's own private page.
// The Pushover user key goes into config.json. Claude Code signs in by itself; this only shows its link and hands it the code.
// Neither value is ever logged or sent back to the page.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { command } from './adapters/claude.mjs';
import { RuleError } from './rules.mjs';

export function saveConfig(dir, patch) {
  const file = path.join(dir, 'config.json');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  for (const [k, v] of Object.entries(patch)) old[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...old[k], ...v } : v;
  const next = `${file}.new`;
  fs.writeFileSync(next, `${JSON.stringify(old, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(next, file);
}

export function createSetup({ config, store, notifier, findConnector, scoutHealth, keepAwake = () => {} }) {
  const [cmd, ...first] = command(config.claude?.bin ?? 'claude');
  let login = null; // the sign-in under way

  const claudeStatus = () => new Promise((resolve) => {
    execFile(cmd, [...first, 'auth', 'status'], { timeout: 20_000 }, (_, out) => { try { resolve(JSON.parse(out).loggedIn === true); } catch { resolve(null); } });
  });

  const startLogin = () => new Promise((resolve, reject) => {
    login?.child.kill('SIGKILL');
    keepAwake('15m'); // the person is away on Claude's page, so nothing else keeps this Sprite running
    // `script` gives it the terminal it expects.
    const child = spawn('script', ['-qec', `${[cmd, ...first].map(quoted).join(' ')} auth login --claudeai`, '/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, TERM: 'dumb', COLUMNS: '4000' } });
    const me = { child, out: '', done: new Promise((r) => child.on('close', r)) };
    login = me;
    const limit = setTimeout(() => child.kill('SIGKILL'), 15 * 60_000);
    child.on('close', () => { clearTimeout(limit); if (login === me) login = null; });
    const fail = setTimeout(() => reject(new RuleError('claude', 'Claude Code did not show a sign-in link. Try again.')), 20_000);
    child.on('error', () => { clearTimeout(fail); reject(new RuleError('claude', 'Claude Code could not be started.')); });
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      me.out = (me.out + d).slice(-20_000);
      const url = signInUrl(me.out);
      if (url) { clearTimeout(fail); resolve({ url }); }
    });
  });

  return {
    'GET /api/setup': async () => {
      const [signedIn, connector, scout] = await Promise.all([claudeStatus(), findConnector().then(() => true, () => false), scoutHealth()]);
      if (signedIn === true && store.getMeta('claude_state') === 'login') store.setMeta('claude_state', 'ok');
      return { claude: signedIn, connector, user_key: !!config.pushover.user, scout };
    },
    'POST /api/setup/pushover': async (body) => {
      const user = String(body.user ?? '').trim();
      if (!/^[A-Za-z0-9]{30}$/.test(user)) throw new RuleError('user', 'A user key has 30 letters and digits. It is on your Pushover dashboard.');
      saveConfig(config.dir, { pushover: { user } });
      config.pushover.user = user;
      return { ok: true };
    },
    'POST /api/setup/test-push': async () => {
      const r = await notifier.send({ title: 'WantNote test', message: 'The elf can reach your phone.', link: config.publicUrl });
      if (r.status !== 'sent') throw new RuleError('push', `The test did not go out: ${r.reason ?? r.status}.`);
      return { ok: true };
    },
    'POST /api/setup/claude/start': startLogin,
    'POST /api/setup/claude/code': async (body) => {
      const code = String(body.code ?? '').trim();
      if (!login) throw new RuleError('code', 'That sign-in ran out. Start again.');
      if (!/^[\w#.~-]{8,2000}$/.test(code)) throw new RuleError('code', 'That does not look like the code from the page.');
      const me = login;
      me.child.stdin.write(`${code}\r`);
      await Promise.race([me.done, new Promise((r) => setTimeout(r, 30_000).unref())]);
      if (await claudeStatus()) { me.child.kill(); store.setMeta('claude_state', 'ok'); return { ok: true }; }
      me.child.kill('SIGKILL');
      throw new RuleError('code', 'Claude did not accept the code. Start again for a fresh one.');
    },
  };
}

const quoted = (s) => `'${s.replaceAll("'", "'\\''")}'`; // `script` hands this line to a shell

// Only a link to Claude's own site counts, and only the one that ends on a page with a code to copy.
export function signInUrl(text) {
  const plain = text.replace(/\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
  const m = plain.match(/visit:\s*(https:\/\/[^\s\x00-\x1f]+)\s/);
  if (!m) return null;
  try {
    const u = new URL(m[1]);
    return ['claude.com', 'claude.ai', 'www.claude.ai', 'platform.claude.com'].includes(u.hostname) ? u.href : null;
  } catch { return null; }
}
