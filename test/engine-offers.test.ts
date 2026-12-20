import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShoppingOfferSource, OfferError } from '../src/engine/offers.ts';

// Rows follow the shopping-search shape the research route already reads. All values are invented.
const row = (extra: Record<string, unknown> = {}) => ({ title: 'Dual-boiler espresso machine ESP-900XL', source: 'Kitchen A', price: '$1,499.00', link: 'https://www.kitchen-a.example/p/esp-900xl?utm=1', ...extra });
function stub(rows: unknown[] | Response) {
  const sent: { url: string; headers: Headers; body: any; redirect: unknown }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)), redirect: init.redirect });
    return rows instanceof Response ? rows : Response.json({ shopping: rows });
  };
  return { fetch, sent };
}
const query = { text: 'Dual-boiler espresso machine ESP-900XL', partNumber: 'ESP-900XL', country: 'US', currency: 'USD' };
const failsAs = (code: string, retry?: number) => (error: unknown) => error instanceof OfferError && error.code === code && error.retryAfterSeconds === retry;

test('one search is sent with the query and the country only, and each listing becomes a lead', async () => {
  const { fetch, sent } = stub([row()]);
  const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://google.serper.dev/shopping');
  assert.equal(sent[0].headers.get('x-api-key'), 'example-only');
  assert.equal(sent[0].redirect, 'error');
  assert.deepEqual(sent[0].body, { q: 'Dual-boiler espresso machine ESP-900XL', gl: 'us', hl: 'en', num: 20 });
  assert.deepEqual(leads, [{
    seller: 'Kitchen A', domain: 'kitchen-a.example', title: 'Dual-boiler espresso machine ESP-900XL', url: 'https://www.kitchen-a.example/p/esp-900xl?utm=1',
    priceCents: 149900, condition: 'unspecified', namesPartNumber: true,
  }]);
});

test('a listing that links to the search provider has no seller domain, and its seller name is kept', async () => {
  const { fetch } = stub([row({ link: 'https://www.google.com/shopping/product/123' })]);
  const [lead] = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual([lead.seller, lead.domain, lead.url], ['Kitchen A', null, 'https://www.google.com/shopping/product/123']);
});

test('a price is kept only when it is a plain amount in the case currency', async () => {
  const prices = ['$1,499.00', '$1499', '£1,499.00', '$62.46/mo', 'From $1,499.00', '1499', '$0.00', undefined];
  const { fetch } = stub(prices.map((price, i) => row({ price, source: `Seller ${i}`, link: `https://shop${i}.example/p` })));
  const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [149900, 149900, null, null, null, null, null, null]);
  const pounds = await createShoppingOfferSource('example-only', { fetch: stub([row({ price: '£1,499.00' }), row({ price: '$1,499.00', source: 'B', link: 'https://b.example/p' })]).fetch })
    .find({ ...query, country: 'GB', currency: 'GBP' });
  assert.deepEqual(pounds.map(l => l.priceCents), [149900, null]);
});

test('condition words in the title are read, and nothing is called new without saying so', async () => {
  const titles = ['Espresso machine ESP-900XL - Open Box', 'ESP-900XL (Renewed)', 'Pre-owned ESP-900XL espresso machine', 'ESP-900XL brand new', 'ESP-900XL espresso machine'];
  const { fetch } = stub(titles.map((title, i) => row({ title, source: `Seller ${i}`, link: `https://shop${i}.example/p` })));
  const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.condition), ['open_box', 'refurbished', 'used', 'new', 'unspecified']);
});

test('with a part number, a shopping listing that does not name it is dropped; without one, listings are kept as unidentified', async () => {
  const { fetch } = stub([row(), row({ title: 'Dual-boiler espresso machine', source: 'B', link: 'https://b.example/p' }), row({ title: 'Machine esp900xl', source: 'C', link: 'https://c.example/p' })]);
  const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => [l.seller, l.namesPartNumber]), [['Kitchen A', true], ['C', true]]);
  const none = await createShoppingOfferSource('example-only', { fetch: stub([row()]).fetch }).find({ ...query, partNumber: undefined });
  assert.equal(none[0].namesPartNumber, false);
});

test('unusable rows are dropped, at most two leads are kept per seller and eight in all', async () => {
  const bad = [null, 'text', row({ title: '' }), row({ source: 7 }), row({ link: 'http://insecure.example/p' }), row({ link: 'https://user:pw@shop.example/p' }), row({ link: 'https://localhost/p' }), row({ link: 'not a link' })];
  const many = Array.from({ length: 12 }, (_, i) => row({ source: `Seller ${i % 6}`, link: `https://shop${i % 6}.example/p${i}`, title: `ESP-900XL listing ${i}` }));
  const leads = await createShoppingOfferSource('example-only', { fetch: stub([...bad, row(), row({ link: 'https://www.kitchen-a.example/2' }), row({ link: 'https://www.kitchen-a.example/3' }), ...many]).fetch }).find(query);
  assert.equal(leads.length, 8);
  assert.equal(leads.filter(l => l.seller === 'Kitchen A').length, 2);
  assert.ok(leads.every(l => l.url.startsWith('https://')));
});

test('markup and control characters are removed from titles and seller names', async () => {
  const { fetch } = stub([row({ title: '<b>ESP-900XL</b>‮ espresso\u0000 machine', source: ' Kitchen <i>A</i> ' })]);
  const [lead] = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual([lead.title, lead.seller], ['ESP-900XL espresso machine', 'Kitchen A']);
});

test('a refused key, a rate limit and a broken answer are reported as such, and a missing key sends nothing', async () => {
  for (const [response, code, retry] of [
    [new Response(null, { status: 401 }), 'access'], [new Response(null, { status: 403 }), 'access'],
    [new Response(null, { status: 429, headers: { 'retry-after': '30' } }), 'rate_limited', 30], [new Response(null, { status: 500 }), 'unavailable'],
    [Response.json({ error: 'bad' }), 'unavailable'], [Response.json({ shopping: 'none' }), 'unavailable'], [new Response('not json'), 'unavailable'],
  ] as const) {
    await assert.rejects(createShoppingOfferSource('example-only', { fetch: stub(response).fetch }).find(query), failsAs(code, retry), code);
  }
  const { fetch, sent } = stub([row()]);
  await assert.rejects(createShoppingOfferSource(' ', { fetch }).find(query), failsAs('access'));
  assert.equal(sent.length, 0);
});

test('a search with no usable listing is an empty list, not an error', async () => {
  assert.deepEqual(await createShoppingOfferSource('example-only', { fetch: stub([]).fetch }).find(query), []);
});

// The web-search source: for an operator with a Tavily key and no shopping-search key. Values are invented.
import { createPerplexityOfferSource, createWebOfferSource, offerSourceFor } from '../src/engine/offers.ts';

const page = (extra: Record<string, unknown> = {}) => ({ url: 'https://www.kitchen-a.example/p/esp-900xl?ref=1', title: 'Dual-boiler espresso machine ESP-900XL', content: 'In stock online. $1,499.00. Free shipping.', score: 0.9, ...extra });
function webStub(results: unknown[] | Response) {
  const sent: { url: string; headers: Headers; body: any; redirect: unknown }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)), redirect: init.redirect });
    return results instanceof Response ? results : Response.json({ results });
  };
  return { fetch, sent };
}

test('the web source sends one search and turns each page that names the part number into a lead on its own domain', async () => {
  const { fetch, sent } = webStub([page(), page({ url: 'https://reviews.example/best-espresso', title: 'Best espresso machines', content: 'Our picks from $499.' })]);
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.tavily.com/search');
  assert.equal(sent[0].headers.get('authorization'), 'Bearer example-only');
  assert.equal(sent[0].redirect, 'error');
  assert.deepEqual(sent[0].body, { query: 'Dual-boiler espresso machine ESP-900XL buy online price united states USD', max_results: 10, search_depth: 'basic', country: 'united states' });
  assert.deepEqual(leads, [{ seller: 'kitchen-a.example', domain: 'kitchen-a.example', title: 'Dual-boiler espresso machine ESP-900XL', url: 'https://www.kitchen-a.example/p/esp-900xl?ref=1',
    priceCents: 149900, condition: 'unspecified', namesPartNumber: true }]);
});

test('the web source keeps a price only when the page text shows exactly one', async () => {
  const texts = ['$1,499.00', 'Was $1,699.00, now $1,499.00. Save $200.00.', 'Pay $62.46/mo for 24 months', 'No price here', '£1,499.00', '$1,499.00 and again $1,499.00'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [149900, null, null, null, null, 149900]);
});

test('the web source keeps one lead per domain and distinguishes snippet mentions from title matches', async () => {
  const { fetch } = webStub([
    page({ url: 'https://deals.example/2026/05/14/esp-900xl-all-time-low', title: 'ESP-900XL hits all-time low' }),
    page({ url: 'https://shop.example/blog/esp-900xl-review', title: 'ESP-900XL review' }),
    page({ url: 'https://www.kitchen-a.example/p/esp-900xl' }), page({ url: 'https://kitchen-a.example/p/esp-900xl-bundle' }),
    page({ url: 'https://b.example/p/1', title: 'Dual-boiler espresso machine', content: 'Model ESP-900XL. $1,549.00' }),
    page({ url: 'http://insecure.example/p' }), page({ url: 'https://c.example/p', title: 7 }), 'text', null,
  ]);
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => [l.domain, l.namesPartNumber]), [['kitchen-a.example', true], ['b.example', false]]);
});

test('without a part number the web source returns pages as unidentified leads', async () => {
  const { fetch } = webStub([page()]);
  const [lead] = await createWebOfferSource('example-only', { fetch }).find({ ...query, partNumber: undefined });
  assert.equal(lead.namesPartNumber, false);
});

test('a rate limit asking for more than an hour is capped at an hour, and an unreadable wait gives none, in both kinds of source', async () => {
  for (const [header, retry] of [['99999', 3600], ['soon', undefined]] as const) {
    const limited = () => new Response(null, { status: 429, headers: { 'retry-after': header } });
    await assert.rejects(createShoppingOfferSource('example-only', { fetch: stub(limited()).fetch }).find(query), failsAs('rate_limited', retry), header);
    await assert.rejects(createWebOfferSource('example-only', { fetch: webStub(limited()).fetch }).find(query), failsAs('rate_limited', retry), header);
  }
});

test('a listing price with one decimal digit is read as tens of cents', async () => {
  const leads = await createShoppingOfferSource('example-only', { fetch: stub([row({ price: '$1,499.5' })]).fetch }).find(query);
  assert.equal(leads[0].priceCents, 149950);
});

test('the web source reports a refused key, a rate limit, a used-up plan and a broken answer as such', async () => {
  for (const [response, code, retry] of [
    [new Response(null, { status: 401 }), 'access'], [new Response(null, { status: 429, headers: { 'retry-after': '20' } }), 'rate_limited', 20],
    [new Response(null, { status: 432 }), 'limit_reached'], [new Response(null, { status: 433 }), 'limit_reached'], [new Response(null, { status: 500 }), 'unavailable'],
    [Response.json({ results: 'none' }), 'unavailable'], [new Response('not json'), 'unavailable'],
  ] as const) {
    await assert.rejects(createWebOfferSource('example-only', { fetch: webStub(response).fetch }).find(query), failsAs(code, retry), code);
  }
  await assert.rejects(createWebOfferSource(undefined).find(query), failsAs('access'));
});

test('a dollar price is kept only when the case currency is the dollar of the country searched', async () => {
  const listing = [row({ price: '$1,499.00' })];
  const shopping = (country: string, currency: string) => createShoppingOfferSource('example-only', { fetch: stub(listing).fetch }).find({ ...query, country, currency });
  // A Canadian listing's "$" is Canadian dollars: it is never relabelled as the case's US dollars.
  assert.deepEqual((await shopping('CA', 'USD')).map(l => l.priceCents), [null]);
  assert.deepEqual((await shopping('CA', 'CAD')).map(l => l.priceCents), [149900]);
  assert.deepEqual((await shopping('US', 'CAD')).map(l => l.priceCents), [null]);
  // A country this code has no currency for establishes nothing.
  assert.deepEqual((await shopping('BR', 'USD')).map(l => l.priceCents), [null]);
  assert.deepEqual((await createShoppingOfferSource('example-only', { fetch: stub([row({ price: '€1.499,00' }), row({ price: '€1,499.00', source: 'B', link: 'https://b.example/p' })]).fetch })
    .find({ ...query, country: 'DE', currency: 'EUR' })).map(l => l.priceCents), [null, 149900]);
});

test('an amount written with space or dot thousands, or a comma decimal, is not read as a smaller price', async () => {
  const texts = ['€1 499,00', '€1\u00a0499,00', '€1\u202f499', '€1.499,00', '€499,00', '€1,499.00', '€999 2-day delivery'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example.de/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find({ ...query, country: 'DE', currency: 'EUR' });
  assert.deepEqual(leads.map(l => l.priceCents), [149900, 149900, 149900, 149900, 49900, 149900, 99900]);
});

test('a qualifier before a currency-prefixed amount still keeps the amount from being the price', async () => {
  const texts = ['From US$1,499.00', 'Save US$1,499.00', 'Starting at USD $1,499.00', 'Price US$1,499.00'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [null, null, null, 149900]);
});

test('a qualifier after a currency-coded amount still keeps the amount from being the price', async () => {
  const texts = ['Price $1,499.00 USD per month', '$1,499.00 USD off today', '$62.46 USD for 24 months', 'Price $1,499.00 USD in stock'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [null, null, null, 149900]);
});

test('an amount whose explicit currency disagrees with the case currency gives no price', async () => {
  const canada = { ...query, country: 'CA', currency: 'CAD' };
  const texts = ['Price US$1,499.00', 'C$1,499.00 in stock', 'CA$1,499.00', '$1,499.00 USD', '$1,499.00 CAD', 'USD $1,499.00', 'NT$1,499.00'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example.ca/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(canada);
  assert.deepEqual(leads.map(l => l.priceCents), [null, 149900, 149900, null, 149900, null, null]);
  // In the United States the same explicit prefix agrees, and is kept.
  const us = await createWebOfferSource('example-only', { fetch: webStub([page({ content: 'Price US$1,499.00' })]).fetch }).find(query);
  assert.equal(us[0].priceCents, 149900);
});

test('the web source keeps no price from a page on another country\'s domain', async () => {
  const pages = [page({ url: 'https://www.shop.example.ca/p/esp-900xl' }), page({ url: 'https://shop-b.example/p/esp-900xl' }), page({ url: 'https://shop.co.uk/p/esp-900xl' }), page({ url: 'https://tools.io/p/esp-900xl' })];
  const us = await createWebOfferSource('example-only', { fetch: webStub(pages).fetch }).find(query);
  assert.deepEqual(us.map(l => [l.domain, l.priceCents]), [['shop.example.ca', null], ['shop-b.example', 149900], ['shop.co.uk', null], ['tools.io', 149900]]);
  const ca = await createWebOfferSource('example-only', { fetch: webStub(pages).fetch }).find({ ...query, country: 'CA', currency: 'CAD' });
  assert.deepEqual(ca.map(l => l.priceCents), [149900, null, null, null]);
});

test('the web source keeps no price from a starting, saving, instalment or threshold amount', async () => {
  const texts = ['From $1,499.00', 'Save $200 on ESP-900XL', 'Only $62.46 monthly', 'Starting at $1,499.00', 'As low as $1,499.00', '$200 off today', 'Up to $300 trade-in credit',
    'Free shipping on orders over $35', 'Was $1,699.00', '$1,499.00 or $62.46 a month', 'Free shipping over $35. $1,499.00', 'Price: $1,499.00', 'ESP-900XL $1,499.00 in stock'];
  // One search returns at most eight leads, so the cases go in two searches.
  const prices: (number | null)[] = [];
  for (const batch of [texts.slice(0, 7), texts.slice(7)]) {
    const { fetch } = webStub(batch.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
    prices.push(...(await createWebOfferSource('example-only', { fetch }).find(query)).map(l => l.priceCents));
  }
  assert.deepEqual(prices, [null, null, null, null, null, null, null, null, null, null, null, 149900, 149900]);
});

test('the web source keeps no price from an instalment written as payments of an amount, or an amount over a term', async () => {
  const texts = ['Pay in 4 interest-free payments of $374.75', 'or 4 installments of $374.75 with Klarna', '4 instalments of $374.75', '$62.46 for 24 months',
    '$62.46 x 24', '$1,499.00 for the ESP-900XL', 'Price of $1,499.00'];
  const { fetch } = webStub(texts.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [null, null, null, null, null, 149900, 149900]);
});

test('the web source keeps no price from a term payment, a reference price, a trade-in, a member or rental rate, or a used or refurbished price', async () => {
  const qualified = ['24 months at $62.46', '$62.46 mo.', '$62.46/month', 'RRP $1,699.00', 'Compare at $1,699.00', 'Typical price $1,699.00', 'Original price: $1,699.00',
    'Retail $1,699.00', '$1,299.00 with eligible trade-in', '$1,299.00 when you trade in', 'Prices start at $1,499.00', 'Member price $1,399.00', '$1,399.00 for members',
    'Student price $1,399.00', 'Education pricing $1,399.00', '$1,399.00 with education discount', 'Rental $49.00', '$49.00 rental', 'Lease for $49.00',
    'Earn $50 reward', 'Refurbished: $1,199.00', '$1,199.00 refurbished', 'Pre-owned $999.00', 'Renewed $1,099.00', '$1,099.00 (Renewed)', 'Open box $1,299.00', '$899.00 used', '$1,099.00 Excellent condition', 'Bundle price $1,899.00'];
  const plain = ['Price: $1,499.00', '$1,499.00 each', 'Only $1,499.00', 'Pay $1,499.00 today', 'New $1,499.00', 'Limited time $1,499.00, ends soon'];
  const texts = [...qualified, ...plain];
  const prices: (number | null)[] = [];
  for (let start = 0; start < texts.length; start += 8) {
    const batch = texts.slice(start, start + 8);
    const { fetch } = webStub(batch.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
    prices.push(...(await createWebOfferSource('example-only', { fetch }).find(query)).map(l => l.priceCents));
  }
  assert.deepEqual(prices.map((cents, i) => [texts[i], cents]),
    texts.map((text, i) => [text, i < qualified.length ? null : 149900]));
});

test('the web source keeps no price from a graded or abbreviated used, refurbished or open-box amount, a starting price or a member rate', async () => {
  const qualified = ['Used - Good $1,199.00', 'Refurbished (Excellent) $899.00', 'Renewed Premium $949.00', 'Open-box Excellent $1,049.00', 'Pre-Owned Very Good $999.00',
    '$999.00 refurb', 'Like New $1,050.00', 'Used, Grade B: $899.00', 'Starting price $999.00', 'Members pay $949.00'];
  const plain = ['Price: $1,499.00', 'Good price $1,499.00', 'Excellent value at $1,499.00', 'Used by professionals. Price $1,499.00'];
  const texts = [...qualified, ...plain];
  const prices: (number | null)[] = [];
  for (let start = 0; start < texts.length; start += 8) {
    const batch = texts.slice(start, start + 8);
    const { fetch } = webStub(batch.map((content, i) => page({ content, url: `https://shop${i}.example/p/esp-900xl` })));
    prices.push(...(await createWebOfferSource('example-only', { fetch }).find(query)).map(l => l.priceCents));
  }
  assert.deepEqual(prices.map((cents, i) => [texts[i], cents]),
    texts.map((text, i) => [text, i < qualified.length ? null : 149900]));
});

// The Perplexity Search API source. Values are invented.
const result = (extra: Record<string, unknown> = {}) => ({ url: 'https://www.kitchen-a.example/p/esp-900xl?ref=1', title: 'Dual-boiler espresso machine ESP-900XL', snippet: 'In stock online. $1,499.00. Free shipping.', date: null, last_updated: '2026-12-10', ...extra });
function perplexityStub(results: unknown[] | Response) {
  const sent: { url: string; headers: Headers; body: any; redirect: unknown }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)), redirect: init.redirect });
    return results instanceof Response ? results : Response.json({ id: 'x', results });
  };
  return { fetch, sent };
}

async function assertWebPrices(texts: string[], expected: (number | null)[]) {
  const rows = texts.map((snippet, i) => result({ url: 'https://store' + i + '.example/item', snippet, content: snippet }));
  for (const source of [
    createWebOfferSource('example-only', webStub(rows)),
    createPerplexityOfferSource('example-only', perplexityStub(rows)),
  ]) {
    const leads = await source.find(query);
    assert.deepEqual(leads.map(row => row.priceCents), expected);
  }
}

test('both web sources keep the link but omit mixed currencies and instalment amounts', async () => {
  await assertWebPrices(
    ['$399 or £388', '$399 or ¥60,000', 'US$99 CAD', 'CAD $450', '4 payments of $99', '4 x $99', '4× US$99', 'USD $149.99'],
    [null, null, null, null, null, null, null, 14999]);
});

test('both web sources distinguish shipping and other fees from an item with free shipping', async () => {
  await assertWebPrices(['Shipping fees are $12.00', 'Delivery charges are only $9.99', 'Shipping costs are $8.00'], [null, null, null]);
  await assertWebPrices(['Shipping: only $12.00', 'Price: $12.00 (per month)'], [null, null]);
  await assertWebPrices(['Shipping costs of $9', 'Shipping cost is $9', 'Delivery costs: $9', 'Shipping and handling: $9'], [null, null, null, null]);
  await assertWebPrices(
    ['Shipping: $9.99', '$9.99 USD shipping', 'Delivery fee of US$15', '$7.50 handling fee', '$12 for delivery',
      'Free shipping $1,499', '$1,499 free shipping', 'Free delivery US$1,499'],
    [null, null, null, null, null, 149900, 149900, 149900]);
  await assertWebPrices(
    ['Shipping only $9.99', 'Delivery just $9.99', 'Shipping is only $9.99', 'Postage: $9.99',
      '$1,499 shipping included', '$1,499 shipping is free', 'Free standard shipping $1,499', '$1,499 delivery included'],
    [null, null, null, null, 149900, 149900, 149900, 149900]);
});

test('both web sources omit recurring payments even when a currency code precedes the interval', async () => {
  await assertWebPrices(
    ['$99 a week', 'Only $99 every 2 weeks', '$99 USD every two weeks', '$99 every month', '$99/week', '$99 biweekly',
      'Weekly payment: $99', 'Price $1,499 in stock'],
    [null, null, null, null, null, null, null, 149900]);
  await assertWebPrices(
    ['Monthly $9.99', '$99 per year', '$99/day', 'US$99 annually', '$99 a day', 'Daily: $99', '$99 USD every 2 years', '$99 each'],
    [null, null, null, null, null, null, null, 9900]);
});

test('both web sources keep no price from an amount in a table, whose row and column labels it cannot see', async () => {
  await assertWebPrices(['Plan | Price\n-- | --\nBasic | Price: $99.00'], [null]);
  await assertWebPrices(['<table><tr><td>Price: $10</td></tr></table>', '<TD class="amount">$10</TD>'], [null, null]);
  await assertWebPrices(
    ['### ESP-900XL plans\n|Seller|Plans|Priced From|\n|--|--|--|\n|Example Wireless|8|$10|\n|**View All Plans**|||',
      '|Condition|Price|\n|Used - Good|$219.00|', '|Store|Price|\n|Kitchen A|$1,499.00|', '| Kitchen A | **$1,499.00** |',
      'Carrier | Monthly plan\n--- | ---\nSeller | $49.99', 'Kitchen A | $1,499.00 in stock', 'In stock $1,499.00 | Free shipping'],
    [null, null, null, null, null, 149900, 149900]);
});

test('both web sources keep no price from a member rate however the member is named', async () => {
  await assertWebPrices(
    ['Member pays $949.00', 'Members pay $949.00', 'Member price $949.00', 'Price for members $949.00', 'Members only: $949.00',
      'Starting price: $999.00', 'Remember: price $1,499.00', 'Price: $1,499.00'],
    [null, null, null, null, null, null, 149900, 149900]);
  await assertWebPrices(
    ['Members\u2011only price: $899.00', 'Members only sale price: $899.00', 'Price: $899.00 (members only)',
      'Members pay just $899.00', 'Only $899.00 for members', 'Member exclusive: $899.00', 'Price: $899.00. Free shipping.'],
    [null, null, null, null, null, null, 89900]);
  await assertWebPrices(
    ['Members-only: $899.00', 'Members-only price: $899.00', 'Members only price: $899.00', 'Member-only pricing: $899.00',
      'Member-only rate: $899.00', 'Member only: $899.00', 'Only $1,499.00', 'Remember only $1,499.00'],
    [null, null, null, null, null, null, 149900, 149900]);
});

test('a stated period of use is a used condition, but "used for" a purpose is not', async () => {
  await assertWebPrices(['Price: $899.00. Used for the past 2 years', 'Price: $899.00 · Used for 6 mos'], [null, null]);
  await assertWebPrices(
    ['$899.00 used for 6 months.', 'Used for a few weeks. $899.00', 'Only used for two years, $899.00', '$899.00, used for 3 days',
      'Used for recording and mixing. Price $1,499.00', 'Can be used for live sound. $1,499.00', 'Used for 4K video. $1,499.00'],
    [null, null, null, null, 149900, 149900, 149900]);
});

test('"used" right after an amount, or used by a previous owner or on some outings, is a used condition', async () => {
  await assertWebPrices(
    ['$899.00 used by the previous owner.', '$899.00 used on two shoots.', '$899.00 used with care', 'Used by the previous owner for a year. $899.00',
      'Used on 3 tours. $899.00', 'Used by professionals. Price $1,499.00', 'Can be used on stage. $1,499.00'],
    [null, null, null, null, null, 149900, 149900]);
});

test('a new label in the title or before the amount never outweighs a condition stated right after the amount', async () => {
  const cases = [
    { title: 'Dual-boiler espresso machine ESP-900XL Brand New', content: '$899.00 used, ships today.' },
    { title: 'Dual-boiler espresso machine ESP-900XL', content: 'New $899.00 (refurbished)' },
    { title: 'Dual-boiler espresso machine ESP-900XL New', content: '$899.00 - Open box' },
    // A new label in the title does not carry over to an amount in the snippet that a condition elsewhere qualifies.
    { title: 'Dual-boiler espresso machine ESP-900XL Brand New', content: '$899.00. Used units also listed.' },
    { title: 'Dual-boiler espresso machine ESP-900XL', content: 'Brand new $1,499.00. Used units also listed.' },
  ];
  const { fetch } = webStub(cases.map((c, i) => page({ ...c, url: `https://shop${i}.example/p/esp-900xl` })));
  const leads = await createWebOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.priceCents), [null, null, null, null, 149900]);
});

test('both web sources keep a price beside a stated used, refurbished or other non-new condition only when the amount is labelled new', async () => {
  const qualified = ['Used ESP-900XL Good condition $899.00', '$899.00 - Used', '$899.00 · Pre-owned', 'Refurbished Excellent condition. $899.00',
    'Condition: Used - Very Good. Price $225.95', 'Used - Like New $899.00', 'Demo unit $899.00', '$899.00 demo unit', 'Scratch and dent $899.00',
    '$899.00 scratch & dent', 'Second-hand $899.00', '$899.00 second hand', 'Ex-display $899.00', '$899.00 ex-display', 'B-Stock $899.00', '$899.00 B-stock'];
  const plain = ['Used by professionals. Price $1,499.00', 'Refurbished models also available. New $1,499.00', 'Refurbished units sold out, new $1,499.00',
    'Not used, brand new $1,499.00', '$1,499.00 each', 'Good price $1,499.00', 'Price: $1,499.00'];
  const texts = [...qualified, ...plain];
  for (let start = 0; start < texts.length; start += 8) {
    const batch = texts.slice(start, start + 8);
    await assertWebPrices(batch, batch.map(text => qualified.includes(text) ? null : 149900));
  }
});

test('a comparison in a snippet cannot identify a different product in the title', async () => {
  const { fetch } = perplexityStub([result({ title: 'Other model', snippet: 'Compare with ESP-900XL.' })]);
  const [lead] = await createPerplexityOfferSource('example-only', { fetch }).find(query);
  assert.equal(lead.namesPartNumber, false);
});

test('the Perplexity source sends one search and reads each page that names the part number as a lead', async () => {
  const { fetch, sent } = perplexityStub([result(), result({ url: 'https://reviews.example/best', title: 'Best machines', snippet: 'Our picks.' })]);
  const leads = await createPerplexityOfferSource('example-only', { fetch }).find(query);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.perplexity.ai/search');
  assert.equal(sent[0].headers.get('authorization'), 'Bearer example-only');
  assert.equal(sent[0].redirect, 'error');
  assert.deepEqual(sent[0].body, { query: 'Dual-boiler espresso machine ESP-900XL buy online price united states USD', max_results: 10, max_tokens_per_page: 512, country: 'US' });
  assert.deepEqual(leads, [{ seller: 'kitchen-a.example', domain: 'kitchen-a.example', title: 'Dual-boiler espresso machine ESP-900XL', url: 'https://www.kitchen-a.example/p/esp-900xl?ref=1',
    priceCents: 149900, condition: 'unspecified', namesPartNumber: true }]);
});

test('the Perplexity source applies the same price, currency and article rules as the other web source', async () => {
  const { fetch } = perplexityStub([
    result({ url: 'https://a.example/p/esp-900xl', snippet: 'Was $1,699.00, now $1,499.00.' }),
    result({ url: 'https://b.example.ca/p/esp-900xl' }),
    result({ url: 'https://c.example/blog/esp-900xl-review' }),
    result({ url: 'https://d.example/p/esp-900xl', snippet: 'Model ESP-900XL. $1,549.00' , title: 'Dual-boiler espresso machine' }),
  ]);
  const leads = await createPerplexityOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => [l.domain, l.priceCents]), [['a.example', null], ['b.example.ca', null], ['d.example', 154900]]);
});

test('the Perplexity source reports a refused key, a rate limit, a used-up balance and a broken answer as such', async () => {
  for (const [response, code, retry] of [
    [new Response(null, { status: 401 }), 'access'], [new Response(null, { status: 429, headers: { 'retry-after': '15' } }), 'rate_limited', 15],
    [new Response(null, { status: 402 }), 'limit_reached'], [new Response(null, { status: 500 }), 'unavailable'],
    [Response.json({ results: 'none' }), 'unavailable'], [new Response('not json'), 'unavailable'],
  ] as const) {
    await assert.rejects(createPerplexityOfferSource('example-only', { fetch: perplexityStub(response).fetch }).find(query), failsAs(code, retry), code);
  }
  await assert.rejects(createPerplexityOfferSource('').find(query), failsAs('access'));
});

test('the server picks Perplexity, then Tavily, then the shopping search, by which key is set', () => {
  assert.equal(offerSourceFor({ PERPLEXITY_API_KEY: 'p', TAVILY_API_KEY: 't', SERPER_API_KEY: 's' })?.name, 'perplexity');
  assert.equal(offerSourceFor({ TAVILY_API_KEY: 't', SERPER_API_KEY: 's' })?.name, 'tavily');
  assert.equal(offerSourceFor({ SERPER_API_KEY: 's' })?.name, 'serper');
  assert.equal(offerSourceFor({ PERPLEXITY_API_KEY: ' ', TAVILY_API_KEY: 't' })?.name, 'tavily');
  assert.equal(offerSourceFor({}), undefined);
});

test('a long part number must stand whole: punctuation inside may vary, but a longer identifier does not match', async () => {
  const titles = ['ESP-900XL dual boiler', 'esp900xl espresso', 'ESP 900XL (silver)', 'Espresso ESP-900XL2 replacement unit', 'XESP-900XL kit', 'Machine ESP-900-XL'];
  const shopping = await createShoppingOfferSource('example-only', { fetch: stub(titles.map((title, i) => row({ title, source: `S${i}`, link: `https://s${i}.example/p` }))).fetch }).find(query);
  assert.deepEqual(shopping.map(l => l.seller), ['S0', 'S1', 'S2', 'S5']);
  const apple = { ...query, text: 'MacBook Pro', partNumber: 'MJ2W4LL/A' };
  const web = await createPerplexityOfferSource('example-only', { fetch: perplexityStub([
    result({ url: 'https://a.example/p/1', title: 'MacBook Pro MJ2W4LL/A', snippet: 'In stock.' }),
    result({ url: 'https://b.example/p/2', title: 'MacBook Pro mj2w4lla', snippet: 'In stock.' }),
    result({ url: 'https://c.example/p/3', title: 'MacBook Pro MJ2W4LL/AM bundle', snippet: 'In stock.' }),
  ]).fetch }).find(apple);
  assert.deepEqual(web.map(l => [l.domain, l.namesPartNumber]), [['a.example', true], ['b.example', true]]);
});

test('a short part number is matched as a whole word in both kinds of source', async () => {
  const short = { ...query, text: 'Shure MV7 microphone', partNumber: 'MV7' };
  const shopping = await createShoppingOfferSource('example-only', { fetch: stub([
    row({ title: 'Shure MV7 brand new', source: 'A', link: 'https://a.example/p' }),
    row({ title: 'Shure MV7X podcast microphone', source: 'B', link: 'https://b.example/p' }),
    row({ title: 'Shure mv7 (black)', source: 'C', link: 'https://c.example/p' }),
  ]).fetch }).find(short);
  assert.deepEqual(shopping.map(l => [l.seller, l.namesPartNumber]), [['A', true], ['C', true]]);
  const web = await createPerplexityOfferSource('example-only', { fetch: perplexityStub([
    result({ url: 'https://a.example/p/mv7', title: 'Shure MV7 microphone', snippet: '$249.00' }),
    result({ url: 'https://b.example/p/mv7x', title: 'Shure MV7X microphone', snippet: '$179.00' }),
  ]).fetch }).find(short);
  assert.deepEqual(web.map(l => [l.domain, l.namesPartNumber, l.priceCents]), [['a.example', true, 24900]]);  const dashed = await createShoppingOfferSource('example-only', { fetch: stub([row({ title: 'Widget A-1 new', source: 'A', link: 'https://a.example/p' }), row({ title: 'Widget A-12', source: 'B', link: 'https://b.example/p' })]).fetch })
    .find({ ...query, text: 'Widget', partNumber: 'A-1' });
  assert.deepEqual(dashed.map(l => l.seller), ['A']);
});

test('both web sources search the destination country, and send no country they cannot name', async () => {
  const perplexity = perplexityStub([]);
  const tavily = webStub([]);
  for (const country of ['CA', 'GB', 'BR', 'ZZZ']) {
    await createPerplexityOfferSource('example-only', { fetch: perplexity.fetch }).find({ ...query, country, currency: 'USD' });
    await createWebOfferSource('example-only', { fetch: tavily.fetch }).find({ ...query, country, currency: 'USD' });
  }
  assert.deepEqual(perplexity.sent.map(s => s.body.country), ['CA', 'GB', 'BR', undefined]);
  assert.deepEqual(tavily.sent.map(s => s.body.country), ['canada', 'united kingdom', undefined, undefined]);
});

test('both web sources keep field boundaries for new labels but detect split price qualifiers', async () => {
  const rows = [
    ['Member', 'price $99.00'], ['Student', 'pricing $99.00'], ['Shipping', 'costs $99.00'],
    ['(New)', 'Price: $99.00. Never used.'], ['Body only', 'Price: $99.00'],
    ['Body only', '| Payment with free trial in the first two weeks $10.00 |'],
    ['Body only', 'Starting price of $99.00'], ['Body only', 'Price: $99.00 · Used for seven months'],
  ].map(([label, snippet], i) => result({ title: 'Machine ESP-900XL ' + label, url: 'https://item' + i + '.example/p', snippet, content: snippet }));
  for (const source of [createWebOfferSource('example-only', webStub(rows)), createPerplexityOfferSource('example-only', perplexityStub(rows))]) {
    assert.deepEqual((await source.find(query)).map(lead => lead.priceCents), [null, null, null, 9900, 9900, null, null, null]);
  }
});

test('member benefits away from an amount leave public prices intact, while possessive rates are restricted', async () => {
  await assertWebPrices([
    'Price: $1,499.00. Free shipping for members.', 'Price: $1,499.00. Earn 2% rewards with membership.',
    'Price: $1,499.00. Join our member club for support.', 'Nord Stage 4 88 (loved by band members) - $5,699.00',
    'Nord Stage 4 88. Team members: Alex, Sam. $5,699.00', "Member's price: $899.00", "Members' price: $899.00",
    'Price: $899.00 (members)',
  ], [149900, 149900, 149900, 569900, 569900, null, null, null]);
  await assertWebPrices(['Members’ price: $899.00'], [null]);
});

test('both web sources distinguish membership price labels from unrelated benefits and staff', async () => {
  const title = 'Sony a7 V Body';
  const rows = [
    'Members-only price of $2,599.00', 'Member price is $2,599.00',
    'Members only. Price: $2,599.00', 'Price: $2,599.00 · Members only',
    'Price: $2,599.00 · Members get free shipping', 'Team members: Alex and Sam. Price: $2,599.00',
    'Free shipping for members. Price: $2,599.00', 'Price: $2,599.00 · Team members available to help',
  ].map((snippet, i) => result({ title, url: 'https://shop' + i + '.example/item', snippet, content: snippet }));
  for (const source of [
    createWebOfferSource('example-only', webStub(rows)),
    createPerplexityOfferSource('example-only', perplexityStub(rows)),
  ]) {
    const leads = await source.find({ text: title, country: 'US', currency: 'USD' });
    assert.deepEqual(leads.map(lead => lead.priceCents), [null, null, null, null, 259900, 259900, 259900, 259900]);
  }
});

test('membership disclaimers and shipping benefits beside a public price do not restrict it', async () => {
  await assertWebPrices([
    'Price: $1,499.00 (membership not required).', 'Price: $1,499.00, members get free shipping.',
    'Price: $1,499.00 (membership is not required).', 'Price: $1,499.00, members receive free delivery.',
    'Price: $1,499.00 (membership required).', 'Price: $1,499.00, members only.',
    'Members-only price: $1,499.00, members get free shipping.', 'Price: $1,499.00 for members.',
  ], [149900, 149900, 149900, 149900, null, null, null, null]);
  await assertWebPrices([
    'Nord Stage 4 88, loved by band members - $5,699.00',
    'Trusted by faculty members: $1,499.00',
    'Price: $1,499.00 (membership optional).',
    'Price: $1,499.00 (membership not needed).',
    'Price: $1,499.00 (members earn 2% rewards).',
    'Price: $1,499.00, members get free returns.',
  ], [569900, 149900, 149900, 149900, 149900, 149900]);
  await assertWebPrices([
    'Price: $1,499.00 (with membership).',
    'Price: $1,499.00 USD with a paid membership.',
    'Price: $1,499.00 for members only.',
    'Price: $1,499.00 with free standard delivery for members.',
    'Price: $1,499.00 with help from a staff member.',
  ], [null, null, null, 149900, 149900]);
});

test('explicit purchase restrictions withhold member prices across both web sources', async () => {
  await assertWebPrices([
    'Price: $2,499.00. Must be a member to purchase at this price.',
    'Price: $2,499.00. You must be a paid member to get this price.',
    'Price: $2,499.00. Restricted to members.',
    'Price: $2,499.00. Not sold to non-members.',
    'Club members: $2,499.00', '$2,499.00 (loyalty members)',
    '$2,499.00. Free shipping restricted to members.',
    '$2,499.00. Not restricted to members.',
  ], [null, null, null, null, null, null, 249900, 249900]);
});
