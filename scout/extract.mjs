// Turns a fetched page into candidates. It reports what the page says and decides nothing.
import { LIMITS } from '../shared/contract.mjs';
import { findPrices, normalizeCurrency, parseAmount, signCouldMean } from '../shared/price.mjs';
import { readHtml, squeeze } from './html.mjs';

export function extract(job, { body, contentType }) {
  const isJson = /json/i.test(contentType);
  if (job.kind === 'new_release') return extractRelease(body, isJson);
  const page = isJson || /text\/plain/i.test(contentType)
    ? { title: '', text: squeeze(body), jsonLd: [], starts: new Map() }
    : readHtml(body);
  if (job.kind === 'text_appears') return extractPhrase(page, job.extract.phrase);
  return extractPrice(page, job.extract);
}

function extractRelease(body, isJson) {
  let data = null;
  try { if (isJson) data = JSON.parse(body); } catch { /* reported as no candidate */ }
  const tag = typeof data?.tag_name === 'string' ? clip(oneLine(data.tag_name), 100) : null;
  if (!tag) return { candidates: [], text_excerpt: clip(squeeze(body), 500) };
  const name = typeof data.name === 'string' ? clip(oneLine(data.name), 120) : '';
  const when = typeof data.published_at === 'string' ? clip(data.published_at, 30) : '';
  const quote = clip(`tag_name: ${tag}${when ? `, published_at: ${when}` : ''}`, LIMITS.quoteChars);
  return {
    candidates: [{ value: tag, currency: null, quote, method: 'api', label: name || tag }],
    text_excerpt: `${quote}\nname: ${name}`,
  };
}

function extractPhrase(page, phrase) {
  const at = findPhrase(page.text, phrase);
  if (at === -1) return { candidates: [], text_excerpt: clip(page.text, 1500) };
  const quote = lineAround(page.text, at, String(phrase).length);
  return {
    candidates: [{ value: 'present', currency: null, quote, method: 'text_rule', label: clip(page.title, LIMITS.labelChars) }],
    text_excerpt: windowAround(page.text, at, 1500),
  };
}

// Whole words only, and not right after a "not": "in stock" must not match "Not in stock", nor 有貨 match 沒有貨.
const NEGATED = /(?:\b(?:not|no longer|not yet|never|out of|without|isn't|aren't)|n't|[沒没無无未不非]有?)\s*$/i;

function findPhrase(text, phrase) {
  const hay = text.replace(/\s/g, ' ').toLowerCase();
  const need = String(phrase).replace(/\s+/g, ' ').trim().toLowerCase();
  const word = /[a-z0-9]/;
  for (let at = hay.indexOf(need); at !== -1; at = hay.indexOf(need, at + 1)) {
    if (word.test(need[0]) && word.test(hay[at - 1] ?? '')) continue;
    if (word.test(need.at(-1)) && word.test(hay[at + need.length] ?? '')) continue;
    if (NEGATED.test(text.slice(Math.max(0, at - 14), at))) continue;
    return at;
  }
  return -1;
}

function extractPrice(page, want) {
  const data = pricesInJsonLd(page.jsonLd, want);
  const structured = data.found;
  // When the page's own data names one currency, a bare "$" on the page means that one.
  const codes = [...new Set(structured.map((s) => s.currency))];
  const visible = pricesInText(page, want).map((v) => (codes.length === 1 && signCouldMean(v.currency, codes[0]) ? { ...v, currency: codes[0] } : v));
  let chosen;
  if (structured.length) {
    const agrees = structured.some((s) => visible.some((v) => Number(v.value) === Number(s.value)));
    // The page's data and what a person sees disagree: report both and let the person choose.
    chosen = visible.length && !agrees ? [...structured, ...visible] : structured.map((s) => {
      const seen = visible.find((v) => Number(v.value) === Number(s.value));
      return seen ? { ...s, quote: seen.quote, at: seen.at } : s;
    });
  } else {
    chosen = visible;
  }
  chosen = chosen.slice(0, LIMITS.candidates);
  const firstAt = chosen.find((c) => c.at != null)?.at ?? findAnchor(page.text, want);
  const fragments = chosen.filter((c) => c.at == null).map((c) => c.quote);
  const tail = fragments.length ? `\n[structured data]\n${fragments.join('\n')}` : '';
  let excerpt = windowAround(page.text, firstAt, LIMITS.excerptChars - tail.length) + tail;
  const candidates = chosen
    .filter((c) => excerpt.includes(c.quote))
    .map(({ at, ...c }) => c);
  return { candidates, text_excerpt: excerpt, sold_out: data.soldOut };
}

// Does a line or product name hold every word the wish asks for, and none it rules out?
export function labelFits(label, { match = [], avoid = [] }) {
  const words = wordSet(label);
  return match.every((w) => words.has(w.toLowerCase())) && !avoid.some((w) => words.has(w.toLowerCase()));
}

function wordSet(s) {
  const lower = String(s).toLowerCase();
  const set = new Set(lower.match(/[a-z0-9]+(?:\.[0-9]+)?|[^\x00-\x7f]+/g) ?? []);
  return { has: (w) => set.has(w) || (/[^\x00-\x7f]/.test(w) && lower.includes(w)) || (/[^a-z0-9]/.test(w) && lower.includes(w)) };
}

function pricesInText({ text, starts }, want) {
  const lines = [];
  let offset = 0;
  for (const line of text.split('\n')) { lines.push({ line, start: offset }); offset += line.length + 1; }
  const hits = [];
  for (const l of lines) l.prices = findPrices(l.line);
  for (let i = 0; i < lines.length && hits.length < 1000; i++) {
    if (!lines[i].prices.length) continue;
    const label = labelFor(lines, i, starts, want);
    for (const p of lines[i].prices) {
      if (p.value == null && !/\d/.test(p.raw)) continue;
      hits.push({
        value: p.value, currency: p.currency, method: 'text_rule',
        quote: lineAround(text, lines[i].start + p.index, p.raw.length),
        label: clip(oneLine(label.text), LIMITS.labelChars), fits: label.fits, prose: lines[i].line.length > 100, at: lines[i].start + p.index,
      });
    }
  }
  const wanted = want.match?.length || want.avoid?.length;
  const near = wanted ? hits.filter((h) => h.fits) : hits;
  // An amount mentioned in a long sentence only counts when no line shows a price on its own.
  const plain = near.filter((h) => !h.prose);
  return dedupe(plain.length ? plain : near).map(({ fits, prose, ...h }) => h);
}

// The name is usually on the price's own line or on one of the few lines above it, inside the same item.
// Cards that put the price first have it just below.
function labelFor(lines, i, starts, want) {
  const own = lines[i].line.slice(0, 2000);
  const wanted = (line) => want.match?.length && want.match.some((w) => wordSet(line).has(w.toLowerCase()));
  const isName = (line) => /[a-z\u0080-\uffff]{3,}/i.test(line.replace(/(?:NT|US|HK)?\$|[￥¥€£元円]|now|price|only|sale|網路價|售價|特價|價格|優惠價|會員價/gi, ''));
  if (wanted(own)) return { text: own, fits: labelFits(own, want) };
  let nearest = '';
  for (let back = 1; back <= 6 && i - back >= 0 && !starts.has(i - back + 1); back++) {
    const { line: full, prices } = lines[i - back];
    const line = full.slice(0, 2000);
    if (wanted(line)) return { text: line, fits: labelFits(line, want) };
    // Past another name, a price belongs to something else.
    if (prices.length && nearest) break;
    if (!nearest && !prices.length && isName(line)) nearest = line;
  }
  if (!nearest) {
    for (let on = 1; on <= 3 && i + on < lines.length && starts.get(i + on) !== 'item' && !lines[i + on].prices.length; on++) {
      const line = lines[i + on].line.slice(0, 2000);
      if (wanted(line)) return { text: line, fits: labelFits(line, want) };
      if (isName(line)) { nearest = line; break; }
    }
  }
  return { text: nearest || own, fits: !want.match?.length && labelFits(nearest || own, want) };
}

function pricesInJsonLd(blocks, want) {
  const found = [];
  let gone = 0;
  for (const raw of blocks) {
    let data;
    try { data = JSON.parse(raw); } catch { continue; }
    walk(data, 0, (product) => {
      const name = typeof product.name === 'string' ? oneLine(product.name) : '';
      for (const offer of [product.offers].flat(2)) {
        if (!offer || typeof offer !== 'object') continue;
        if (/(?:OutOfStock|SoldOut|Discontinued)\b/i.test(String(offer.availability ?? ''))) { if (labelFits(name, want)) gone++; continue; }
        for (const spec of offerPrices(offer)) {
          const value = typeof spec.price === 'number' ? fromNumber(spec.price) : /^\s*-/.test(spec.price) ? undefined : parseAmount(String(spec.price).replace(/^[^\d]+|[^\d]+$/g, ''));
          if (value === undefined || Number(value) === 0 && value !== null) continue; // no real price
          found.push({
            value,
            currency: normalizeCurrency(spec.currency),
            quote: clip(`"name":${JSON.stringify(clip(name, 100))},"price":${JSON.stringify(spec.price)},"priceCurrency":${JSON.stringify(spec.currency ?? null)}`, LIMITS.quoteChars),
            method: 'json_ld', label: clip(name, LIMITS.labelChars), at: null,
          });
        }
      }
    });
  }
  const fits = dedupe(found.filter((f) => labelFits(f.label, want)));
  return { found: fits, soldOut: gone > 0 && !fits.length };
}

const fromNumber = (n) => (Number.isFinite(n) && n > 0 && n < 1e12 ? String(Math.round(n * 100) / 100).replace(/^(\d+\.\d)$/, '$10') : undefined);

function offerPrices(offer) {
  const out = [];
  const currency = offer.priceCurrency;
  if (scalar(offer.price)) out.push({ price: offer.price, currency });
  else if (scalar(offer.lowPrice)) out.push({ price: offer.lowPrice, currency });
  else for (const s of [offer.priceSpecification].flat()) if (scalar(s?.price) && !s.referenceQuantity && !s.billingDuration && !s.billingIncrement) out.push({ price: s.price, currency: s.priceCurrency ?? currency });
  if (!out.length && Array.isArray(offer.offers)) for (const o of offer.offers.slice(0, 50)) out.push(...offerPrices({ ...o, offers: undefined }));
  return out;
}

function walk(node, depth, visit) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) { for (const x of node.slice(0, 300)) walk(x, depth + 1, visit); return; }
  if (node.offers) visit(node);
  for (const [k, v] of Object.entries(node)) if (k !== 'offers') walk(v, depth + 1, visit);
}

const scalar = (x) => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && x.length < 40);

function dedupe(items) {
  const seen = new Set();
  return items.filter((x) => {
    const key = [x.value, x.currency, x.label].join('|');
    return seen.has(key) ? false : seen.add(key);
  });
}

function findAnchor(text, want) {
  const lower = text.toLowerCase();
  for (const w of want.match ?? []) { const at = lower.indexOf(w.toLowerCase()); if (at !== -1) return at; }
  return 0;
}

function lineAround(text, at, len) {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  let end = text.indexOf('\n', at + len);
  if (end === -1) end = text.length;
  if (end - start <= LIMITS.quoteChars) return text.slice(start, end).trim();
  const s = Math.max(start, at - 80);
  return text.slice(s, Math.min(end, s + LIMITS.quoteChars)).trim();
}

function windowAround(text, at, size) {
  if (text.length <= size) return text;
  const start = Math.max(0, Math.min(at - Math.floor(size / 3), text.length - size));
  return text.slice(start, start + size);
}

// oneLine and clip keep labels and quotes inside the limits of the contract.
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
