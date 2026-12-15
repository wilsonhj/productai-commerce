import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveComparison } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

const card: Card = {
  id: 'test', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Fixture claim.',
  sourceUrl: 'https://example.org/manufacturer', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};
const newTitle = `${card.productName} - Brand New`;
const listingUrl = 'https://example.com/listings/2i2?configuration=standalone';

function compare(
  shopping: { title: string; link: string; source?: string }[],
  organic: { title: string; link: string; snippet: string }[],
) {
  return createLiveComparison('test-only', {
    retailers: new Map([['example retailer', card.merchant]]),
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? {
      shopping: shopping.map(row => ({ price: '$149.99', source: card.merchant, ...row })),
    } : { organic }),
  })(card, { prompt: 'Brand new only. Compare discounts, pickup and returns.' });
}

test('item pages for a different condition or configuration cannot supply evidence for a new-only listing', async t => {
  const cases = [
    { title: `Used ${card.productName}`, link: card.retailerUrl },
    { title: `Used ${card.productName}`, link: listingUrl },
    { title: `${card.productName} Studio Bundle`, link: listingUrl },
    { title: newTitle, link: 'https://example.com/listings/2i2?configuration=bundle' },
    { title: `Used ${card.productName} - Clearance`, link: 'https://example.com/listings/used-2i2' },
    { title: `Clearance - Used ${card.productName}`, link: 'https://example.com/listings/used-2i2' },
  ];
  for (const row of cases) {
    await t.test(`${row.title} at ${row.link}`, async () => {
      const result = await compare([{ title: newTitle, link: listingUrl, source: 'Example Retailer' }], [{ ...row,
        snippet: 'In stock. Use a promo code for a discount. Store pickup is available. Free shipping.',
      }]);
      assert.deepEqual(result.options.map(option => [option.condition, option.url]), [['new', listingUrl]]);
      assert.deepEqual(result.evidence.filter(fact => fact.status === 'published'), []);
    });
  }
});

test('the catalog product page cannot supply item evidence without a qualifying option', async () => {
  const result = await compare([], [
    { title: card.productName, link: card.retailerUrl, snippet: 'In stock. Free shipping.' },
    { title: 'Return policy', link: 'https://example.com/returns', snippet: 'Returns accepted within 30 days.' },
  ]);
  assert.equal(result.options.length, 0);
  assert.deepEqual(result.evidence.filter(fact => fact.status === 'published').map(fact => [fact.field, fact.url]), [
    ['returns', 'https://example.com/returns'],
  ]);
});

test('a retailer item page can supply evidence for its own matching configuration and condition', async t => {
  const title = 'Focusrite Scarlett Solo (4th Generation) - Brand New';
  for (const link of [listingUrl, 'https://www.google.com/shopping/product/123']) {
    await t.test(link, async () => {
      const result = await compare([{ title, link }], [{
        title: 'Brand New Focusrite Scarlett Solo USB-C Audio Interface Gen 4 | Example', link: listingUrl,
        snippet: 'In stock. Use a promo code for a discount. Store pickup is available. Free shipping.',
      }]);
      assert.deepEqual(result.evidence.filter(fact => fact.status === 'published').map(fact => [fact.field, fact.url]), [
        ['online_availability', listingUrl], ['pickup', listingUrl], ['delivery', listingUrl],
        ['condition', listingUrl], ['deals', listingUrl],
      ]);
    });
  }
});

test('discount exclusions publish no deal on an item or promotions page', async t => {
  const cases = [
    { title: newTitle, link: listingUrl, snippet: 'This item is not eligible for any discount.' },
    { title: 'Current promotions', link: 'https://example.com/promotions', snippet: 'A coupon cannot be used for this item.' },
    { title: 'Current promotions', link: 'https://example.com/promotions', snippet: 'This item is excluded from the special offer.' },
    { title: newTitle, link: listingUrl, snippet: 'No discount is available. Store pickup is available.' },
    { title: 'Discounts', link: 'https://example.com/promotions', snippet: 'Expired discounts.' },
    { title: 'Discounts', link: 'https://example.com/promotions', snippet: 'How do coupon discounts work?' },
    { title: 'Discounts', link: 'https://example.com/promotions', snippet: 'Use of expired promo codes is prohibited.' },
  ];
  for (const row of cases) {
    await t.test(row.snippet, async () => {
      const result = await compare([{ title: newTitle, link: listingUrl }], [row]);
      const deal = result.evidence.find(fact => fact.field === 'deals');
      assert.deepEqual([deal?.status, deal?.url], ['needs_confirmation', null]);
    });
  }
});

test('an advertised discount can coexist with an exclusion for other offers', async () => {
  const url = 'https://example.com/promotions';
  const result = await compare([], [{ title: 'Current promotions', link: url,
    snippet: 'Some items cannot be combined with a coupon. Use a promo code to save on eligible items.' }]);
  const deal = result.evidence.find(fact => fact.field === 'deals');
  assert.deepEqual([deal?.status, deal?.url], ['published', url]);
});
