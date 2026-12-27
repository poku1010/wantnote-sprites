// Plain rules, no model: what a valid wish is, when to look next, and whether a wish came true.
import { KINDS } from '../shared/contract.mjs';
import { CURRENCIES, currencyMatches, formatMoney, parseAmount } from '../shared/price.mjs';
import { checkUrl } from '../shared/url.mjs';

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

export class RuleError extends Error { constructor(field, message) { super(message); this.field = field; } }

// The model's answer is only a suggestion. This keeps the parts we can stand behind and lists what is missing.
export function draftFromModel(parsed, rawText) {
  const d = parsed && typeof parsed === 'object' ? parsed : {};
  const kind = KINDS.includes(d.kind) ? d.kind : 'price_below';
  const draft = {
    raw_text: rawText,
    title: clip(d.title, 80) || clip(rawText, 80),
    kind,
    source_url: urlFromText(rawText), // never from the model: an address must come from the person
    condition: {},
    interval_hours: Number.isInteger(d.interval_hours) ? Math.min(Math.max(d.interval_hours, 1), 720) : 24,
  };
  if (kind === 'price_below') {
    const value = typeof d.value === 'number' && d.value > 0 && d.value < 1e10 ? String(d.value) : null;
    draft.condition = { field: 'price', op: d.op === 'lte' ? 'lte' : 'lt', value, currency: CURRENCIES.includes(d.currency) ? d.currency : null, match: words(d.match), avoid: words(d.avoid) };
  } else if (kind === 'text_appears') {
    draft.condition = { field: 'text', op: 'exists', value: clip(d.phrase, 120) || null };
  } else {
    draft.condition = { field: 'version', op: 'changed', value: null };
  }
  return { draft, missing: missingFields(draft) };
}

export function missingFields(d) {
  const out = [];
  if (!d.source_url) out.push('source_url');
  if (d.kind === 'price_below') { if (!d.condition.value) out.push('value'); if (!d.condition.currency) out.push('currency'); }
  if (d.kind === 'text_appears' && !d.condition.value) out.push('phrase');
  return out;
}

export function urlFromText(text) {
  const m = String(text).match(/https:\/\/[^\s<>"'，。、）)]+/i);
  const r = m && checkUrl(m[0].replace(/[.,;!?]+$/, ''));
  return r?.ok ? r.url.href : null;
}

function words(x) {
  const list = Array.isArray(x) ? x : String(x ?? '').split(/[\s,，]+/);
  return [...new Set(list.map((w) => clip(w, 60)).filter(Boolean))].slice(0, 12);
}

// What the person pressed "send" on. Every field is checked again.
export function wantFromForm(f, rawText) {
  if (!KINDS.includes(f?.kind)) throw new RuleError('kind', 'Pick what to watch for.');
  const title = clip(f.title, 80);
  if (!title) throw new RuleError('title', 'Give the wish a short name.');
  const u = checkUrl(f.source_url ?? '');
  if (!u.ok) throw new RuleError('source_url', `That page can't be watched: ${u.reason}.`);
  const interval = Number(f.interval_hours ?? 24);
  if (!Number.isInteger(interval) || interval < 1 || interval > 720) throw new RuleError('interval_hours', 'Choose how often to look.');
  let condition;
  if (f.kind === 'price_below') {
    const value = parseAmount(String(f.value ?? '').trim());
    if (value == null || Number(value) <= 0) throw new RuleError('value', 'Write the price as a plain number, like 20 or 25,000.');
    if (!CURRENCIES.includes(f.currency)) throw new RuleError('currency', 'Pick a currency.');
    condition = { field: 'price', op: f.op === 'lte' ? 'lte' : 'lt', value, currency: f.currency, match: words(f.match), avoid: words(f.avoid) };
  } else if (f.kind === 'text_appears') {
    const phrase = clip(f.phrase, 120);
    if (phrase.length < 2) throw new RuleError('phrase', 'Write the words to look for.');
    condition = { field: 'text', op: 'exists', value: phrase };
  } else {
    if (!githubRepo(u.url.href)) throw new RuleError('source_url', 'For releases, use a GitHub repository address, like https://github.com/owner/repo.');
    condition = { field: 'version', op: 'changed', value: null };
  }
  return { raw_text: clip(rawText || title, 1000), title, kind: f.kind, source_url: u.url.href, condition, interval_hours: interval };
}

export function githubRepo(href) {
  if (!href) return null;
  const u = new URL(href);
  if (u.hostname !== 'github.com') return null;
  const [owner, repo] = u.pathname.split('/').filter(Boolean);
  return owner && repo && /^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(repo) ? `${owner}/${repo.replace(/\.git$/, '')}` : null;
}

export function jobUrl(want) {
  if (want.kind !== 'new_release') return want.source_url;
  return `https://api.github.com/repos/${githubRepo(want.source_url)}/releases/latest`;
}

export function sentence(want) {
  const c = want.condition;
  if (want.kind === 'price_below') return `Tell me when “${want.title}” costs ${c.op === 'lte' ? 'at most' : 'less than'} ${formatMoney(c.value, c.currency)}.`;
  if (want.kind === 'text_appears') return `Tell me when the page says “${c.value}”.`;
  return `Tell me when ${githubRepo(want.source_url) ?? 'the repository'} has a new release.`;
}

// Decides from evidence. Returns { outcome, value, currency, quote, method, reason, choices, assumed, baseline }.
export function decide(want, evidence) {
  if (want.kind === 'new_release') return decideRelease(want, evidence);
  if (!evidence.ok) return failure(evidence);
  if (want.kind === 'text_appears') {
    const hit = evidence.candidates.find((c) => c.value === 'present' && fold(c.quote).includes(fold(want.condition.value).slice(0, 100)));
    return hit
      ? { choice: { label: hit.label, nth: 0, of: 1, value: 'present', currency: null, quote: hit.quote }, outcome: 'met', value: 'present', quote: hit.quote, method: hit.method, reason: 'The words are on the page.' }
      : { outcome: 'not_met', value: 'absent', reason: 'The words are not on the page yet.' };
  }
  return decidePrice(want, evidence);
}

function failure(evidence) {
  const e = evidence.error;
  if (e === 'blocked_by_site') return { outcome: 'blocked', reason: `The site turned the scout away (${evidence.http_status}).` };
  if (e === 'not_html') return { outcome: 'unreadable', reason: 'The address is not a readable page.' };
  const why = {
    timeout: 'The site took too long to answer.', dns_failed: 'The site name could not be found.', too_large: 'The page is larger than 2 MB.',
    invalid_url: 'The page points at an address WantNote will not open.', policy_denied: 'The page sends visitors to another site, so the scout stopped.',
    http_error: `The site answered with an error${evidence.http_status ? ` (${evidence.http_status})` : ''}.`,
  }[e] ?? 'The scout could not finish.';
  return { outcome: 'error', reason: why };
}

function decideRelease(want, evidence) {
  const none = !evidence.ok && evidence.error === 'http_error' && evidence.http_status === 404;
  if (!evidence.ok && !none) return failure(evidence);
  const c = evidence.candidates[0];
  if (!none && !c) return { outcome: 'unreadable', reason: 'GitHub answered, but without a release name.' };
  const value = none ? '(no release)' : c.value;
  const base = { value, quote: c?.quote ?? null, method: 'api' };
  if (want.baseline == null) return { ...base, outcome: 'not_met', baseline: value, reason: none ? 'No release yet. The first one will count.' : `${value} is the newest today. The next one will count.` };
  if (value === want.baseline || none) return { ...base, outcome: 'not_met', reason: 'No newer release yet.' };
  return { ...base, outcome: 'met', reason: `New release: ${value}.` };
}

function decidePrice(want, evidence) {
  const c = want.condition;
  let pool = evidence.candidates;
  if (evidence.sold_out && !c.pick) return { outcome: 'not_met', reason: 'The page says it is sold out.' };
  if (!pool.length) return { outcome: 'unreadable', reason: c.match?.length ? `No price found next to “${c.match.join(' ')}”.` : 'No price found on the page.', none: true };
  if (c.pick) {
    const same = pool.filter((x) => x.label === c.pick.label);
    if (!same.length) return { outcome: 'unreadable', reason: 'The item you picked is not on the page any more.' };
    // Same name, same number of prices: the one you picked. Otherwise the page changed, so ask again.
    pool = same.length === c.pick.of ? [same[c.pick.nth]] : same;
  }
  const unclear = pool.find((x) => x.value == null);
  if (unclear) return { outcome: 'unreadable', quote: unclear.quote, method: unclear.method, reason: 'A number on the page can be read in two ways, so WantNote did not guess.' };
  const right = pool.filter((x) => currencyMatches(x.currency, c.currency).ok);
  if (!right.length) return { outcome: 'unreadable', value: pool[0].value, currency: pool[0].currency, quote: pool[0].quote, method: pool[0].method, reason: `The page's price is not in ${c.currency}. WantNote does not convert.` };
  const values = [...new Set(right.map((x) => Number(x.value)))];
  if (values.length > 1) {
    return { outcome: 'unreadable', reason: 'The page shows more than one price. Pick the one you mean.', choices: right.slice(0, 8).map((x) => choice(x, evidence, c.currency)) };
  }
  const x = right[0];
  const assumed = currencyMatches(x.currency, c.currency).assumed;
  const met = c.op === 'lte' ? Number(x.value) <= Number(c.value) : Number(x.value) < Number(c.value);
  const gap = Math.round((Number(x.value) - Number(c.value)) * 100) / 100;
  return {
    choice: choice(x, evidence, c.currency),
    outcome: met ? 'met' : 'not_met', value: x.value, currency: c.currency, quote: x.quote, method: x.method, assumed,
    reason: met ? `${formatMoney(x.value, c.currency)} is ${c.op === 'lte' ? 'within' : 'under'} your limit.` : gap === 0 ? 'Exactly at your limit, and you asked for less.' : `${formatMoney(gap, c.currency)} to go.`,
  };
}

function choice(x, evidence, currency) {
  const same = evidence.candidates.filter((y) => y.label === x.label);
  return { label: x.label, nth: same.indexOf(x), of: same.length, value: x.value, currency, quote: x.quote };
}

// A price that was never above the limit, or that fell by more than 60% overnight, is more often a misread
// (delivery, an instalment, the next item on the page) than a miracle. Those go to the person, not to the phone.
export function needsAnEye(want, r, lastSeen) {
  if (want.kind === 'new_release') return null;
  const vouched = want.condition.vouched ?? null;
  const known = [vouched, lastSeen].filter((v) => v != null);
  if (!known.length) return 'It looks true already. Is this the line you mean?';
  if (want.kind === 'price_below' && Number(r.value) < 0.4 * Math.min(...known.map(Number))) return `It fell a lot: ${formatMoney(Math.min(...known.map(Number)), r.currency)} before. Is this the line you mean?`;
  return null;
}

const fold = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// Daily wishes are looked at in the morning, at a fixed local hour.
export function nextCheck(intervalHours, now, { timeZone, hour }) {
  if (intervalHours < 24) return new Date(now.getTime() + intervalHours * 3600_000);
  const days = Math.max(1, Math.round(intervalHours / 24));
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const startDay = Number(p.hour) < hour && days === 1 ? 0 : days;
  return zonedTime(Number(p.year), Number(p.month), Number(p.day) + startDay, hour, timeZone);
}

function zonedTime(y, m, d, h, timeZone) {
  const wanted = Date.UTC(y, m - 1, d, h);
  let t = wanted;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    t += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return new Date(t);
}
