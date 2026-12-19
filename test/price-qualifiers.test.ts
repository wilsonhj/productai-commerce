import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

const camera = cards.find(card => card.id === 'sony-a7-v')!;
const retailers = new Map([['shop', 'shop.example']]);
const url = 'https://shop.example/products/sony-a7-v';
const price = '$2,499.00';

const cases = [
  ['Available only with a paid membership.', null],
  ['Member account required.', null],
  ['For rewards members.', null],
  ['Members get this rate.', null],
  ['Requires a qualifying trade-in.', null],
  ['Available exclusively to members.', null],
  ['Pay over 36 months.', null],
  ['With financing.', null],
  ['Pay in full at checkout.', 249900],
  ['Free standard delivery for members.', 249900],
  ['Members receive free shipping.', 249900],
  ['Free standard delivery for rewards members.', 249900],
  ['Member account required for free shipping.', 249900],
  ['', 249900],
] as const;

test('search and shopping adapters withhold prices with purchase requirements', async t => {
  for (const [terms, cents] of cases) {
    await t.test(terms || 'Public item price', async () => {
      const title = camera.productName;
      const snippet = `Price: ${price}.${terms ? ' ' + terms : ''}`;
      const fetch = async () => Response.json({
        results: [{ title, url, snippet, content: snippet }],
        shopping: [{ title, link: url, source: 'Shop', price, snippet }],
        organic: [],
      });
      for (const provider of ['perplexity', 'serper'] as const) {
        const result = await createLiveComparison('example-only', { fetch, provider, retailers })(camera, { prompt: '' });
        assert.deepEqual(result.options.flatMap(option => option.priceCents === null ? [] : [option.priceCents]),
          cents === null ? [] : [cents], provider);
      }
      for (const [provider, offerSource] of [
        ['perplexity', createPerplexityOfferSource],
        ['serper', createShoppingOfferSource],
        ['tavily', createWebOfferSource],
      ] as const) {
        const results = await offerSource('example-only', { fetch }).find({ text: title, country: 'US', currency: 'USD' });
        assert.deepEqual(results.map(result => result.priceCents), [cents], provider);
      }
    });
  }
});
