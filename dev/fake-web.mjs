// A pretend internet for local runs: real HTTP on 127.0.0.1, reached under made-up public names.
// The scout's address rules still apply to the made-up names, so nothing in the scout is switched off.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo-site');
const read = (f) => fs.readFileSync(path.join(site, f), 'utf8');

export function createFakeWeb(state = {}) {
  Object.assign(state, { price: '24.00', release: 'v0.1.0', log: [], ...state });
  const shop = (price) => read('index.html').replaceAll('24.00', price).replaceAll('Red wooden train', state.name ?? 'Red wooden train');
  const page = (body) => `<!doctype html><title>t</title><main><h1>Red wooden train</h1>${body}</main>`;
  const routes = {
    'santas-toy-shop.example/': () => shop(state.price),
    'naughty-shop.example/': () => read('naughty.html'),
    'numbers.example/us': () => page('<p>Now US$1,299.00</p>'),
    'numbers.example/eu': () => page('<p>Jetzt 1.299,00 €</p>'),
    'numbers.example/unclear': () => page('<p>Jetzt 1.299 €</p>'),
    'numbers.example/two': () => page('<p>Small $18.00</p><p>Large $24.00</p>'),
    'numbers.example/twins': () => page('<p>$20.00</p><p>$30.00</p>'),
    'numbers.example/gone': () => '<script type="application/ld+json">{"name":"Red wooden train","offers":{"price":18,"priceCurrency":"USD","availability":"https://schema.org/OutOfStock"}}</script><h1>Red wooden train</h1><p>$18.00</p>',
    'numbers.example/none': () => page('<p>Ask in store.</p>'),
    'numbers.example/loose': () => '<!doctype html><main><p>Loco rouge en bois</p><p>Our price today $17.50</p></main>',
  };
  const server = http.createServer((req, res) => {
    const host = req.headers.host;
    const url = new URL(req.url, `https://${host}`);
    state.log.push({ method: req.method, host, path: url.pathname, headers: req.headers });
    const html = (body, status = 200) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
    if (host === 'api.github.com') {
      if (!state.release) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"message":"Not Found"}'); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ tag_name: state.release, name: `WantNote ${state.release}`, published_at: '2026-12-27T00:00:00Z' }));
    }
    const key = host + url.pathname;
    if (routes[key]) return html(routes[key]());
    if (key === 'tricky.example/internal') { res.writeHead(302, { location: 'https://169.254.169.254/latest/meta-data' }); return res.end(); }
    if (key === 'tricky.example/elf') { res.writeHead(302, { location: 'http://http--wantnote-elf.sprite.internal/api/state' }); return res.end(); }
    if (key === 'tricky.example/elsewhere') { res.writeHead(302, { location: 'https://naughty-shop.example/' }); return res.end(); }
    if (key === 'tricky.example/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (key === 'tricky.example/busy') return html('no robots', 403);
    if (key === 'tricky.example/down') return html('oops', 503);
    if (key === 'tricky.example/big') { res.writeHead(200, { 'content-type': 'text/html' }); const c = Buffer.alloc(64 * 1024, 'a'); let n = 160; const pump = () => { while (n-- > 0) if (!res.write(c)) return void res.once('drain', pump); res.end(); }; return pump(); }
    if (key === 'tricky.example/slow') return void setTimeout(() => html(shop('18.00')), state.slowMs ?? 5000).unref();
    if (key === 'tricky.example/pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end('%PDF'); }
    html('not found', 404);
  });
  return { server, state };
}

export function fakeTransport(port) {
  return { open: (url, options) => http.request({ host: '127.0.0.1', port, path: url.pathname + url.search, method: options.method, headers: { ...options.headers, host: url.hostname }, agent: false }) };
}
