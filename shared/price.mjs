// Reads prices out of text. When a number could mean two things, it gives up instead of guessing.

const CODE_BY_SYMBOL = new Map(Object.entries({
  'NT$': 'TWD', 'NTD': 'TWD', 'TWD': 'TWD',
  'US$': 'USD', 'USD': 'USD',
  'HK$': 'HKD', 'HKD': 'HKD',
  'CA$': 'CAD', 'C$': 'CAD', 'CAD': 'CAD',
  'AU$': 'AUD', 'A$': 'AUD', 'AUD': 'AUD',
  'S$': 'SGD', 'SG$': 'SGD', 'SGD': 'SGD',
  'NZ$': 'NZD', 'NZD': 'NZD',
  '€': 'EUR', 'EUR': 'EUR', '£': 'GBP', 'GBP': 'GBP',
  'JPY': 'JPY', '円': 'JPY', 'CNY': 'CNY', 'RMB': 'CNY',
  'THB': 'THB', '฿': 'THB', '₩': 'KRW', 'KRW': 'KRW',
  // One sign, several currencies. The wish says which one it means.
  '$': 'DOLLAR', '＄': 'DOLLAR', '¥': 'YEN', '￥': 'YEN', '元': 'YUAN',
}));

const SHARED_SIGNS = {
  DOLLAR: ['USD', 'TWD', 'HKD', 'CAD', 'AUD', 'SGD', 'NZD'],
  YEN: ['JPY', 'CNY'],
  YUAN: ['TWD', 'CNY'],
};

export const CURRENCIES = ['USD', 'TWD', 'EUR', 'GBP', 'JPY', 'CNY', 'HKD', 'CAD', 'AUD', 'SGD', 'NZD', 'THB', 'KRW'];

export function normalizeCurrency(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  return CODE_BY_SYMBOL.get(s) ?? CODE_BY_SYMBOL.get(s.toUpperCase()) ?? null;
}

// { ok, assumed }: assumed means the page only showed a sign that several currencies share.
export function currencyMatches(found, wanted) {
  if (!found) return { ok: false, assumed: false };
  if (found === wanted) return { ok: true, assumed: false };
  if (SHARED_SIGNS[found]?.includes(wanted)) return { ok: true, assumed: true };
  return { ok: false, assumed: false };
}

const THIN = '\u00a0\u202f\u2009';

// "1,299.00" -> "1299.00", "1.299,00" -> "1299.00", "1.299" -> null (could be 1299 or 1.299)
export function parseAmount(raw) {
  let s = String(raw).trim().replace(new RegExp(`[${THIN}]`, 'g'), ' ').replace(/[’]/g, "'");
  if (!/^\d[\d.,' ]*$/.test(s) || /[.,' ]$/.test(s)) return null;
  if (/[' ]/.test(s)) {
    const m = s.match(/^(\d{1,3}(?:[' ]\d{3})+)((?:[.,]\d{1,2})?)$/);
    if (!m) return null;
    s = m[1].replace(/[' ]/g, '') + m[2].replace(',', '.');
    return clean(s);
  }
  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;
  if (dots === 0 && commas === 0) return clean(s);
  if (dots > 0 && commas > 0) {
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    if (s.split(dec).length !== 2) return null;
    const [whole, frac] = s.split(dec);
    if (!/^\d{1,2}$/.test(frac) || !groupedByThree(whole, thou)) return null;
    return clean(whole.split(thou).join('') + '.' + frac);
  }
  const sep = dots ? '.' : ',';
  const parts = s.split(sep);
  if (parts.length > 2) return groupedByThree(s, sep) ? clean(parts.join('')) : null;
  const [whole, frac] = parts;
  if (/^\d{1,2}$/.test(frac)) return clean(`${whole}.${frac}`);
  if (frac.length === 3 && sep === ',' && /^[1-9]\d{0,2}$/.test(whole)) return clean(whole + frac);
  return null;
}

function groupedByThree(s, sep) {
  const [first, ...rest] = s.split(sep);
  return /^\d{1,3}$/.test(first) && rest.length > 0 && rest.every((p) => /^\d{3}$/.test(p));
}

function clean(s) {
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) return null;
  const [whole, frac] = s.split('.');
  const w = whole.replace(/^0+(?=\d)/, '');
  return frac ? `${w}.${frac.padEnd(2, '0')}` : w;
}

const NUM = `\\d(?:[\\d.,'’${THIN}]{0,18}\\d)?`; // a longer run of digits is never a price
const BEFORE = '(?:NT|US|HK|CA|AU|SG|NZ|C|A|S)?\\$|＄|€|£|¥|￥|฿|₩|\\b(?:USD|TWD|NTD|EUR|GBP|JPY|CNY|RMB|HKD|CAD|AUD|SGD|NZD|THB|KRW)';
const AFTER = '€|£|円|元|\\b(?:USD|TWD|NTD|EUR|GBP|JPY|CNY|RMB|HKD|CAD|AUD|SGD|NZD|THB|KRW)\\b';
const SP = `[ ${THIN}]?`;
const PRICE_RE = new RegExp(`(?:(${BEFORE})${SP}(${NUM}))|(?:(?<![\\d.,])(${NUM})${SP}(${AFTER}))`, 'g');

// Amounts that are not the price of the thing: instalments, discounts, delivery, old prices, gifts.
const NOT_A_PRICE_AFTER = /^\s*(?:\/\s*(?:mo|month|wk|week|月|期)|(?:per|a|each) (?:month|week)|monthly|weekly|off\b|back\b|x\s*\d+|×\s*\d+|for \d+ months|shipping|delivery|gift card|coupon|credit|cash ?back|運費|折價|折扣|折抵|回饋|購物金)/i;
const NOT_A_PRICE_BEFORE = /(?:save(?: up to)?|savings?(?: of)?|discount(?: of)?|(?:orders?|spend|shipping|delivery)(?: over| on)?|over|up to|payments? of|was|were|list(?: price)?|rrp|msrp|reg(?:ular)?(?:\.| price)?|original(?: price)?|deposit(?: of)?|coupon|gift card|每月|月付|每期|分期|期付|現省|省下?|折抵|折價|現折|折|滿|運費|贈|送|回饋|訂金|原價|定價|市價|建議售價)\s*[:：]?\s*\+?\s*$/i;

export function findPrices(text) {
  const out = [];
  for (const m of text.matchAll(PRICE_RE)) {
    const sign = m[1] ?? m[4];
    const num = m[2] ?? m[3];
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    const after = text.slice(end, end + 24);
    if (NOT_A_PRICE_AFTER.test(after) || NOT_A_PRICE_BEFORE.test(before)) continue;
    // "1 299 €", "$20K", "2萬8800元": only part of the number was read, so its value is unknown.
    const cut = (m[3] && /[\d萬万億亿][ \u00a0\u202f\u2009]?$/.test(before)) || /^(?:[ \u00a0\u202f\u2009]\d{3}(?![\da-z])|[.,'’]?\d|\s?(?:[km]\b|thousand|million|billion|[萬万億亿]))/i.test(after);
    const value = cut ? null : parseAmount(num);
    if (value != null && Number(value) === 0) continue; // "$0 down", "delivery $0"
    out.push({ value, currency: normalizeCurrency(sign), raw: m[0], index: m.index });
    if (out.length >= 400) break;
  }
  return out;
}

// True when a shared sign like $ could stand for this currency.
export const signCouldMean = (sign, code) => !!SHARED_SIGNS[sign]?.includes(code);

export function formatMoney(value, currency) {
  if (value == null) return '';
  const n = Number(value);
  const digits = ['TWD', 'JPY', 'KRW'].includes(currency) && Number.isInteger(n) ? 0 : 2;
  const num = n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  const sign = { USD: 'US$', TWD: 'NT$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$', CAD: 'CA$', AUD: 'A$', SGD: 'S$', NZD: 'NZ$' }[currency];
  return sign ? sign + num : `${currency ?? ''} ${num}`.trim();
}
