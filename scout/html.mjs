// A small, forgiving HTML reader. It never runs anything on the page.
// It returns the text a person would see, plus JSON-LD blocks. Hidden and struck-out text is dropped.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template', 'iframe', 'object', 'svg', 'select', 'xmp', 'noembed', 'noframes']);
const STRUCK = new Set(['del', 's', 'strike']);
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th', 'tr', 'ul', 'option', 'button', 'summary', 'details']);
const ITEM = new Set(['li', 'article', 'tr']); // a new product usually starts here
const HEADING = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const ITEM_MARK = '\ue001';
const HEADING_MARK = '\ue002';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', euro: '€', pound: '£', yen: '¥', dollar: '$', copy: '©', reg: '®', trade: '™', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', thinsp: '\u2009', middot: '·', times: '×' };

export function decodeEntities(s) {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,10}));?/g, (all, dec, hex, name) => {
    if (name) return ENTITIES[name] ?? all;
    const cp = dec ? Number(dec) : parseInt(hex, 16);
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(cp);
  });
}

export function readHtml(html) {
  const jsonLd = [];
  let title = '';
  let text = '';
  let i = 0;
  let skipTag = null; // the hidden element we are inside
  let skipDepth = 0;
  const lower = html.toLowerCase();
  const n = html.length;

  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) { if (!skipTag) text += noMarks(html.slice(i)); break; }
    if (lt > i && !skipTag) text += noMarks(html.slice(i, lt));
    if (lower.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = html[lt + 1];
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const tag = readTag(html, lt);
    if (!tag) { if (!skipTag) text += '<'; i = lt + 1; continue; }
    i = tag.end;

    if (tag.closing) {
      if (skipTag === tag.name && --skipDepth === 0) skipTag = null;
      else if (!skipTag && BLOCK.has(tag.name)) text += '\n';
      continue;
    }
    if (RAW.has(tag.name) && !tag.selfClosing) {
      const close = lower.indexOf(`</${tag.name}`, i);
      const inner = html.slice(i, close === -1 ? n : close);
      const gt = close === -1 ? -1 : html.indexOf('>', close);
      i = gt === -1 ? n : gt + 1;
      if (tag.name === 'script' && /application\/ld\+json/i.test(tag.attrs.type ?? '') && jsonLd.length < 40) jsonLd.push(inner);
      if (tag.name === 'title' && !title) title = squeeze(decodeEntities(inner)).slice(0, 200);
      continue;
    }
    if (skipTag) { if (tag.name === skipTag && !tag.selfClosing && !VOID.has(tag.name)) skipDepth++; continue; }
    if (!VOID.has(tag.name) && !tag.selfClosing && (STRUCK.has(tag.name) || isHidden(tag.attrs))) {
      skipTag = tag.name;
      skipDepth = 1;
      continue;
    }
    if (BLOCK.has(tag.name)) text += ITEM.has(tag.name) ? `\n${ITEM_MARK}` : HEADING.has(tag.name) ? `\n${HEADING_MARK}` : '\n';
  }
  return { title, jsonLd, ...takeMarks(squeeze(decodeEntities(text))) };
}

// Moves the marks out of the text: starts maps a line number to 'item' or 'heading'.
function takeMarks(marked) {
  const lines = [];
  const starts = new Map();
  let waiting = null;
  for (const raw of marked.split('\n')) {
    if (raw.includes(ITEM_MARK)) waiting = 'item';
    else if (raw.includes(HEADING_MARK)) waiting ??= 'heading';
    const line = raw.replaceAll(ITEM_MARK, '').replaceAll(HEADING_MARK, '').trim();
    if (!line) continue;
    if (waiting) starts.set(lines.length, waiting);
    waiting = null;
    lines.push(line);
  }
  return { text: lines.join('\n'), starts };
}

function readTag(html, lt) {
  const n = html.length;
  let p = lt + 1;
  const closing = html[p] === '/';
  if (closing) p++;
  const nameStart = p;
  if (!/[a-zA-Z]/.test(html[p] ?? '')) return null;
  while (p < n && !/[\s/>]/.test(html[p])) p++;
  const name = html.slice(nameStart, p).toLowerCase();
  const attrs = {};
  let selfClosing = false;
  while (p < n) {
    while (p < n && /[\s/]/.test(html[p])) { selfClosing = html[p] === '/'; p++; }
    if (p >= n) break;
    if (html[p] === '>') return { name, attrs, closing, selfClosing: selfClosing && !isHtmlContainer(name), end: p + 1 };
    selfClosing = false;
    const aStart = p;
    p++;
    while (p < n && !/[\s=>/]/.test(html[p])) p++;
    const key = html.slice(aStart, p).toLowerCase();
    while (p < n && /\s/.test(html[p])) p++;
    let value = '';
    if (html[p] === '=') {
      p++;
      while (p < n && /\s/.test(html[p])) p++;
      const q = html[p];
      if (q === '"' || q === "'") {
        const e = html.indexOf(q, p + 1);
        value = html.slice(p + 1, e === -1 ? n : e);
        p = e === -1 ? n : e + 1;
      } else {
        const vs = p;
        while (p < n && !/[\s>]/.test(html[p])) p++;
        value = html.slice(vs, p);
      }
    }
    if (!(key in attrs)) attrs[key] = decodeEntities(value);
  }
  return { name, attrs, closing, selfClosing: false, end: n };
}

// Browsers ignore "/>" on ordinary elements such as <div/>.
function isHtmlContainer(name) {
  return !['svg', 'path', 'g'].includes(name) && !VOID.has(name);
}

function isHidden(attrs) {
  if ('hidden' in attrs) return true;
  const style = (attrs.style ?? '').toLowerCase().replace(/\s+/g, '');
  return /display:none|visibility:hidden|opacity:0(?![.\d])|opacity:0?\.0+(?!\d)|font-size:0(?![.\d])/.test(style);
}

const noMarks = (s) => s.replace(/[\ue001\ue002]/g, '');

export function squeeze(s) {
  return s.replace(/[ \t\r\f]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();
}
