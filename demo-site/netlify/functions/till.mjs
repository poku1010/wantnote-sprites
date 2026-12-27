import { createHash, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { PRICES } from '../../shop-page.mjs';

// The till: whoever holds the shopkeeper's code (TILL_CODE, set in Netlify) can pick one of two prices.
const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" };
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const page = (note, status = 200) => new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The till | Santa's Toy Shop (demo)</title>
<style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#2b1a12;background:#fbf4e8}
main{max-width:24rem;margin:0 auto;padding:48px 24px}
h1{font-size:28px;line-height:36px;margin:0 0 24px}
label{display:block}
input,button{font:inherit;box-sizing:border-box;min-height:48px;width:100%;margin:8px 0;padding:8px 12px;border:1px solid #6b5347;border-radius:8px;background:#fff;color:inherit}
button{background:#8f1d1d;border-color:#8f1d1d;color:#fff}
</style>
</head>
<body>
<main>
<h1>The till</h1>
<p role="status">${note}</p>
<form method="post">
<label for="code">Shopkeeper's code</label>
<input id="code" name="code" type="password" autocomplete="off" required>
${PRICES.map((p) => `<button name="price" value="${p}">Set the train to $${p}</button>`).join('\n')}
</form>
</main>
</body>
</html>
`, { status, headers });

export default async (req) => {
  if (req.method === 'GET') return page('Pick a price for the red wooden train.');
  const right = process.env.TILL_CODE;
  const form = await req.formData().catch(() => null);
  const code = form?.get('code');
  const price = form?.get('price');
  if (!right || typeof code !== 'string' || !same(code, right)) return page('That code is not right.', 403);
  if (!PRICES.includes(price)) return page('Pick one of the two prices.', 400);
  await getStore('toy-shop').set('price', price);
  return page(`Done. The train is now $${price}.`);
};

export const config = { path: '/till', method: ['GET', 'POST'], rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
