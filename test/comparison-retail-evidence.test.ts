import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveComparison } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

const card: Card = {
  id: 'example-interface', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Example claim.',
  sourceUrl: 'https://example.com/source', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};
const newTitle = `${card.productName} - Brand New`;
const listingUrl = 'https://example.com/listings/2i2?configuration=standalone';

function compare(
  shopping: { title: string; link: string; source?: string }[],
  organic: { title: string; link: string; snippet: string }[],
  now?: () => number,
) {
  return createLiveComparison('test-only', {
    provider: 'serper',
    retailers: new Map([['example retailer', card.merchant]]), now,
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
  const soloUrl = listingUrl.replace('2i2', 'solo');
  for (const link of [soloUrl, 'https://www.google.com/shopping/product/123']) {
    await t.test(link, async () => {
      const result = await compare([{ title, link }], [{
        title: 'Brand New Focusrite Scarlett Solo USB-C Audio Interface Gen 4 | Example', link: soloUrl,
        snippet: 'In stock. Use a promo code for a discount. Store pickup is available. Free shipping.',
      }]);
      assert.deepEqual(result.evidence.filter(fact => fact.status === 'published').map(fact => [fact.field, fact.url]), [
        ['online_availability', soloUrl], ['pickup', soloUrl], ['delivery', soloUrl],
        ['condition', soloUrl], ['deals', soloUrl],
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

async function promotionDeal(snippet: string, now?: () => number) {
  const result = await compare([], [{ title: 'Current promotions', link: 'https://example.com/promotions', snippet }], now);
  return result.evidence.find(fact => fact.field === 'deals')?.status;
}

test('any offer term in a sentence can carry the affirmative wording', async t => {
  for (const snippet of ['Clearance items: apply a coupon at checkout.', 'Clearance discount available.']) {
    await t.test(snippet, async () => assert.equal(await promotionDeal(snippet), 'published'));
  }
});

test('percentage-off and save-with-code wording count as offers without a leading offer verb', async t => {
  for (const snippet of ['Take 10% off all interfaces.', 'Save $20 with promo code.']) {
    await t.test(snippet, async () => assert.equal(await promotionDeal(snippet), 'published'));
  }
});

test('a decimal amount between the offer verb and the offer noun keeps the wording affirmative, and its qualifiers still apply', async t => {
  for (const [snippet, expected] of [
    ['Save $20.00 with promo code.', 'published'],
    ['Get $12.50 off with coupon.', 'published'],
    ['You cannot save $20.00 with promo code.', 'needs_confirmation'],
    ['Expired: save $20.00 with promo code.', 'needs_confirmation'],
  ] as const) {
    await t.test(snippet, async () => assert.equal(await promotionDeal(snippet), expected));
  }
});

test('failed coupon attempts and shopper questions are not advertised offers', async t => {
  for (const snippet of ['Unable to apply coupon at checkout.', 'Failed to redeem coupon? Contact support.',
    "I couldn't use a coupon.", "I tried to use a coupon but it didn’t work.", 'Couldn’t apply a coupon.',
    'Save 12.5% off. This deal has expired.', 'Use a coupon. Offer expired.', 'Save $20.00 with promo code?',
    'Can I use a coupon on clearance items?']) {
    await t.test(snippet, async () => assert.equal(await promotionDeal(snippet), 'needs_confirmation'));
  }
});

test('an offer whose end date with a year has passed by more than a day publishes no deal', async t => {
  const now = () => Date.parse('2026-12-15T12:00:00Z');
  for (const [snippet, expected] of [
    ['Use a coupon, valid through 11/30/2025.', 'needs_confirmation'],
    ['Apply a coupon at checkout. Offer ends 01/31/2025.', 'needs_confirmation'],
    ['Use a coupon. Expires 2026-12-13.', 'needs_confirmation'],
    ['Take 10% off through December 1, 2026.', 'needs_confirmation'],
    ['Use a coupon, valid thru 12/14/2026.', 'published'],
    ['Use a coupon, valid until 12/15/2026.', 'published'],
    ['Use a coupon. Offer ends January 5, 2027.', 'published'],
    ['Use a coupon before it expires on 1/31.', 'published'],
    ['Use a coupon. Ends 02/30/2025.', 'published'],
  ] as const) {
    await t.test(snippet, async () => assert.equal(await promotionDeal(snippet, now), expected));
  }
});

test('decimal discounts stay with their sentence, including exclusions and questions', async () => {
  for (const [snippet, expected] of [
    ['Expired: 12.5% off all interfaces.', 'needs_confirmation'],
    ['We cannot offer 12.5% off all interfaces.', 'needs_confirmation'],
    ['Can I get 12.5% off?', 'needs_confirmation'],
    ['Take 12.5% off all interfaces.', 'published'],
    ['Expired: 12.5% off. Get an extra coupon today.', 'published'],
    ['Get 10% off. That offer expired. Take 15% off instead.', 'published'],
    ['Use a coupon for 12.5% off. Offer ends 2025-12-01.', 'needs_confirmation'],
  ] as const) {
    assert.equal(await promotionDeal(snippet, () => Date.UTC(2026, 11, 15)), expected, snippet);
  }
});
