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

test('a return or warranty period in the next field cannot extend the price', () => {
  for (const policy of ['30-day returns', '2-year warranty', '30 days to return', '12 month guarantee', '14-day return policy']) {
    assert.equal(snippetPrice('Example', '/item', 'Price: $149.99. ' + policy + '.'), '$149.99', policy);
  }
  for (const fragment of ['599.99', '499', '49.90 warranty']) {
    assert.equal(snippetPrice('Example', '/item', 'Price: $2. ' + fragment), undefined);
  }
});

test('warranty and return periods can also start on a new line', () => {
  for (const policy of ['30-day returns', '12 months limited warranty', '30 days free returns', '30-day money-back guarantee', '2-year manufacturer warranty']) {
    for (const boundary of ['. ', '\n']) {
      assert.equal(snippetPrice('Example', '/item', 'Price: $149.99' + boundary + policy), '$149.99', policy);
    }
  }
  assert.equal(snippetPrice('Example', '/item', 'Price: $149.99\n599.99'), undefined);
});
