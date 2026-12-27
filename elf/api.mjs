// What the page can ask the elf to do. No network code in here, so the browser preview runs these same lines.
import { RuleError, draftFromModel, sentence, urlFromText, wantFromForm } from './rules.mjs';

const PROBLEMS = ['login', 'limit', 'failed', 'bad_output', 'timeout', 'missing'];

// Answers { json } at once, or { run } for a look that reports its steps one by one.
export function createApi({ store, checker, claude, config }) {
  const view = (w) => w && ({ ...w, sentence: sentence(w), last_check: slim(store.lastCheck(w.id)) });

  const api = {
    'GET /api/state': () => ({ wants: store.wants().map(view), scout: store.getMeta('scout_state') ?? 'clean', busy: checker.busy, claude: store.getMeta('claude_state') ?? 'ok', timeZone: config.timeZone, can_set_up: !config.rehearsal }),
    'POST /api/wishes/read': async (_, body) => {
      const text = String(body.text ?? '').trim();
      if (!text) throw new RuleError('text', 'Write your wish first.');
      if (text.length > 1000) throw new RuleError('text', 'Keep the wish under 1,000 characters.');
      store.dropOldDrafts(new Date(Date.now() - 86400_000).toISOString());
      try {
        const { draft, missing } = draftFromModel(await claude.parseWish(text), text);
        store.setMeta('claude_state', 'ok');
        const saved = store.addWant({ ...draft, status: 'draft' });
        return { draft: view(saved), missing };
      } catch (e) {
        if (typeof e.code !== 'string' || !(e.name === 'Error' && PROBLEMS.includes(e.code))) throw e;
        console.error('claude:', e.code, e.message);
        store.setMeta('claude_state', e.code);
        return { form: true, problem: e.code, draft: { raw_text: text, title: '', kind: 'price_below', source_url: urlFromText(text), condition: {}, interval_hours: 24 }, missing: [] };
      }
    },
    'GET /api/wishes/:id': (id) => { const w = need(id); return { want: view(w), checks: store.checks(id, 12), notifications: store.notifications(id).map(({ title, message, sent_at, pushover_status, created_at }) => ({ title, message, sent_at, pushover_status, created_at })) }; },
    'POST /api/wishes/:id/pause': (id) => { need(id); return { want: view(store.updateWant(id, { status: 'paused', pending_confirm: 0 })) }; },
    'POST /api/wishes/:id/resume': (id) => { need(id); return { want: view(store.updateWant(id, { status: 'watching', fail_count: 0, pending_confirm: 0, next_check_at: new Date().toISOString() })) }; },
    'POST /api/wishes/:id/delete': (id) => { need(id); store.deleteWant(id); return { ok: true }; },
    'POST /api/wishes/:id/pick': (id, body) => {
      const w = need(id);
      const c = (store.lastCheck(id)?.evidence?.choices ?? [])[Number(body.choice)];
      if (!c) throw new RuleError('choice', 'That choice is gone. Look again first.');
      const { label, nth, of, value } = c;
      return { want: view(store.updateWant(id, { condition: { ...w.condition, pick: { label, nth, of }, vouched: value }, status: 'watching', fail_count: 0, pending_confirm: 0, note: 'You picked the line to follow.', next_check_at: new Date().toISOString() })) };
    },
  };
  const looks = {
    'POST /api/wishes/:id/look': (id) => { need(id); return (p) => checker.runOne(id, p); },
    // The one place a wish starts being watched, and only because a person pressed Send.
    'POST /api/wishes/send': (_, body) => {
      const given = /^[0-9a-f-]{36}$/.test(body.draft_id ?? '') ? body.draft_id : null;
      const old = given && store.want(given);
      // Pressed twice, or the first answer got lost on the way: this letter is already on the wall.
      if (old && old.status !== 'draft') return async (p) => { p({ step: 'saved', want_id: old.id }); return { looked: 0 }; };
      const { raw_text, ...fields } = wantFromForm(body, old?.raw_text ?? body.raw_text);
      const start = { ...fields, status: 'watching', next_check_at: new Date().toISOString() };
      const w = old ? store.updateWant(old.id, start) : store.addWant({ ...start, raw_text, ...(given && { id: given }) });
      return async (p) => { p({ step: 'saved', want_id: w.id }); return checker.runOne(w.id, p); };
    },
  };
  const need = (id) => { const w = store.want(id); if (!w) throw Object.assign(new Error('That wish is gone.'), { status: 404 }); return w; };

  return async function handle(method, pathname, readBody) {
    const { key, id } = route(method, pathname);
    if (!api[key] && !looks[key]) throw Object.assign(new Error('Not found.'), { status: 404 });
    const body = method === 'POST' ? await readBody() : {};
    return looks[key] ? { run: looks[key](id, body) } : { json: await api[key](id, body) };
  };
}

function route(method, pathname) {
  const m = pathname.match(/^\/api\/wishes\/([0-9a-f-]{36})(\/[a-z]+)?$/);
  return m ? { key: `${method} /api/wishes/:id${m[2] ?? ''}`, id: m[1] } : { key: `${method} ${pathname}`, id: null };
}

const slim = (c) => c && ({ started_at: c.started_at, attempt: c.attempt, outcome: c.outcome, observed_value: c.observed_value, currency: c.currency, quote: c.quote, reason: c.reason, reset_ok: c.reset_ok, choices: c.evidence?.choices ?? null, assumed_currency: !!c.evidence?.assumed_currency });
