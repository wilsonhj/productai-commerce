import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

test('a rental is never a purchase, and demo stock is labelled in shopping results', async () => {
  for (const [country, currency] of [['GB', 'GBP'], ['US', 'USD']]) {
    const query = { text: 'ESP-900XL', country, currency };
    for (const label of ['Rental', 'for Rent', 'B-Stock', 'Demo unit', 'Ex-Display', 'Scratch and Dent']) {
      const title = 'ESP-900XL - ' + label;
      const link = 'https://shop.example/p/esp-900xl';
      const price = country === 'GB' ? '£50.00' : '$50.00';
      const fetch = async () => Response.json({ shopping: [{ title, link, price, source: 'Example' }],
        results: [{ title, url: link, content: 'Price: ' + price }] });
      const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
      if (label.includes('Rent')) {
        assert.deepEqual(leads, []);
        assert.deepEqual(await createWebOfferSource('example-only', { fetch }).find(query), []);
      } else assert.equal(leads[0]?.condition, 'open_box', label);
    }
  }
});

test('new-only product links reject demo paths and unpriced lookalikes with another model number', async () => {
  for (const [productName, title, slug] of [
    ['Scarlett 2i2', 'Scarlett 2i2', 'demo-scarlett-2i2'],
    ['Scarlett 2i2', 'Scarlett 2i2', 'scarlett-2i2-demo'],
    ['Widget Pro 500', 'Widget Pro 300', 'widget-pro-300'],
    ['Widget Pro 500', 'Widget Pro 500', 'widget-pro-500'],
  ]) {
    const fetch = async () => Response.json({ results: [{ title, url: 'https://shop.example/products/' + slug, snippet: 'Details' }] });
    const lookup = createLiveComparison('example-only', { provider: 'perplexity', fetch, retailers: new Map([['shop', 'shop.example']]) });
    const answer = await lookup({ ...cards[0], productName }, { prompt: 'New only' });
    assert.equal(answer.evidence.some(row => row.field === 'product_page'), slug === 'widget-pro-500', slug);
  }
});
