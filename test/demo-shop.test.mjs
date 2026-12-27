import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PRICES, shopPage } from '../demo-site/shop-page.mjs';
import { extract } from '../scout/extract.mjs';

test('the demo shop: the public page is the tested page, and each price reads as one price', () => {
  assert.equal(shopPage('24.00'), fs.readFileSync(new URL('../demo-site/index.html', import.meta.url), 'utf8'));
  for (const price of PRICES) {
    const { candidates } = extract({ kind: 'price_below', extract: { match: ['red', 'train'] } }, { body: shopPage(price), contentType: 'text/html' });
    assert.deepEqual([...new Set(candidates.map((c) => `${Number(c.value)} ${c.currency}`))], [`${Number(price)} USD`]);
  }
});
