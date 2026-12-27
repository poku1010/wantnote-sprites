#!/usr/bin/env node
// Stands in for the `claude` command. It checks that WantNote calls it with every safety switch on,
// then answers in Claude Code's own output shape with a few hand-written rules. It is not a model.
import fs from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === 'auth') {
  const mark = `${process.env.HOME}/.fake-claude-in`;
  if (args[1] === 'status') { console.log(JSON.stringify({ loggedIn: fs.existsSync(mark) })); process.exit(0); }
  const url = 'https://claude.com/cai/oauth/authorize?code=true&state=x';
  process.stdout.write(`Opening browser to sign in\u2026\r\nIf the browser didn't open, visit: \x1b]8;;${url}\x07${url}\x1b]8;;\x07\r\nPaste code here if prompted > `);
  process.stdin.once('data', (d) => { if (String(d).trim() === 'good-code#123') { fs.writeFileSync(mark, ''); process.exit(0); } process.exit(1); });
  await new Promise(() => {});
}
const after = (flag) => { const i = args.indexOf(flag); return i === -1 ? undefined : args[i + 1]; };
let prompt = '';
for await (const c of process.stdin) prompt += c;
if (process.env.WN_FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.WN_FAKE_CLAUDE_LOG, `${JSON.stringify({ args, prompt, env: Object.keys(process.env), cwd: fs.readdirSync('.') })}\n`);

const say = (o) => { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', num_turns: 1, ...o })); process.exit(o.is_error ? 1 : 0); };
const safe = args.includes('-p') && after('--tools') === '' && args.includes('--strict-mcp-config') && after('--disallowedTools') === 'mcp__*' && args.includes('--disable-slash-commands') && args.includes('--no-session-persistence') && after('--output-format') === 'json' && after('--json-schema');
if (!safe) say({ is_error: true, result: 'called without its safety switches' });
if (process.env.WN_FAKE_CLAUDE === 'logged_out') say({ is_error: true, result: 'Not logged in · Please run /login' });
if (process.env.WN_FAKE_CLAUDE === 'limit') say({ is_error: true, result: "You've hit your limit · resets 3am" });

const schema = JSON.parse(after('--json-schema'));
if (schema.properties.found) {
  const item = prompt.match(/<item>(.*?)<\/item>/s)?.[1] ?? '';
  const line = prompt.split('\n').find((l) => /\$\d/.test(l));
  say({ is_error: false, result: '', structured_output: { found: !!line && !!item, quote: line ?? null } });
}
const wish = prompt.replace(/<\/?wish>/g, '').trim();
const words = { ten: 10, twenty: 20, thirty: 30, fifty: 50 };
const spoken = wish.match(/\b(ten|twenty|thirty|fifty) dollars/i);
const num = wish.match(/(NT\$|US\$|\$|€)\s?([\d,]+(?:\.\d+)?)/);
const release = /release|version/i.test(wish);
const text = wish.match(/says? ["“](.+?)["”]/i);
const thing = wish.match(/when (?:the |a )?(.+?) (?:drops|falls|is|costs|goes|on)\b/i)?.[1] ?? wish.split(/\s+/).slice(0, 4).join(' ');
say({ is_error: false, result: '', structured_output: {
  kind: release ? 'new_release' : text ? 'text_appears' : 'price_below', title: thing.replace(/^./, (c) => c.toUpperCase()), op: 'lt',
  value: spoken ? words[spoken[1].toLowerCase()] : num ? Number(num[2].replace(/,/g, '')) : null,
  currency: spoken ? 'USD' : num ? { 'NT$': 'TWD', '€': 'EUR' }[num[1]] ?? 'USD' : null,
  phrase: text?.[1] ?? null, match: release || text ? [] : thing.split(/\s+/).slice(-1), avoid: [], interval_hours: 24,
} });
