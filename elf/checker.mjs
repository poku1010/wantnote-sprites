// One look at a wish: send the scout, wipe the scout, check the evidence, decide with plain code,
// look again a minute later, and only then push. The model is never asked whether a wish came true.
import { LIMITS } from '../shared/contract.mjs';
import { formatMoney } from '../shared/price.mjs';
import { validateEvidence } from './evidence.mjs';
import { decide, jobUrl, needsAnEye, nextCheck, sentence } from './rules.mjs';

const LOCK = 'run';
const LOCK_TTL = 90_000;

export class ScoutDown extends Error {} // nobody goes out any more on this run
class NoAnswer extends Error {} // this wish got no usable answer, but the scout is clean
class LockLost extends Error {}

export class Checker {
  constructor({ store, reset, sendJob, notifier, reader = null, config, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => new Date(), log = () => {} }) {
    Object.assign(this, { store, reset, sendJob, notifier, reader, config, sleep, now, log });
  }

  get busy() { return this.store.lockHeld(LOCK); }

  async runDue(progress) {
    const soon = new Date(this.now().getTime() + 5 * 60_000).toISOString();
    return this.#locked(async () => {
      await this.flushNotifications();
      return this.#look(this.store.dueWants(soon).map((w) => w.id), progress, true);
    });
  }

  async runOne(id, progress) {
    return this.#locked(async () => {
      await this.flushNotifications();
      const want = this.store.want(id);
      if (!want || want.status === 'draft') return { looked: 0 };
      return this.#look([id], progress, false);
    });
  }

  async #locked(fn) {
    const owner = crypto.randomUUID();
    if (!this.store.acquireLock(LOCK, owner, LOCK_TTL)) return { busy: true };
    // Taking the lock again also renews it. It fails when this run was frozen so long that another one took over.
    this.hold = () => { if (!this.store.acquireLock(LOCK, owner, LOCK_TTL)) throw new LockLost(); };
    const beat = setInterval(() => { try { this.hold(); } catch { /* the next step will notice */ } }, 20_000);
    beat.unref?.();
    try { return await fn(); }
    catch (e) { if (e instanceof LockLost) return { busy: true }; throw e; }
    finally { clearInterval(beat); this.store.releaseLock(LOCK, owner); }
  }

  // ids: which wishes. tell: the person is not watching, so "needs you" goes to the phone too.
  async #look(ids, progress = () => {}, tell = false) {
    const started = this.now().getTime();
    const again = [];
    let looked = 0;
    let silent = 0; // wishes in a row that the scout never answered
    const visit = async (id, forceSecond) => {
      const want = this.store.want(id); // read again: it may have been changed or taken down meanwhile
      if (!want || want.status === 'draft' || (forceSecond && !(want.status === 'watching' && want.pending_confirm))) return;
      const second = !!want.pending_confirm;
      const at = this.now().getTime();
      let result;
      try { result = await this.#attempt(want, second ? 2 : 1, progress); silent = 0; }
      catch (e) {
        if (!(e instanceof NoAnswer)) throw e;
        if (++silent >= 2) throw new ScoutDown(e.message);
        result = { outcome: 'error', reason: e.message };
        progress({ step: 'decided', want_id: id, attempt: second ? 2 : 1, ...result });
      }
      looked++;
      const now = this.store.want(id);
      if (!now) return;
      // This one ends in a question. The person is watching, so ask now instead of a minute from now.
      const doubtful = !tell && result.outcome === 'met' && now.status === 'watching' && needsAnEye(now, result, this.store.lastSeen(id));
      if (second || doubtful || result.outcome !== 'met' || ['granted', 'paused'].includes(now.status)) return void await this.#settle(now, result, second, progress, tell);
      // Saved first, so a Sprite that falls asleep now still finishes the second look on its next wake.
      this.store.updateWant(id, { status: 'watching', pending_confirm: 1, note: 'Looks true. Looking once more before telling you.', next_check_at: new Date(at + this.config.confirmMs).toISOString() });
      again.push({ id, at: at + this.config.confirmMs });
      progress({ step: 'confirm_wait', want_id: id, seconds: Math.round(this.config.confirmMs / 1000) });
    };
    try {
      for (const id of ids) {
        if (this.now().getTime() - started > this.config.budgetMs) break; // the rest stay due
        await visit(id, false);
      }
      for (const { id, at } of again) {
        const wait = at - this.now().getTime();
        if (wait > 0) await this.sleep(wait);
        await visit(id, true);
      }
      this.store.setMeta('scout_state', 'clean');
    } catch (err) {
      if (!(err instanceof ScoutDown)) throw err;
      this.store.setMeta('scout_state', 'dirty');
      this.log('scout down:', err.message);
      const day = this.now().toISOString().slice(0, 10);
      this.store.queueNotification({ dedupe_key: `system:scout:${day}`, title: 'WantNote stopped looking today', message: 'The scout could not be cleaned or did not answer. Your wishes are safe and will be tried again on the next run.', link: this.config.publicUrl });
      await this.flushNotifications();
      progress({ step: 'scout_down' });
      return { looked, scout_down: true };
    }
    return { looked };
  }

  // Up to two tries: a scout that answers badly is wiped and asked once more.
  async #attempt(want, attempt, progress) {
    for (let turn = 1; ; turn++) {
      this.hold();
      const job = {
        job_id: crypto.randomUUID(), url: jobUrl(want), kind: want.kind,
        extract: { match: want.condition.match ?? [], avoid: want.condition.avoid ?? [], phrase: want.kind === 'text_appears' ? want.condition.value : undefined },
        max_bytes: LIMITS.maxBytes, timeout_s: LIMITS.timeoutS, max_redirects: LIMITS.maxRedirects,
      };
      const checkId = this.store.startCheck({ want_id: want.id, job_id: job.job_id, attempt });
      const stop = (reason, reset_ok) => { this.store.finishCheck(checkId, { outcome: 'error', reason, reset_ok }); };
      progress({ step: 'wake_scout', want_id: want.id, attempt });
      let lease;
      try { lease = await this.reset.acquire({ mustWipe: this.store.getMeta('scout_out') === '1' }); } catch (err) {
        stop('The scout is not clean yet.', false);
        this.#postpone(want);
        throw new ScoutDown(err.message);
      }
      progress({ step: 'fetch', want_id: want.id, attempt });
      this.store.setMeta('scout_out', '1');
      let raw = null;
      let problem = null;
      try { raw = await this.sendJob(lease.baseUrl, job); } catch (err) { problem = `The scout did not answer (${err.code ?? err.message}).`; }
      progress({ step: 'wipe', want_id: want.id, attempt });
      let resetOk = true;
      let resetError = null;
      try { await lease.release(); this.store.setMeta('scout_out', '0'); } catch (err) { resetOk = false; resetError = err; }
      let evidence = null;
      if (raw != null) {
        const v = validateEvidence(job, raw);
        if (v.ok) evidence = v.evidence; else problem = `The scout's answer was not acceptable (${v.why}).`;
      }
      if (evidence) {
        let result = decide(want, evidence);
        if (result.none && this.reader) result = await this.#askReader(want, evidence, result);
        this.store.finishCheck(checkId, { ...result, evidence: { ...evidence, assumed_currency: !!result.assumed, choices: result.choices ?? (result.outcome === 'met' ? [result.choice] : null) }, reset_ok: resetOk });
        progress({ step: 'decided', want_id: want.id, attempt, outcome: result.outcome, reason: result.reason, value: result.value ?? null, quote: result.quote ?? null });
        if (!resetOk) { this.#afterDirty(want, result); throw new ScoutDown(resetError.message); }
        return result;
      }
      stop(problem, resetOk);
      if (!resetOk) { this.#postpone(want); throw new ScoutDown(problem); }
      if (turn === 2) throw new NoAnswer(problem);
    }
  }

  // The scout could not be wiped after a good answer. Keep what was learned, send nobody out again.
  #afterDirty(want, result) {
    const patch = { note: result.reason };
    if (result.baseline) patch.baseline = result.baseline;
    if (result.outcome === 'met' && want.status === 'watching') patch.pending_confirm = 1;
    this.store.updateWant(want.id, patch);
    this.#postpone(want);
  }

  #postpone(want) {
    if (want.status === 'watching') this.store.updateWant(want.id, { next_check_at: this.#next(want).toISOString() });
  }

  // Last resort for pages with no price our rules can see. The model may point at a line; code checks that the line exists
  // and reads the number from it again.
  async #askReader(want, evidence, fallback) {
    try {
      const found = await this.reader(want, evidence.text_excerpt);
      if (!found) return fallback;
      const again = decide(want, { ...evidence, candidates: [found] });
      return again.outcome === 'unreadable' ? fallback : again;
    } catch { return fallback; }
  }

  #next(want) { return nextCheck(want.interval_hours, this.now(), this.config); }

  async #settle(want, r, second, progress, tell) {
    const next = this.#next(want).toISOString();
    if (['granted', 'paused'].includes(want.status)) { this.store.updateWant(want.id, { note: r.reason, pending_confirm: 0 }); return; }
    const base = { pending_confirm: 0, next_check_at: next, note: r.reason };
    const askFor = async (reason) => {
      this.store.updateWant(want.id, { ...base, status: 'needs_help', note: reason });
      if (tell) this.store.queueNotification({ want_id: want.id, dedupe_key: `${want.id}:ask:${this.now().toISOString().slice(0, 10)}`, title: `Needs you: ${want.title}`, message: reason, link: this.#link(want) });
      if (tell) await this.flushNotifications();
      progress({ step: 'ask', want_id: want.id, reason });
    };
    if (r.outcome === 'met') {
      const doubt = needsAnEye(want, r, this.store.lastSeen(want.id));
      if (doubt) return askFor(doubt);
      this.hold();
      this.store.grant(want.id, { ...base, status: 'granted', granted_at: this.now().toISOString(), fail_count: 0, next_check_at: null },
        { want_id: want.id, dedupe_key: `${want.id}:${r.value}`, ...pushText(want, r), link: this.#link(want) });
      const push = await this.flushNotifications();
      progress({ step: 'granted', want_id: want.id, push });
      return;
    }
    if (r.outcome === 'not_met') {
      const patch = { ...base, status: 'watching', fail_count: 0, note: second ? `It flickered: true on the first look, not on the second. ${r.reason}` : r.reason };
      if (r.baseline) patch.baseline = r.baseline;
      this.store.updateWant(want.id, patch);
      return;
    }
    const fails = want.fail_count + 1;
    this.store.updateWant(want.id, { ...base, fail_count: fails });
    if (r.choices) return askFor(r.reason);
    if (fails >= (r.outcome === 'error' ? 5 : 3)) return askFor(`${r.reason} That is ${fails} times in a row. Is the address still right?`);
    // First network failure of the day: try again in an hour. After that, the normal time.
    if (r.outcome === 'error' && fails === 1) this.store.updateWant(want.id, { next_check_at: new Date(this.now().getTime() + 3600_000).toISOString() });
  }

  #link(want) { return `${this.config.publicUrl}/#/wish/${want.id}`; }

  async flushNotifications() {
    let last = null;
    for (let n; (n = this.store.claimNotification());) {
      const r = await this.notifier.send(n);
      last = r.status;
      this.store.markNotification(n.id, r.status);
      if (r.status === 'pending') break; // the service is down: keep the rest for the next wake
    }
    return last;
  }
}

function pushText(want, r) {
  const now = want.kind === 'price_below' ? `Now ${formatMoney(r.value, r.currency)}.` : want.kind === 'new_release' ? `${r.value} is out.` : 'The words are on the page.';
  return { title: `Wish granted: ${want.title}`, message: `${now}\nThe page says: “${r.quote ?? r.value}”\nYour wish: ${sentence(want)}` };
}
