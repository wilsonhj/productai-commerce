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

test('whether a listing names the part number is reported, not assumed', async () => {
  const { fetch } = stub([row(), row({ title: 'Dual-boiler espresso machine', source: 'B', link: 'https://b.example/p' }), row({ title: 'Machine esp900xl', source: 'C', link: 'https://c.example/p' })]);
  const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
  assert.deepEqual(leads.map(l => l.namesPartNumber), [true, false, true]);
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
