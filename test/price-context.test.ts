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

// The case search reads one amount anywhere in a snippet, the browser only an amount that opens it. Both must
// still refuse an amount whose own label says it is not the item's price. Hosts are reserved example domains.
async function casePrices(title: string, snippets: string[], query: { text: string; partNumber?: string }) {
  const results = snippets.map((snippet, i) => ({ title, url: `https://shop${i}.example/products/item`, snippet, content: snippet }));
  const prices = [];
  for (const source of [createWebOfferSource, createPerplexityOfferSource]) {
    const leads = await source('example-only', { fetch: async () => Response.json({ results }) })
      .find({ ...query, country: 'US', currency: 'USD' });
    assert.equal(leads.length, snippets.length, 'each page stays a lead');
    prices.push(leads.map(lead => lead.priceCents));
  }
  assert.deepEqual(prices[0], prices[1], 'Tavily and Perplexity read a snippet alike');
  return prices[0];
}

const camera = 'Sony a7 V Mirrorless Camera';

test('an add-on, saving, instalment, rental rate, bid or foreign-dollar amount prices neither the case lead nor the browser card', async () => {
  const snippets = [
    'Sony a7 V Mirrorless Camera. In stock. 3-Year Protection Plan: $249.00', 'Sony a7 V Mirrorless Camera. $300.00 instant savings',
    'Sony a7 V Mirrorless Camera. Pay in 4: $624.75', 'Sony a7 V Mirrorless Camera. $89.00 / 7 days',
    'Sony a7 V Mirrorless Camera. Auction. Current bid $1,250.00', 'Buy It Now: C $3,399.00', 'AU $2,499.00',
    'Refurbished. Like brand new: $1,999.00', 'Certified refurbished, good as new: $1,999.00',
  ];
  const prices = [];
  for (let start = 0; start < snippets.length; start += 8) prices.push(...await casePrices(camera, snippets.slice(start, start + 8), { text: camera }));
  assert.deepEqual(prices.map((cents, i) => [snippets[i], cents]), snippets.map(snippet => [snippet, null]));
  for (const snippet of snippets) assert.equal(snippetPrice(camera, '/products/item', snippet), undefined, snippet);
});

test('an accessory or a bid in an espresso machine snippet prices neither the case lead nor the browser card', async () => {
  const title = 'Dual-boiler espresso machine ESP-900XL';
  const snippets = ['Descaler kit $19.99. Compatible with ESP-900XL.', 'Current bid: $349.00'];
  assert.deepEqual(await casePrices(title, snippets, { text: title, partNumber: 'ESP-900XL' }), [null, null]);
  for (const snippet of snippets) assert.equal(snippetPrice(title, '/products/item', snippet), undefined, snippet);
});

test('a requested camera kit keeps its own kit price, while an accessory kit still does not price a body', async () => {
  const kit = 'Sony a7 V ILCE-7M5K 28-70mm lens kit';
  assert.deepEqual(await casePrices('Sony a7 V ILCE-7M5K Mirrorless Camera with 28-70mm Lens Kit', ['Sony a7 V 28-70mm lens kit $2,799.00'],
    { text: kit, partNumber: 'ILCE-7M5K' }), [279900]);
  assert.deepEqual(await casePrices(camera, ['Sony a7 V Mirrorless Camera. Cleaning kit $19.99'], { text: camera }), [null]);
});

test('a plain camera price still prices the case lead, and the browser card when the price opens the snippet', async () => {
  const snippets = ['Sony a7 V Mirrorless Camera. In stock. $2,499.00', 'Price: $2,499.00. Free shipping', 'New: $2,499.00. Ships in 2 days',
    'US $2,499.00', '$2,499.00 with 30-day returns', 'Brand new $2,499.00. Refurbished units also listed.', 'Price: $2,499.00. Pay in 4 with PayPal at checkout',
    '$2,499.00 / 30 days free returns', 'Price: $2,499.00. Not an auction'];
  const prices = [];
  for (let start = 0; start < snippets.length; start += 8) prices.push(...await casePrices(camera, snippets.slice(start, start + 8), { text: camera }));
  assert.deepEqual(prices.map((cents, i) => [snippets[i], cents]), snippets.map(snippet => [snippet, 249900]));
  assert.equal(snippetPrice(camera, '/products/item', 'Price: $2,499.00. Free shipping'), '$2,499.00');
});

test('currency prefixes never turn a protection plan, instalment or bid into an item price', async () => {
  const snippets = ['Protection Plan: US $249.00', 'Pay in 4: US $624.75', 'Pay in 4: US$624.75',
    'Bid: $1,250.00', 'Bid: US $1,250.00', 'Price: US $2,499.00'];
  assert.deepEqual(await casePrices(camera, snippets, { text: camera }), [null, null, null, null, null, 249900]);
  for (const snippet of snippets.slice(0, -1)) assert.equal(snippetPrice(camera, '/item', snippet), undefined);
});

test('a matching kit can price its own lens kit but cannot borrow a different add-on price', async () => {
  const title = 'Sony a7 V ILCE-7M5K 28-70mm Lens Kit';
  const snippets = ['Sony a7 V 28-70mm lens kit $2,799.00', 'Sony a7 V 28–70 mm kit: US $2,799.00',
    'Descaler kit $19.99', 'Travel kit $79.99', 'Accessory cleaning kit $29.99', 'Sony a7 V 28-70mm lens kit. Cable kit $29.99', 'Protection Plan: $249.00'];
  assert.deepEqual(await casePrices(title, snippets, { text: title, partNumber: 'ILCE-7M5K' }),
    [279900, 279900, null, null, null, null, null]);
});

test('separators and currency codes leave bid, membership, payment and add-on labels in force', async () => {
  const snippets = ['Pay in 4 – US $624.75', 'Bid - $1,250.00', 'Members: US $2,499.00',
    'Protection Plan for US $249.00', 'Pay in 4 | $624.75', 'Price – US $2,499.00'];
  assert.deepEqual(await casePrices(camera, snippets, { text: camera }), [null, null, null, null, null, 249900]);
});

test('offering the same lens range as an optional extra does not price the whole camera kit', async () => {
  const title = 'Sony a7 V ILCE-7M5K 28-70mm Lens Kit';
  const snippets = ['Optional 28-70mm lens kit $199.00', 'Add a 28-70mm lens kit $199.00', 'Add-on: 28-70mm lens kit $199.00'];
  assert.deepEqual(await casePrices(title, snippets, { text: title, partNumber: 'ILCE-7M5K' }), [null, null, null]);
});
