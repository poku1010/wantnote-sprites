// Pages that once fooled an earlier version, or easily could. Better no answer than a wrong one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extract } from '../scout/extract.mjs';
import { decide, needsAnEye } from '../elf/rules.mjs';

function read(html, { limit = '30000', currency = 'TWD', match = ['mini'], avoid = [], op = 'lt' } = {}) {
  const want = { kind: 'price_below', title: 'x', condition: { op, value: limit, currency, match, avoid } };
  const got = extract({ kind: 'price_below', extract: { match, avoid } }, { body: html, contentType: 'text/html' });
  const r = decide(want, { ok: true, ...got });
  return [r.outcome, r.value ?? null];
}
const usd = (html, o = {}) => read(html, { limit: '500', currency: 'USD', ...o });
const never = (rows, f, o) => { for (const h of rows) assert.notEqual(f(h, o)[0], 'met', h); };

test('another product never lends its price', () => {
  never([
    '<h3>Mac mini M5</h3><p>Coming soon</p><h3>USB-C Cable</h3><p>$19.00</p>',
    '<ul><li><h3>Mac mini</h3>Sold out</li><li><h3>Cable</h3>$19.00</li></ul>',
    '<ul><li>$599.00<h3>Mac mini</h3></li><li>$19.00<h3>USB-C Cable</h3></li></ul>',
    '<div>Mac mini</div><div>$599.00</div><div>USB-C Cable</div><div>$19.00</div>',
  ], usd);
  assert.deepEqual(usd('<ul><li>$19<h3>Cable</h3></li><li>$499.00<h3>Mac mini</h3></li></ul>'), ['met', '499.00'], 'price above its own name');
});

test('instalments, delivery, discounts, gifts and old prices are not the price', () => {
  const big = '<h1>Mac mini</h1><p>網路價 $32,900</p>';
  for (const extra of ['每期 $2,742 x 12', '2,742元/期', '運費 $80', '領券折 $500', '登記送 $1,000', '滿 $490 免運', '分期 NT$2,742 x 12 期', '省 $2,000', '現折$300'])
    for (const html of [`${big}<p>${extra}</p>`, `<h1>Mac mini</h1><p>${extra}</p><p>網路價 $32,900</p>`]) assert.deepEqual(read(html), ['not_met', '32900'], html);
  never(['4 payments of $19.99', '$33.29 x 24 months', '$33.29/mo', '$5.99 shipping', 'Free shipping over $35', 'Save up to $5', '$10 gift card', 'Was $15.00', 'List price: $15.00', '$20 off', 'RRP $15'].map((x) => `<h1>Mac mini</h1><p>${x}</p>`), usd);
  never(['<h1>Mac mini</h1><p>原價$28,000 售完</p>', '<h1>Mac mini</h1><p>建議售價 NT$28,000</p>'], read);
});

test('a number that was only partly read has no value', () => {
  never(['1 299 €', '1\u00a0299,00 €', '1.299 €', '1.299 € zzgl. 5,99 € Versand'].map((x) => `<h1>Mac mini</h1><p>${x}</p>`), read, { currency: 'EUR', limit: '1000' });
  never(['$1 299', '$20K', '$1.5 million', '$0'].map((x) => `<h1>Mac mini</h1><p>${x}</p>`), usd);
  never(['31 800元', '3萬8800元', '$3萬'].map((x) => `<h1>Mac mini</h1><p>${x}</p>`), read);
  assert.deepEqual(usd('<h1>Mac mini</h1><p>$499 256GB</p>'), ['met', '499']);
});

test('ways Taiwanese shops write a price', () => {
  for (const x of ['NT$28,800', '$28,800', '28,800元', 'NTD$28,800', '特價 NT$ 28,800', '售價：28,800 元', 'TWD 28,800']) assert.deepEqual(read(`<h1>Mac mini</h1><p>${x}</p>`), ['met', '28800'], x);
});

test('page data: free, sold out, monthly, negative and odd numbers', () => {
  const ld = (offers, rest = '') => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Mac mini', offers })}</script><h1>Mac mini</h1>${rest}`;
  never([
    ld({ price: '0', priceCurrency: 'USD', availability: 'https://schema.org/OutOfStock' }),
    ld({ price: 399, priceCurrency: 'USD', availability: 'https://schema.org/SoldOut' }, '<p>$399</p>'),
    ld({ priceSpecification: { price: 33.29, priceCurrency: 'USD', referenceQuantity: { unitCode: 'MON' } } }),
    ld({ price: -1, priceCurrency: 'USD' }),
  ], usd);
  assert.deepEqual(usd(ld({ price: 25.200000000000003, priceCurrency: 'USD' })), ['met', '25.20']);
  assert.notEqual(read(ld({ price: 599, priceCurrency: 'USD' }, '<p>$599</p>'))[0], 'met', 'the page says dollars are US dollars');
  assert.notEqual(read(ld({ price: 599, priceCurrency: 'USD' }, '<p>$499</p>'))[0], 'met');
});

test('words: whole words, and not right after a "not"', () => {
  const found = (phrase, html) => extract({ kind: 'text_appears', extract: { phrase } }, { body: html, contentType: 'text/html' }).candidates.length;
  for (const [p, h] of [['in stock', '<p>Not in stock</p>'], ['available', '<p>Unavailable</p>'], ['available', '<p>not yet available</p>'], ['有貨', '<p>目前沒有貨</p>'], ['開放報名', '<p>尚未開放報名</p>'], ['in stock', '<p>out of stock</p>']]) assert.equal(found(p, h), 0, h);
  for (const [p, h] of [['in stock', '<p>In stock now</p>'], ['有貨', '<p>現在有貨</p>'], ['in stock', '<p>Blue: not in stock</p><p>Red: in stock</p>']]) assert.equal(found(p, h), 1, h);
});

test('true from the first look, or a huge fall: ask a person', () => {
  const want = { kind: 'price_below', condition: {} };
  assert.match(needsAnEye(want, { value: '80', currency: 'TWD' }, null), /already/);
  assert.match(needsAnEye(want, { value: '80', currency: 'TWD' }, '32900'), /fell a lot/);
  assert.equal(needsAnEye(want, { value: '18', currency: 'USD' }, '24'), null);
  assert.equal(needsAnEye({ ...want, condition: { vouched: '18.00' } }, { value: '18.00', currency: 'USD' }, null), null);
});

test('long odd lines do not stall the reader', () => {
  const t = Date.now();
  read(`<h1>Mac mini</h1><p>${"1'".repeat(900_000)}</p>`); read(`<h1>Mac mini</h1><p>${'$1 mini '.repeat(200_000)}</p>`); read('<p>$1</p>'.repeat(150_000)); read(`<p>${'x '.repeat(900_000)}$5</p>`);
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
});
