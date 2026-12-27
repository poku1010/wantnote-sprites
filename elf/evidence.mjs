// Everything the scout sends is treated as untrusted. One wrong detail and the whole answer is dropped.
import { LIMITS, METHODS, SCOUT_ERRORS } from '../shared/contract.mjs';
import { sameSite } from '../shared/url.mjs';

export function validateEvidence(job, rawText) {
  const bad = (why) => ({ ok: false, why });
  if (new TextEncoder().encode(rawText).length > LIMITS.responseBytes) return bad('answer too large');
  let e;
  try { e = JSON.parse(rawText); } catch { return bad('not JSON'); }
  if (!e || typeof e !== 'object' || Array.isArray(e)) return bad('wrong shape');
  if (e.job_id !== job.job_id) return bad('job id differs');
  if (typeof e.ok !== 'boolean') return bad('ok is not a boolean');
  if (e.http_status !== null && !Number.isInteger(e.http_status)) return bad('http_status');
  if (typeof e.fetched_at !== 'string' || Number.isNaN(Date.parse(e.fetched_at))) return bad('fetched_at');
  if (typeof e.text_excerpt !== 'string' || e.text_excerpt.length > LIMITS.excerptChars + 200) return bad('text_excerpt');
  if (!Array.isArray(e.candidates) || e.candidates.length > LIMITS.candidates) return bad('candidates');
  if (e.ok) {
    if (e.error !== null) return bad('ok with an error');
    let host;
    try { host = new URL(e.final_url).hostname; } catch { return bad('final_url'); }
    if (!sameSite(host, new URL(job.url).hostname)) return bad('final_url is another site');
    if (!/^[0-9a-f]{64}$/.test(e.content_sha256 ?? '')) return bad('content_sha256');
  } else if (!SCOUT_ERRORS.includes(e.error)) return bad('unknown error');
  if (e.sold_out !== undefined && typeof e.sold_out !== 'boolean') return bad('sold_out');
  for (const c of e.candidates) {
    if (!c || typeof c !== 'object') return bad('candidate');
    if (c.value !== null && (typeof c.value !== 'string' || c.value.length > 100)) return bad('candidate value');
    if (job.kind === 'price_below' && c.value !== null && !/^\d{1,12}(\.\d{1,6})?$/.test(c.value)) return bad('candidate value');
    if (c.currency !== null && !/^[A-Z]{3,6}$/.test(c.currency)) return bad('candidate currency');
    if (!METHODS.includes(c.method) || c.method === 'model') return bad('candidate method');
    if (typeof c.label !== 'string' || c.label.length > LIMITS.labelChars) return bad('candidate label');
    if (typeof c.quote !== 'string' || !c.quote || c.quote.length > LIMITS.quoteChars) return bad('candidate quote');
    if (!e.text_excerpt.includes(c.quote)) return bad('quote is not in the text');
  }
  const { job_id, ok, final_url, http_status, fetched_at, content_sha256, text_excerpt, error } = e;
  return { ok: true, evidence: { job_id, ok, final_url, http_status, fetched_at, content_sha256, text_excerpt, error, sold_out: e.sold_out === true, candidates: e.candidates.map(({ value, currency, quote, method, label }) => ({ value, currency, quote, method, label })) } };
}
