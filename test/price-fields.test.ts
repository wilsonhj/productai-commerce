import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

const camera = cards.find(card => card.id === 'sony-a7-v')!;
const retailers = new Map([['shop', 'shop.example']]);
const sources = [createShoppingOfferSource, createPerplexityOfferSource, createWebOfferSource];

function listing(snippet: string, title = camera.productName, url = 'https://shop.example/products/sony-a7-v') {
  return async () => Response.json({
    results: [{ title, url, snippet, content: snippet }],
    shopping: [{ title, link: url, source: 'Shop', price: '$99.00', snippet }],
    organic: [],
  });
}

test('a restricted amount cannot pass a purchase budget or appear as a plain case price', async () => {
  for (const [snippet, title, expected] of [
    ['Price: $99.00. Currency: CAD.', undefined, null],
    ['Price: $99.00.', 'Sony a7 V Currency: CAD', null],
    ['Price: $99.00. Currency: USD.', undefined, 9900],
    ['Member $99.00', undefined, null],
    ['Members: US$99.00', undefined, null],
    ['Price: $99.00 with a premium annual membership.', undefined, null],
    ['Price: $99.00. Trusted by faculty members.', undefined, 9900],
    ['Price: $99.00. Free shipping with a membership.', undefined, 9900],
    ['', 'Sony a7 V rent-to-own ($99/month)', null],
    ['$99 per month', 'Sony a7 V body lease-to-own', null],
    ['Per month', 'Sony a7 V body lease-to-own', null],
    ['Price: $99.00 USD / week', undefined, null],
    ['Price: $99.00. Daily software updates.', undefined, 9900],
    ['Price: $99.00. 12 month warranty.', undefined, 9900],
  ] as const) {
    const fetch = listing(snippet, title);
    for (const provider of ['perplexity', 'serper'] as const) {
      const result = await createLiveComparison('example-only', { fetch, provider, retailers })(camera, { prompt: 'under $150' });
      assert.equal(result.options[0]?.priceCents ?? null, expected, [provider, title, snippet].join(' '));
    }
    for (const source of sources) {
      const leads = await source('example-only', { fetch }).find({ text: camera.productName, country: 'US', currency: 'USD' });
      assert.equal(leads[0]?.priceCents ?? null, expected, [source.name, title, snippet].join(' '));
    }
  }
});

test('the same dollar symbol and currency label must agree with the Canadian case', async () => {
  for (const source of sources) {
    for (const currency of ['USD', 'CAD']) {
      // Invented .ca host exercises the offline country mapping.
      const fetch = listing('Price: $99.00. Currency: ' + currency, camera.productName, 'https://shop.example.ca/item');
      const leads = await source('example-only', { fetch }).find({ text: camera.productName, country: 'CA', currency: 'CAD' });
      assert.equal(leads[0]?.priceCents, currency === 'CAD' ? 9900 : null, source.name);
    }
  }
});
