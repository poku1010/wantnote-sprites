// Fetches one public page with GET. No cookies, no login, no links followed, no code run.
import https from 'node:https';
import dns from 'node:dns';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { LIMITS } from '../shared/contract.mjs';
import { checkUrl, sameSite } from '../shared/url.mjs';
import { isPrivateAddress } from './address.mjs';
import { extract } from './extract.mjs';

const USER_AGENT = 'WantNote/0.1 (personal wish checker; one page a day)';

export class ScoutError extends Error {
  constructor(code, detail = '', status = null) { super(detail || code); this.code = code; this.status = status; }
}

// The real network. Tests hand in their own `open` so no bypass has to live in this file.
export function realTransport({ dnsGuard = true } = {}) {
  return {
    open: (url, options) => https.request(url, {
      ...options,
      lookup: (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return cb(err);
        // Checked on the very answer we connect to, so a second DNS answer can't slip past.
        if (dnsGuard && (!list.length || list.some((a) => isPrivateAddress(a.address)))) {
          return cb(Object.assign(new Error('private address'), { code: 'EPRIVATE' }));
        }
        if (opts.all) return cb(null, list);
        return cb(null, list[0].address, list[0].family);
      }),
    }),
  };
}

export async function runJob(job, transport) {
  const base = { job_id: job.job_id, ok: false, final_url: null, http_status: null, fetched_at: new Date().toISOString(), content_sha256: null, text_excerpt: '', candidates: [], error: null };
  try {
    const page = await fetchPage(job, transport);
    const { candidates, text_excerpt, sold_out = false } = extract(job, page);
    return { ...base, ok: true, final_url: page.finalUrl, http_status: page.status, content_sha256: createHash('sha256').update(page.body).digest('hex'), text_excerpt, candidates, sold_out };
  } catch (err) {
    const known = err instanceof ScoutError;
    return { ...base, http_status: known ? err.status : null, error: known ? err.code : 'internal' };
  }
}

async function fetchPage(job, transport) {
  const deadline = Date.now() + Math.min(job.timeout_s, LIMITS.timeoutS) * 1000;
  const maxBytes = Math.min(job.max_bytes, LIMITS.maxBytes);
  const first = checkUrl(job.url);
  if (!first.ok) throw new ScoutError('invalid_url', first.reason);
  let url = first.url;
  for (let hop = 0; ; hop++) {
    const res = await get(url, transport, deadline);
    const status = res.statusCode;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      if (hop >= Math.min(job.max_redirects, LIMITS.maxRedirects)) throw new ScoutError('http_error', 'too many redirects', status);
      let target;
      try { target = new URL(res.headers.location, url); } catch { throw new ScoutError('invalid_url', 'bad redirect', status); }
      const next = checkUrl(target.href);
      if (!next.ok) throw new ScoutError('invalid_url', next.reason, status);
      if (!sameSite(next.url.hostname, first.url.hostname)) throw new ScoutError('policy_denied', 'redirected to another site', status);
      url = next.url;
      continue;
    }
    if (res.headers['x-sprite-egress-error']) { res.destroy(); throw new ScoutError('policy_denied', 'egress policy', status); }
    if (status === 401 || status === 403 || status === 429 || status === 451) { res.destroy(); throw new ScoutError('blocked_by_site', '', status); }
    if (status < 200 || status >= 300) { res.destroy(); throw new ScoutError('http_error', '', status); }
    const contentType = String(res.headers['content-type'] ?? '');
    if (!/^\s*(?:text\/html|application\/xhtml\+xml|application\/(?:[\w.+-]+\+)?json|text\/plain)/i.test(contentType)) {
      res.destroy();
      throw new ScoutError('not_html', contentType.slice(0, 60), status);
    }
    const buf = await readBody(res, maxBytes, deadline);
    return { finalUrl: url.href, status, contentType, body: decode(buf, contentType) };
  }
}

function get(url, transport, deadline) {
  return new Promise((resolve, reject) => {
    const left = deadline - Date.now();
    if (left <= 0) return reject(new ScoutError('timeout'));
    const req = transport.open(url, {
      method: 'GET',
      agent: false,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,application/json;q=0.9', 'accept-language': 'en,zh-TW;q=0.8', 'accept-encoding': 'gzip, deflate, br' },
    });
    const timer = setTimeout(() => req.destroy(new ScoutError('timeout')), left);
    req.once('response', (res) => { clearTimeout(timer); res.on('error', () => {}); resolve(res); });
    req.once('error', (err) => { clearTimeout(timer); reject(mapNetError(err)); });
    req.end();
  });
}

function mapNetError(err) {
  if (err instanceof ScoutError) return err;
  if (err.code === 'EPRIVATE') return new ScoutError('invalid_url', 'the name points at a private address');
  if (['ENOTFOUND', 'EAI_AGAIN', 'ENODATA'].includes(err.code)) return new ScoutError('dns_failed');
  if (err.code === 'ETIMEDOUT') return new ScoutError('timeout');
  return new ScoutError('http_error', err.code ?? 'connection failed');
}

function readBody(res, maxBytes, deadline) {
  return new Promise((resolve, reject) => {
    const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
    let stream = res;
    if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
    else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
    else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());
    else if (encoding && encoding !== 'identity') { res.destroy(); return reject(new ScoutError('not_html', 'unknown encoding')); }
    const chunks = [];
    let size = 0;
    let done = false; // the first reason wins: destroying the response also reports an early close
    const stop = (err, value) => { if (done) return; done = true; clearTimeout(timer); if (err) { res.destroy(); if (stream !== res) stream.destroy(); reject(err); } else resolve(value); };
    const timer = setTimeout(() => stop(new ScoutError('timeout')), Math.max(1, deadline - Date.now()));
    stream.on('data', (c) => { size += c.length; if (size > maxBytes) stop(new ScoutError('too_large')); else chunks.push(c); });
    stream.on('end', () => stop(null, Buffer.concat(chunks)));
    stream.on('error', (e) => stop(mapNetError(e)));
    res.on('aborted', () => stop(new ScoutError('http_error', 'connection closed early')));
  });
}

function decode(buf, contentType) {
  const named = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? buf.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try { return new TextDecoder(named).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}
