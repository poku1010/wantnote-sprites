import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS wants (
  id TEXT PRIMARY KEY, raw_text TEXT NOT NULL, title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('price_below','new_release','text_appears')),
  source_url TEXT, condition TEXT NOT NULL, baseline TEXT,
  interval_hours INTEGER NOT NULL DEFAULT 24 CHECK (interval_hours >= 1),
  next_check_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft','watching','granted','paused','needs_help')),
  fail_count INTEGER NOT NULL DEFAULT 0, pending_confirm INTEGER NOT NULL DEFAULT 0,
  note TEXT, created_at TEXT NOT NULL, granted_at TEXT
);
CREATE TABLE IF NOT EXISTS checks (
  id TEXT PRIMARY KEY, want_id TEXT NOT NULL REFERENCES wants(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT,
  outcome TEXT CHECK (outcome IN ('met','not_met','unreadable','blocked','error')),
  observed_value TEXT, currency TEXT, quote TEXT, method TEXT, reason TEXT,
  evidence_json TEXT, reset_ok INTEGER
);
CREATE INDEX IF NOT EXISTS checks_by_want ON checks(want_id, started_at);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, want_id TEXT, dedupe_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, message TEXT NOT NULL, link TEXT,
  created_at TEXT NOT NULL, sent_at TEXT, pushover_status TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS locks (name TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const JSON_COLUMNS = { condition: true };

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }

  #row(r) { return r ? { ...r, condition: JSON.parse(r.condition) } : null; }

  addWant(w) {
    const row = { id: randomUUID(), baseline: null, interval_hours: 24, next_check_at: null, note: null, created_at: new Date().toISOString(), ...w };
    this.db.prepare(`INSERT INTO wants (id, raw_text, title, kind, source_url, condition, baseline, interval_hours, next_check_at, status, note, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(row.id, row.raw_text, row.title, row.kind, row.source_url, JSON.stringify(row.condition), row.baseline, row.interval_hours, row.next_check_at, row.status, row.note, row.created_at);
    return this.want(row.id);
  }

  want(id) { return this.#row(this.db.prepare('SELECT * FROM wants WHERE id = ?').get(id)); }

  wants() { return this.db.prepare("SELECT * FROM wants WHERE status != 'draft' ORDER BY created_at DESC").all().map((r) => this.#row(r)); }

  dueWants(nowIso) {
    return this.db.prepare("SELECT * FROM wants WHERE status = 'watching' AND next_check_at <= ? ORDER BY pending_confirm DESC, next_check_at").all(nowIso).map((r) => this.#row(r));
  }

  updateWant(id, patch) {
    const keys = Object.keys(patch);
    const allowed = ['title', 'kind', 'source_url', 'condition', 'baseline', 'interval_hours', 'next_check_at', 'status', 'fail_count', 'pending_confirm', 'note', 'granted_at'];
    if (!keys.length || keys.some((k) => !allowed.includes(k))) throw new Error('bad patch');
    this.db.prepare(`UPDATE wants SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => (JSON_COLUMNS[k] ? JSON.stringify(patch[k]) : patch[k])), id);
    return this.want(id);
  }

  deleteWant(id) { this.db.prepare('DELETE FROM wants WHERE id = ?').run(id); }

  dropOldDrafts(beforeIso) { this.db.prepare("DELETE FROM wants WHERE status = 'draft' AND created_at < ?").run(beforeIso); }

  startCheck({ want_id, job_id, attempt }) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO checks (id, want_id, job_id, attempt, started_at) VALUES (?,?,?,?,?)').run(id, want_id, job_id, attempt, new Date().toISOString());
    return id;
  }

  finishCheck(id, r) {
    this.db.prepare(`UPDATE checks SET finished_at = ?, outcome = ?, observed_value = ?, currency = ?, quote = ?, method = ?, reason = ?, evidence_json = ?, reset_ok = ? WHERE id = ?`)
      .run(new Date().toISOString(), r.outcome, r.value ?? null, r.currency ?? null, r.quote ?? null, r.method ?? null, r.reason ?? null, r.evidence ? JSON.stringify(r.evidence) : null, r.reset_ok == null ? null : Number(r.reset_ok), id);
  }

  checks(wantId, limit = 20) {
    return this.db.prepare('SELECT * FROM checks WHERE want_id = ? ORDER BY started_at DESC, attempt DESC LIMIT ?').all(wantId, limit)
      .map((c) => ({ ...c, evidence_json: undefined, evidence: c.evidence_json ? JSON.parse(c.evidence_json) : null }));
  }

  // The newest value seen while the wish was not yet true.
  lastSeen(wantId) {
    return this.db.prepare("SELECT observed_value v FROM checks WHERE want_id = ? AND outcome = 'not_met' AND observed_value IS NOT NULL ORDER BY started_at DESC LIMIT 1").get(wantId)?.v ?? null;
  }

  // Granted and "tell the phone" are written together, so a crash can't leave one without the other.
  grant(id, patch, notification) {
    this.db.exec('BEGIN IMMEDIATE');
    try { this.updateWant(id, patch); this.queueNotification(notification); this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  lastCheck(wantId) { return this.checks(wantId, 1)[0] ?? null; }

  // UNIQUE(dedupe_key) is what makes "one push per wish and value" true, whoever calls this.
  queueNotification(n) {
    const r = this.db.prepare('INSERT OR IGNORE INTO notifications (id, want_id, dedupe_key, title, message, link, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(randomUUID(), n.want_id ?? null, n.dedupe_key, n.title, n.message, n.link ?? null, new Date().toISOString());
    return r.changes === 1;
  }

  // Takes the oldest waiting push, so two runs can't send the same one. One that was taken but never finished
  // (the Sprite stopped mid-send) comes back after ten minutes: twice is better than never.
  claimNotification() {
    const now = new Date();
    return this.db.prepare(`UPDATE notifications SET pushover_status = 'sending', sent_at = ? WHERE id = (
      SELECT id FROM notifications WHERE pushover_status = 'pending' OR (pushover_status = 'sending' AND sent_at < ?) ORDER BY created_at LIMIT 1) RETURNING *`)
      .get(now.toISOString(), new Date(now - 600_000).toISOString()) ?? null;
  }

  notifications(wantId) { return this.db.prepare('SELECT * FROM notifications WHERE want_id = ? ORDER BY created_at DESC').all(wantId); }

  markNotification(id, status) {
    this.db.prepare('UPDATE notifications SET pushover_status = ?, sent_at = ? WHERE id = ?').run(status, status === 'sent' ? new Date().toISOString() : null, id);
  }

  // One run at a time across processes: the web server and the scheduled command share this file.
  acquireLock(name, owner, ttlMs) {
    const now = Date.now();
    const r = this.db.prepare(`INSERT INTO locks (name, owner, expires_at) VALUES (?,?,?)
      ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
      WHERE locks.expires_at < ? OR locks.owner = excluded.owner`).run(name, owner, now + ttlMs, now);
    return r.changes === 1;
  }

  releaseLock(name, owner) { this.db.prepare('DELETE FROM locks WHERE name = ? AND owner = ?').run(name, owner); }

  lockHeld(name) { return !!this.db.prepare('SELECT 1 FROM locks WHERE name = ? AND expires_at >= ?').get(name, Date.now()); }

  getMeta(key) { return this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null; }

  setMeta(key, value) { this.db.prepare('INSERT INTO meta (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)); }
}
