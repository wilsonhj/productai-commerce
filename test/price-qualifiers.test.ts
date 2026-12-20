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
  ['Available only to members.', null],
  ['Only available to members.', null],
  ['Available only to store rewards members.', null],
  ['Requires store membership.', null],
  ['Purchase requires a loyalty club membership.', null],
  ['Only with an active club membership.', null],
  ['Free shipping available only to members.', 249900],
  ['Free shipping requires store membership.', 249900],
  ['No store membership required.', 249900],
  ['Does not require a store membership.', 249900],
  ['For rewards members.', null],
  ['Members get this rate.', null],
  ['Requires a qualifying trade-in.', null],
  ['With an eligible trade of your old device.', null],
  ['Trade of an older camera is optional.', 249900],
  ['Available exclusively to members.', null],
  ['Pay over 36 months.', null],
  ['With financing.', null],
  ['For platinum members.', null],
  ['Exclusive to loyalty members.', null],
  ['Only available to Preferred Plus members.', null],
  ['Trade-in is mandatory.', null],
  ['Trade-in is mandatory Platinum members get free shipping.', null],
  ['Purchase requires financing.', null],
  ['You need a membership to unlock this price.', null],
  ['A trade in is required.', null],
  ['Charges every month', null],
  ['Pay in 12 interest-free installments', null],
  ['With eligible trade.', null],
  ['After a qualifying trade.', null],
  ['Price is for the down payment.', null],
  ['This is the down payment only. Total due later.', null],
  ['This price is a deposit only.', null],
  // A zero down payment can still refer to a financing offer.
  ['No down payment required.', null],
  ['Pay in full at checkout.', 249900],
  ['Free standard delivery for members.', 249900],
  ['Members receive free shipping.', 249900],
  ['Free standard delivery for rewards members.', 249900],
  ['Member account required for free shipping.', 249900],
  ['Free delivery for platinum members.', 249900],
  ['Platinum members get free shipping.', 249900],
  ['No membership required.', 249900],
  ['No trade-in required.', 249900],
  ['No contract but trade-in required.', null],
  ['No subscription, but membership required.', null],
  ['No trade-in required but membership is mandatory.', null],
  ['Priority support restricted to members.', 249900],
  ['Free returns limited to members.', 249900],
  ['Priority support restricted to members. Trade-in required.', null],
  ['Only the purchase is restricted to members.', null],
  ['Software updates as new features become available.', 249900],
  ['As new condition.', null],
  ['Condition: as new.', null],
  ['This model has been used by professional photographers worldwide.', 249900],
  ['This unit has been used by the prior owner.', null],
  ['Used by single owner.', null],
  ['Used by a single owner.', null],
  ['Can be used by single owner.', 249900],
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

test('a prior owner in a snippet overrides a new title for new-only searches', async () => {
  const title = camera.productName + ' (New)';
  const snippet = 'Price: $1,499.00. Used by single owner.';
  const fetch = async () => Response.json({
    results: [{ title, url, snippet }],
    shopping: [{ title, link: url, source: 'Shop', price: '$1,499.00', snippet }],
    organic: [],
  });
  for (const provider of ['perplexity', 'serper'] as const) {
    const result = await createLiveComparison('example-only', { fetch, provider, retailers })(camera, { prompt: 'New only' });
    assert.ok(result.options.every(option => option.priceCents === null), provider);
  }
});
