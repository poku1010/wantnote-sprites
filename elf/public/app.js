// The elf's page. Everything that came from a web page or a model is put in as text, never as markup.
const main = document.getElementById('main');
const say = document.getElementById('say');
const CURRENCIES = ['USD', 'TWD', 'EUR', 'GBP', 'JPY', 'CNY', 'HKD', 'CAD', 'AUD', 'SGD', 'NZD', 'THB', 'KRW'];
const EVERY = [[6, 'Every 6 hours'], [12, 'Twice a day'], [24, 'Once a day'], [168, 'Once a week']];
const STATE = { watching: 'Watching', granted: 'Granted', needs_help: 'Needs you', paused: 'Paused' };
const PROBLEM = {
  login: 'Claude is signed out on the elf, so it could not read your wish. Fill in the form yourself. Wishes already on the wall are still checked.',
  limit: 'Your Claude plan has reached its limit for now. Fill in the form yourself. Wishes already on the wall are still checked.',
  other: 'Claude could not read this one. Fill in the form yourself.',
};
let draft = null; // the letter being turned into a rule
let working = null; // the look running now: { id, steps, done }
let state = null;

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'value') n.value = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const show = (...nodes) => { main.replaceChildren(...nodes); };
const announce = (t) => { say.textContent = t; };
const day = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const when = (iso) => el('time', { datetime: iso }, day.format(new Date(iso)));

async function call(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-wantnote': '1' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) throw new Error('The elf did not answer. Check your connection and try again.');
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? 'The elf did not answer. Try again.'), { field: data.field });
  return data;
}

// Reads the progress lines of a look as they arrive.
async function stream(path, body, onLine) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-wantnote': '1' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) throw new Error('The elf did not answer. Check your connection and try again.');
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw Object.assign(new Error(d.error ?? 'Try again.'), { field: d.field }); }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  let ended = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + value).split('\n');
      rest = lines.pop();
      for (const l of lines) if (l) { const s = JSON.parse(l); ended ||= s.step === 'done'; onLine(s); }
    }
  } catch { /* the phone went to sleep: the elf carries on without us */ }
  if (!ended) onLine({ step: 'lost' });
}

/* ---------- The first screen: the letter and the wall ---------- */

async function home() {
  state = await call('/api/state');
  header();
  const text = el('textarea', { id: 'wish', name: 'text', rows: 4, maxlength: 1000, required: true, value: draft?.raw_text ?? '', placeholder: 'Tell me when the red wooden train drops below $20. https://…' });
  const err = el('p', { class: 'error', role: 'alert' });
  const send = el('button', { class: 'primary', type: 'submit' }, 'Read my wish');
  const form = el('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!text.value.trim()) { err.textContent = 'Write your wish first.'; text.focus(); return; }
    send.disabled = true; send.textContent = 'Reading…'; err.textContent = '';
    try { draft = { raw_text: text.value.trim(), ...await call('/api/wishes/read', { text: text.value }) }; location.hash = '#/rule'; }
    catch (x) { err.textContent = x.message; send.disabled = false; send.textContent = 'Read my wish'; }
  } },
  el('label', { for: 'wish' }, el('h1', {}, 'What do you want?')),
  text,
  el('p', { class: 'small' }, 'Say what it is, when to tell you, and paste the page to watch.'),
  err,
  el('div', { class: 'row' }, send, el('button', { class: 'quiet', type: 'button', onclick: () => { draft = { raw_text: text.value.trim(), draft: { condition: {}, kind: 'price_below', interval_hours: 24 }, missing: [] }; location.hash = '#/rule'; } }, 'Skip to the form')));
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });

  const wants = state.wants.filter((w) => w.status !== 'draft').sort((a, b) => rank(a) - rank(b));
  const wall = el('section', { class: 'stack', 'aria-labelledby': 'wall' },
    el('h2', { id: 'wall' }, wants.length ? 'On the wall' : 'The wall is empty'),
    state.scout === 'dirty' && el('p', { class: 'notice' }, 'The scout could not be cleaned, so nobody is going out. The next run tries again.'),
    state.claude === 'login' && state.can_set_up && el('p', { class: 'notice' }, 'Claude is signed out. ', el('a', { href: '#/setup' }, 'Sign in'), ' or use the form.'),
    wants.length ? el('ul', { class: 'wall' }, wants.map(card)) : el('p', { class: 'small' }, 'Send your first wish and it will hang here while the scout looks for it.'));
  if (state.can_set_up) wall.append(el('div', { class: 'row' }, el('a', { class: 'button quiet back', href: '#/setup' }, 'Set up')));
  show(el('div', { class: 'home' }, el('section', { class: 'letter', 'aria-label': 'Write a wish' }, form), wall));
}
const rank = (w) => ['needs_help', 'granted', 'watching', 'paused'].indexOf(w.status);

function card(w) {
  const c = w.last_check;
  return el('li', {}, el('a', { class: 'wish', href: `#/wish/${w.id}` },
    el('div', { class: 'row between' }, el('h3', {}, w.title), badge(w)),
    el('p', {}, w.note || w.sentence),
    c && el('p', { class: 'small' }, c.quote && w.kind !== 'new_release' ? `“${short(c.quote)}” ` : '', when(c.started_at))));
}
const badge = (w) => el('span', { class: `state ${w.status}` }, w.pending_confirm ? 'Looking twice' : STATE[w.status] ?? w.status);
const short = (s) => (s.length > 90 ? `${s.slice(0, 89)}…` : s);

function header() {
  const next = (state?.wants ?? []).filter((w) => w.status === 'watching' && w.next_check_at).map((w) => w.next_check_at).sort()[0];
  document.getElementById('next').replaceChildren(...(state?.busy ? ['The scout is out now'] : next ? ['Next look ', when(next)] : []));
}

/* ---------- The second screen: check the rule, then send ---------- */

function rule() {
  if (!draft) { location.hash = '#/'; return; }
  const d = draft.draft;
  const c = d.condition ?? {};
  const missing = new Set(draft.missing);
  const f = {};
  const field = (name, label, input, hint) => {
    input.id = `f-${name}`; input.name = name; f[name] = input;
    const err = el('p', { class: 'error', id: `e-${name}` });
    if (missing.has(name)) { input.setAttribute('aria-invalid', 'true'); err.textContent = MISSING[name] ?? 'Fill this in.'; }
    input.setAttribute('aria-describedby', `e-${name}`);
    input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); err.textContent = ''; });
    return el('div', { class: 'field' }, el('label', { for: input.id }, label), input, hint && el('p', { class: 'small' }, hint), err);
  };
  const pick = (options, value) => { const s = el('select', {}, options.map(([v, t]) => el('option', { value: v }, t))); if (value != null) s.value = String(value); if (s.selectedIndex < 0) s.selectedIndex = 0; return s; };

  const kind = field('kind', 'Watch for', pick([['price_below', 'A lower price'], ['text_appears', 'Words on a page'], ['new_release', 'A new GitHub release']], d.kind));
  const title = field('title', 'Name', el('input', { type: 'text', maxlength: 80, value: d.title ?? '', autocomplete: 'off' }));
  const page = field('source_url', 'Page to watch', el('input', { type: 'url', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', value: d.source_url ?? '', placeholder: 'https://' }));
  const price = el('div', { class: 'stack', 'data-kind': 'price_below' },
    el('div', { class: 'price' },
      field('op', 'Tell me when it is', pick([['lt', 'Less than'], ['lte', 'This or less']], c.op)),
      field('value', 'Price', el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: c.value ?? '' })),
      field('currency', 'Currency', pick([['', 'Pick one'], ...CURRENCIES.map((x) => [x, x])], c.currency ?? ''))),
    field('match', 'Words that must be in its name', el('input', { type: 'text', value: (c.match ?? []).join(' ') }), 'Helps when the page lists several things.'),
    field('avoid', 'Words that must not', el('input', { type: 'text', value: (c.avoid ?? []).join(' ') })));
  const phrase = el('div', { 'data-kind': 'text_appears' }, field('phrase', 'Words to look for', el('input', { type: 'text', maxlength: 120, value: c.field === 'text' ? c.value ?? '' : '' })));
  const every = field('interval_hours', 'How often', pick(EVERY.map(([h, t]) => [String(h), t]), nearest(d.interval_hours)));
  const swap = () => { price.hidden = f.kind.value !== 'price_below'; phrase.hidden = f.kind.value !== 'text_appears'; };
  f.kind.addEventListener('change', swap); swap();

  const err = el('p', { class: 'error', role: 'alert' });
  const send = el('button', { class: 'primary', type: 'submit' }, 'Send to the elf');
  const form = el('form', { class: 'panel stack loose', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; send.disabled = true; send.textContent = 'Sending…';
    const body = Object.fromEntries(Object.entries(f).map(([k, n]) => [k, n.value]));
    const run = { id: null, steps: [], done: false };
    d.id ??= crypto.randomUUID(); // pressing twice can't hang two of the same wish
    try {
      await stream('/api/wishes/send', { ...body, interval_hours: Number(body.interval_hours), draft_id: d.id ?? null, raw_text: draft?.raw_text }, (s) => {
        if (s.step === 'saved') { run.id = s.want_id; working = run; draft = null; location.hash = `#/wish/${s.want_id}`; }
        progress(run, s);
      });
      if (!run.id) throw new Error('The elf did not answer. Press send again; it will not be added twice.');
    } catch (x) {
      send.disabled = false; send.textContent = 'Send to the elf';
      const bad = x.field && f[x.field];
      if (bad) { bad.setAttribute('aria-invalid', 'true'); document.getElementById(`e-${x.field}`).textContent = x.message; bad.focus(); } else err.textContent = x.message;
    }
  } }, kind, title, page, price, phrase, every, err,
  el('div', { class: 'row' }, send, el('a', { class: 'button quiet', href: '#/' }, 'Back')));
  show(el('div', { class: 'stack loose narrow' },
    el('div', { class: 'stack tight' }, el('h1', {}, 'Is this the rule?'), el('p', {}, 'Nothing is watched until you send it. After that, this rule decides, not the AI.')),
    draft.form && el('p', { class: 'notice' }, PROBLEM[draft.problem] ?? PROBLEM.other),
    draft.raw_text && el('blockquote', { class: 'quote' }, draft.raw_text), form));
}
const MISSING = { source_url: 'Paste the address of the page to watch.', value: 'What price are you waiting for?', currency: 'Pick a currency.', phrase: 'Write the words to look for.' };
/* ---------- Setup: the phone and the Claude sign-in ---------- */

async function setup() {
  const s = await call('/api/setup');
  const card = (title, good, state, ...body) => el('section', { class: 'panel stack' }, el('div', { class: 'row between' }, el('h2', {}, title), el('span', { class: 'state' }, good ? `✓ ${state}` : state)), ...body);
  const step = (id, label, props, button, path, name, then) => {
    const err = el('p', { class: 'error', role: 'alert' });
    const input = el('input', { id, name: id, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', ...props });
    const go = el('button', { class: 'primary', type: 'submit' }, button);
    return el('form', { class: 'stack', novalidate: true, onsubmit: async (e) => { e.preventDefault(); go.disabled = true; err.textContent = ''; try { await call(path, { [name]: input.value }); input.value = ''; await then(); } catch (x) { err.textContent = x.message; go.disabled = false; } } },
      el('div', { class: 'field' }, el('label', { for: id }, label), input), err, el('div', { class: 'row' }, go));
  };
  const note = el('p', { class: 'small', role: 'status' });
  const test = el('button', { type: 'button', onclick: async () => { test.disabled = true; note.textContent = 'Sending…'; try { await call('/api/setup/test-push', {}); note.textContent = 'Sent. Look at your phone.'; } catch (x) { note.textContent = x.message; } test.disabled = false; } }, 'Send a test push');
  const claudeBox = el('div', { class: 'stack' });
  const err = el('p', { class: 'error', role: 'alert' });
  const begin = el('button', { class: s.user_key ? 'primary' : null, type: 'button', onclick: async () => {
    begin.disabled = true; begin.textContent = 'Asking Claude Code…'; err.textContent = '';
    try {
      const { url } = await call('/api/setup/claude/start', {});
      claudeBox.replaceChildren(
        el('p', {}, el('a', { class: 'button', href: url, target: '_blank', rel: 'noreferrer noopener' }, 'Open the Claude sign-in')),
        el('p', { class: 'small' }, 'Sign in there with your own account, copy the code it shows, and come back here.'),
        step('code', 'Code from Claude', { type: 'password' }, 'Finish signing in', '/api/setup/claude/code', 'code', route));
    } catch (x) { err.textContent = x.message; begin.disabled = false; begin.textContent = 'Sign in to Claude'; }
  } }, 'Sign in to Claude');
  claudeBox.append(el('p', {}, 'Claude Code runs here with your own account. It only turns your wishes into forms.'), err, el('div', { class: 'row' }, begin));
  show(el('div', { class: 'stack loose narrow' },
    el('a', { class: 'button quiet back', href: '#/' }, '‹ All wishes'),
    el('h1', {}, 'Set up the elf'),
    card('Your phone', s.connector && s.user_key, s.connector ? (s.user_key ? 'Ready' : 'Needs your user key') : 'Connector missing',
      !s.connector && el('p', {}, 'Add the Pushover connector in your Fly.io dashboard first, for wantnote-elf only. The app token goes there, not here.'),
      step('user', s.user_key ? 'Change your Pushover user key' : 'Your Pushover user key', { type: 'password' }, 'Save the key', '/api/setup/pushover', 'user', route),
      s.connector && s.user_key && el('div', { class: 'row' }, test), note),
    card('Claude', s.claude === true, s.claude === true ? 'Signed in' : 'Signed out', s.claude === true ? el('p', {}, 'Claude reads your wishes on your own subscription.') : claudeBox),
    card('The scout', s.scout, s.scout ? 'Answers' : 'Does not answer', el('p', {}, s.scout ? 'It can be reached, and it is wiped after every page.' : 'The elf is not allowed to reach the scout yet. In Fly.io, open Sprites, then Service grants, and add two grants from wantnote-elf to wantnote-scout: the service fetch, and sprite.restore.'))));
}

const nearest = (h) => String(EVERY.reduce((a, [x]) => (Math.abs(x - (h ?? 24)) < Math.abs(a - (h ?? 24)) ? x : a), 24));

/* ---------- The third screen: one wish and its evidence ---------- */

async function wish(id) {
  const { want: w, checks, notifications } = await call(`/api/wishes/${id}`);
  const running = working?.id === id && !working.done;
  const err = el('p', { class: 'error', role: 'alert' });
  const act = (path, body = {}) => async (e) => { e.currentTarget.disabled = true; try { await call(`/api/wishes/${id}/${path}`, body); if (path === 'delete') { location.hash = '#/'; return; } if (path === 'pick') { look(); return; } await route(); } catch (x) { err.textContent = x.message; } };
  const look = async () => {
    working = { id, steps: [], done: false };
    const run = working;
    wish(id);
    try { await stream(`/api/wishes/${id}/look`, {}, (s) => progress(run, s)); }
    catch (x) { run.steps.push({ text: x.message, bad: true }); run.done = true; if (here() === `#/wish/${id}`) wish(id); }
  };
  const looks = checks.filter((c) => c.outcome || !running); // the one under way is told step by step instead
  const last = checks[0];
  const choices = w.status === 'needs_help' ? w.last_check?.choices : null;
  const remove = el('button', { class: 'quiet warn', type: 'button', onclick: () => remove.replaceWith(el('button', { class: 'warn', type: 'button', onclick: act('delete') }, 'Really take it down')) }, 'Take it down');

  show(el('div', { class: 'stack loose narrow' },
    el('a', { class: 'button quiet back', href: '#/' }, '‹ All wishes'),
    el('div', { class: 'stack tight' }, el('div', {}, badge(w)), el('h1', {}, w.title), el('p', {}, w.sentence)),
    working?.id === id && el('section', { class: 'panel', 'aria-label': 'What the scout is doing' }, el('ol', { class: 'steps', id: 'steps' }, stepList(working))),
    !running && last && el('section', { class: 'panel stack' },
      last.quote ? el('blockquote', { class: 'quote' }, last.quote) : null,
      el('p', {}, w.note || last.reason),
      choices?.length === 1 && last.quote !== choices[0].label && el('p', { class: 'small' }, choices[0].label),
      choices?.length ? el('ul', { class: 'stack tight' }, choices.map((x, i) => el('li', {}, el('button', { type: 'button', onclick: act('pick', { choice: i }) }, choices.length === 1 ? 'Yes, that is the one' : `${short(x.label)}${x.label.includes(x.quote) ? '' : ` “${short(x.quote)}”`}`)))) : null,
      last.evidence?.assumed_currency && el('p', { class: 'small' }, `The page only shows a currency sign. It is read as ${last.currency ?? w.condition.currency}.`),
      el('p', { class: 'small' }, 'Read ', when(last.finished_at ?? last.started_at), ' at ', el('a', { href: w.source_url, rel: 'noreferrer noopener', target: '_blank' }, new URL(w.source_url).hostname))),
    err,
    el('div', { class: 'row' },
      w.status === 'paused' ? el('button', { class: 'primary', type: 'button', onclick: act('resume') }, 'Start watching again') : el('button', { class: 'primary', type: 'button', disabled: running, onclick: look }, running ? 'Looking…' : 'Look now'),
      ['watching', 'needs_help'].includes(w.status) && el('button', { type: 'button', disabled: running, onclick: act('pause') }, 'Pause'),
      !running && remove),
    notifications.length ? el('section', { class: 'stack tight' }, el('h2', {}, 'Sent to your phone'), notifications.map((n) => el('p', {}, n.pushover_status === 'sent' ? 'Pushed ' : n.pushover_status === 'rejected' ? 'Pushover refused it ' : 'Waiting to go out ', when(n.sent_at ?? n.created_at)))) : null,
    looks.length ? el('section', { class: 'stack' }, el('h2', {}, 'Every look so far'), el('ol', { class: 'looks' }, looks.map(entry))) : null));
}

const OUTCOME = { met: 'True', not_met: 'Not yet', unreadable: 'Could not tell', blocked: 'Turned away', error: 'No answer' };
function entry(c) {
  return el('li', {}, el('div', { class: 'row between' }, el('strong', {}, `${OUTCOME[c.outcome] ?? 'Unfinished'}${c.attempt === 2 ? ', second look' : ''}`), el('span', { class: 'small' }, when(c.started_at))),
    el('p', {}, c.reason ?? 'Stopped halfway.'),
    el('details', {}, el('summary', {}, 'Evidence'), el('dl', { class: 'stack tight small' },
      fact('Line on the page', c.quote ? `“${c.quote}”` : 'none'), fact('Value read by code', [c.observed_value, c.currency].filter(Boolean).join(' ') || 'none'),
      fact('Address after redirects', c.evidence?.final_url ?? 'none'), fact('Fingerprint of the page', c.evidence?.content_sha256?.slice(0, 16) ?? 'none'),
      fact('Scout wiped afterwards', c.reset_ok ? 'yes' : 'no'))));
}
const fact = (k, v) => el('div', {}, el('dt', {}, k), el('dd', {}, v));

function progress(run, s) {
  const add = (text, bad) => run.steps.push({ text, bad });
  const second = s.attempt === 2;
  if (s.step === 'wake_scout') add(second ? 'Waking a fresh scout' : 'Waking the scout');
  if (s.step === 'fetch') add('Reading the page');
  if (s.step === 'wipe') add('Wiping the scout');
  if (s.step === 'decided') add(s.reason, ['blocked', 'error', 'unreadable'].includes(s.outcome));
  if (s.step === 'confirm_wait') { add(`Looking once more in ${s.seconds} seconds, to be sure`); }
  if (s.step === 'ask') add(s.reason, true);
  if (s.step === 'granted') add(s.push === 'sent' ? 'Granted. It is on your phone.' : 'Granted. The push goes out on the next run.');
  if (s.step === 'scout_down') add('The scout could not be cleaned. Nobody goes out until it is.', true);
  if (s.step === 'lost') add('Lost sight of the scout. The elf carries on; open this wish again in a minute.', true);
  if (s.step === 'done') { if (s.busy) add('The scout is already out for you. Try again in a moment.', true); if (s.failed) add('Something broke on the elf. Try again.', true); }
  if (['done', 'lost'].includes(s.step)) { run.done = true; if (run.id && here() === `#/wish/${run.id}`) wish(run.id); announce(run.steps.at(-1)?.text ?? ''); return; }
  document.getElementById('steps')?.replaceChildren(...stepList(run));
}
const stepList = (run) => run.steps.map((s, i) => el('li', { class: s.bad ? 'bad' : !run.done && i === run.steps.length - 1 ? 'now' : null }, s.text));

/* ---------- */

const here = () => location.hash || '#/';
async function route() {
  const m = here().match(/^#\/wish\/([0-9a-f-]{36})$/);
  try {
    if (m) await wish(m[1]); else if (here() === '#/rule') rule(); else if (here() === '#/setup') await setup(); else await home();
  } catch (e) {
    show(el('div', { class: 'stack narrow' }, el('h1', {}, 'That did not open'), el('p', {}, e.message), el('div', { class: 'row' }, el('button', { class: 'primary', type: 'button', onclick: route }, 'Try again'), el('a', { class: 'button quiet', href: '#/' }, 'All wishes'))));
  }
}
addEventListener('hashchange', async () => { if (working?.done) working = null; await route(); scrollTo(0, 0); main.focus({ preventScroll: true }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && here() === '#/' && !document.getElementById('wish')?.value) route(); });
route();
