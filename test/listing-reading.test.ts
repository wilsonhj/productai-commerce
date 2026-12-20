import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveComparison } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';
import { redactPostal } from '../src/engine/postal.ts';
import { createShoppingOfferSource } from '../src/engine/offers.ts';
import { snippetPrice } from '../src/perplexity.ts';
import { hasQualifiedPurchaseTerms } from '../src/price-context.ts';

const price = (snippet: string) => snippetPrice('Example', '/item', snippet);

test('ordinary words that share a currency code never withhold a price', () => {
  for (const snippet of ['Price: $149.99. Comes with a cup holder.', 'Price: $149.99. Includes pen.', 'Price: $149.99. Gel pads.',
    'Price: $149.99. TOP seller.', 'Price: $149.99. AMD Ryzen 7 laptop.', 'Price: $149.99. CAD 3D models included.']) {
    assert.equal(price(snippet), '$149.99', snippet);
  }
  for (const snippet of ['Price: $149.99. HKD 1,168', 'Price: $149.99 or EUR139', 'Price: $149.99 · 139 EUR', 'Price: $149.99. USD 120 with trade.']) {
    assert.equal(price(snippet), undefined, snippet);
  }
});

test('retail copy that only mentions members, deposits or an optional trade-in keeps its price', () => {
  for (const text of ['Prevents mineral deposits.', 'Great for band members.', 'Free 2-day shipping for members.',
    "Doesn't require a membership", 'No Prime membership required', 'Requires no membership.', 'Optional trade-in credit.',
    'No members-only pricing.', 'Not exclusive to members.', 'No member discount needed.']) {
    assert.equal(hasQualifiedPurchaseTerms(text), false, text);
  }
  for (const text of ['Member deal.', 'Member special.', 'Price for members.', '$149.99 for Gold members', 'Exclusive to members.',
    'Members only.', 'Membership required.', '$50 deposit required.', 'Down payment due today.', 'With trade-in.', 'Requires a membership.']) {
    assert.equal(hasQualifiedPurchaseTerms(text), true, text);
  }
  assert.equal(price('Price: $149.99. Member deal.'), undefined);
  assert.equal(price('Price: $149.99. Member special.'), undefined);
});

test('a number that opens the next field extends a price only when it reads as the rest of an amount', () => {
  for (const snippet of ['Price: $199.99. 4th Generation USB-C', 'Price: $2,499.00. 24.2MP full-frame sensor',
    'Price: $2,999.00. 73-key hammer action', '$199.99 | 2-in, 2-out', 'Price: $1,999.00. 35mm full-frame', 'Price: $199. 2 inputs']) {
    assert.match(price(snippet) ?? '', /^\$[\d,]+(?:\.\d\d)?$/, snippet);
  }
  for (const snippet of ['Price: $2. 599.99', 'Price: $2. 499', 'Price: $2. 49.90 warranty', 'Price: $149.99\n599.99',
    'Price: $1,927. 80 left', 'Price: $2 · 1,299.00']) {
    assert.equal(price(snippet), undefined, snippet);
  }
});

test('a postal code is withheld without touching amounts, and a link elsewhere in a note relaxes nothing', () => {
  for (const [code, text] of [
    ['92780', 'Paid $1,927.80 today.'], ['92780', 'Paid USD 927.80 today.'], ['92780', 'Paid 1,927.80 dollars.'],
    ['92780', 'Paid $1,927.80, see https://shop.example/order.'], ['20261', 'On 2026-12-12 at https://shop.example/a.'],
  ]) assert.equal(redactPostal(text, code), text, text);
  assert.equal(redactPostal('Ship to 92780 via https://shop.example/a.', '92780'), 'Ship to [postal code] via https://shop.example/a.');
  assert.equal(redactPostal('Ship to 9 2 7 8 0 or 92780-1234.', '92780-1234'), 'Ship to 9 2 7 8 0 or [postal code].');
  assert.equal(redactPostal('See https://shop.example/92.780/item', '92780'), 'See https://shop.example/[postal code]/item');
  for (const text of ['Code 1234⑸ here', 'Code 1234⒌ here']) assert.equal(redactPostal(text, '12345'), 'Code [postal code] here', text);
});

// Shopping listings: the title names the condition; a snippet may confirm it, contradict it, or describe the page.
function shopping(rows: Array<{ title: string; snippet: string }>) {
  const listings = rows.map((row, i) => ({ ...row, source: `Shop ${i}`, price: '$899.00', link: `https://shop${i}.example.com/p/${i}` }));
  return createShoppingOfferSource('example-only', { fetch: async () => Response.json({ shopping: listings }) })
    .find({ text: 'Sony a7 V', country: 'US', currency: 'USD' });
}

test('a shopping snippet that confirms new keeps the price, and one stating another condition withholds it', async () => {
  const leads = await shopping([
    { title: 'Sony a7 V', snippet: 'Price: $899.00. Brand new in box.' },
    { title: 'Sony a7 V Body', snippet: 'Demo: how to pull focus.' },
    { title: 'Sony a7 V Mirrorless', snippet: 'Lightly used for 6 months' },
    { title: 'Sony a7 V Camera', snippet: 'Refurb unit, Grade B' },
    { title: 'Sony a7 V Refurbished', snippet: 'Refurb unit, Grade B' },
  ]);
  assert.deepEqual(leads.map(lead => [lead.condition, lead.priceCents]),
    [['unspecified', 89900], ['unspecified', 89900], ['unspecified', null], ['unspecified', null], ['refurbished', 89900]]);
});

const card: Card = {
  id: 'test', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Fixture claim.',
  sourceUrl: 'https://us.example.org/products/scarlett-2i2',
  retailerUrl: 'https://www.example.com/Focusrite/Scarlett-2i2-Gen-4-123.gc', merchant: 'example.com',
};
const now = () => Date.parse('2026-01-01T00:00:00.000Z');

test('a comparison keeps a listing whose snippet confirms new beneath a title that states no condition', async () => {
  const serper = await createLiveComparison('test-only', {
    provider: 'serper', now,
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping: [
      { title: card.productName, price: '$149.99', source: 'example.com', link: 'https://example.com/item', snippet: 'Brand new in box.' },
    ] } : { organic: [] }),
  })(card, { prompt: '' });
  assert.deepEqual(serper.options.map(row => [row.condition, row.priceCents]), [['unspecified', 14999]]);

  const perplexity = await createLiveComparison('test-only', {
    now, retailers: new Map([['second', 'example.org']]),
    fetch: async () => Response.json({ results: [
      { url: card.retailerUrl, title: card.productName, snippet: 'Price: $149.99. Brand new in box.' },
    ] }),
  })(card, { prompt: '' });
  assert.deepEqual(perplexity.options.map(row => [row.url, row.priceCents]), [[card.retailerUrl, 14999]]);
});

test('a lowercase word that shares a currency code never shields a postal code', () => {
  assert.equal(redactPostal('Prices for all 92780 shoppers, top 92780 deals.', '92780'), 'Prices for all [postal code] shoppers, top [postal code] deals.');
});
