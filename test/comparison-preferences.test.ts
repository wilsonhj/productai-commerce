import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveComparison, fixtureComparison } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

const card: Card = {
  id: 'test', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Fixture claim.',
  sourceUrl: 'https://example.org/manufacturer', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};

test('delivery durations do not override a dollar budget or become a budget themselves', async () => {
  for (const [prompt, expected] of [
    ['Delivery in under 3 days. My budget is $150.', [14900, 9900]],
    ['Shipping in up to 2 business days. Budget $100.', [9900]],
    ['Pickup in under 90 minutes', [14900, 9900]],
    ['Delivery in no more than 24 hours', [14900, 9900]],
    ['Delivery in under 2 weeks', [14900, 9900]],
    ['Delivery in under 1.5 hours', [14900, 9900]],
  ] as const) {
    const result = await fixtureComparison(card, { prompt });
    assert.deepEqual(result.options.map(option => option.priceCents), expected, prompt);
  }
});

test('an explicit dollar budget takes priority over a bare shortlist limit', async () => {
  const result = await fixtureComparison(card, { prompt: 'Keep the shortlist under 3; my budget is $100.' });
  assert.deepEqual(result.options.map(option => option.priceCents), [9900]);
});

test('explicit condition limits filter the example listings', async () => {
  for (const [prompt, expected] of [
    ['Open-box only', ['open_box']],
    ['Only open box listings, please', ['open_box']],
    ['No used, open-box only', ['open_box']],
    ['No used and only open-box', ['open_box']],
    ['Only refurbished listings', []],
    ['Used only', []],
  ] as const) {
    const result = await fixtureComparison(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), expected, prompt);
  }
});

const shopping = [
  { title: 'Scarlett Solo audio interface', price: '$55', source: 'example.com', link: 'https://example.com/unknown' },
  { title: 'Used Scarlett Solo audio interface', price: '$60', source: 'example.com', link: 'https://example.com/used' },
  { title: 'Brand-new Scarlett Solo audio interface', price: '$110', source: 'example.com', link: 'https://example.com/new' },
  { title: 'Refurbished Scarlett Solo audio interface', price: '$70', source: 'example.com', link: 'https://example.com/refurbished' },
  { title: 'Open-box Scarlett Solo audio interface', price: '$80', source: 'example.com', link: 'https://example.com/open-box' },
];
const compare = createLiveComparison('test-only', {
  fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }),
});

test('live results filter required conditions and exclusions before applying the retailer cap', async () => {
  for (const [prompt, expected] of [
    ['Open-box only', ['open_box']],
    ['Only open-box or refurbished', ['refurbished', 'open_box']],
    ['Only open-box units or refurbished items', ['refurbished', 'open_box']],
    ['New, refurbished or open-box listings only. No new.', ['refurbished', 'open_box']],
    ['Only refurbished or open-box listings. No refurbished.', ['open_box']],
  ] as const) {
    const result = await compare(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), expected, prompt);
  }
});

test('a soft condition preference leaves other conditions eligible', async () => {
  for (const prompt of ['Prefer open-box', 'Open box or refurbished is fine', 'Open-box only if it has a warranty']) {
    const result = await compare(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), ['unspecified', 'used'], prompt);
  }
});
