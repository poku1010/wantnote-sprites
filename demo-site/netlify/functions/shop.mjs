import { getStore } from '@netlify/blobs';
import { PRICES, shopPage } from '../../shop-page.mjs';

// The price is kept in a store, so a price cut needs no new deploy. A store that can't be read is an error, never a guess.
export default async () => {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
  let price;
  try { price = await getStore({ name: 'toy-shop', consistency: 'strong' }).get('price'); }
  catch (e) { console.error(e); return new Response('The shop is closed for a moment.', { status: 503, headers }); }
  return new Response(shopPage(PRICES.includes(price) ? price : PRICES[0]), { headers });
};

export const config = { path: '/', method: ['GET', 'HEAD'] };
