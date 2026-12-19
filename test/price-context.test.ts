import assert from 'node:assert/strict';
import test from 'node:test';
import { createPerplexityOfferSource, createWebOfferSource } from '../src/engine/offers.ts';
import { snippetPrice } from '../src/perplexity.ts';

test('a browser price field cannot end halfway through a number', () => {
  for (const separator of [' · ', ' | ', ' • ', ' ; ', ' . ', '\n']) {
    assert.equal(snippetPrice('Example', '/item', 'Price: $2' + separator + '599.99'), undefined);
  }
});

test('single-line search breadcrumbs keep a price while table cells do not', async () => {
  const results = [
    'Store A | $1,499.00 | Free shipping', 'Sony a7 V | $2,499.00 | In Stock | Example',
    'Buy now | Price: $1,499.00 | Example', 'Plan | Terms | Price\nBasic | Monthly | $100',
    '| $1,499.00 |', 'Store A | $1,499.00 |',
  ].map((snippet, i) => ({ title: 'Example item', url: 'https://shop' + i + '.example/item', snippet, content: snippet }));
  for (const source of [createWebOfferSource, createPerplexityOfferSource]) {
    const leads = await source('example-only', { fetch: async () => Response.json({ results }) })
      .find({ text: 'Example item', country: 'US', currency: 'USD' });
    assert.deepEqual(leads.map(lead => lead.priceCents), [149900, 249900, 149900, null, null, null]);
  }
});
