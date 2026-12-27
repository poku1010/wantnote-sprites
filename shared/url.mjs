// URL and address rules used on both Sprites. A wish URL must be a plain public https page.

const BLOCKED_SUFFIXES = [
  '.internal', '.local', '.localhost', '.localdomain', '.flycast', '.home.arpa', '.lan', '.intranet', '.onion',
];

export function checkUrl(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    return { ok: false, reason: 'not a web address' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'only https pages are allowed' };
  if (url.port !== '') return { ok: false, reason: 'only the normal https port is allowed' };
  if (url.username || url.password) return { ok: false, reason: 'the address must not hold a login' };
  if (url.href.length > 2000) return { ok: false, reason: 'the address is too long' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // The URL parser has already turned every way of writing an IPv4 address into four plain numbers.
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return { ok: false, reason: 'IP addresses are not allowed' };
  if (!host.includes('.')) return { ok: false, reason: 'the address needs a full site name' };
  if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return { ok: false, reason: 'internal addresses are not allowed' };
  url.hash = '';
  return { ok: true, url };
}

// "www." is the only difference we treat as the same site.
export function sameSite(a, b) {
  const norm = (h) => h.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return norm(a) === norm(b);
}
