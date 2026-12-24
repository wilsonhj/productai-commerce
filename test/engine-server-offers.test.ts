import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource, OfferError } from '../src/engine/offers.ts';
import type { OfferLead, OfferQuery, OfferSource } from '../src/engine/offers.ts';
import { MPN, connect, context, item, offer, opened } from './fixtures/case-server.ts';
import type { Extra } from './fixtures/case-server.ts';

// Offer leads from one shopping search, through a stand-in source. All values are invented.
const lead = (extra: Partial<OfferLead> = {}): OfferLead => ({ seller: 'Kitchen A', domain: 'kitchen-a.example', title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://www.kitchen-a.example/p/1?utm=1&session=abc',
  priceCents: 299900, condition: 'unspecified', namesPartNumber: true, ...extra });

function offerStub(answer: () => OfferLead[] = () => [lead()]) {
  const asked: OfferQuery[] = [];
  const offers: OfferSource = { async find(query) { asked.push(query); return answer(); } };
  return { offers, asked };
}

async function withOffers(stub: { offers: OfferSource }, openedCase: { item?: Record<string, unknown>; context?: Record<string, unknown> } = {}, extra: Extra = {}) {
  const session = await connect(undefined, undefined, undefined, { offers: stub.offers, ...extra });
  const { data } = await session.call('case_open', { item: openedCase.item ?? item, context: openedCase.context ?? context });
  return { ...session, caseId: data.caseId as string };
}

test('a postal code shorter than three characters does not stop an offer search for an item that shares its characters', async () => {
  const stub = offerStub(() => [lead()]);
  const { call, caseId } = await withOffers(stub, { context: { ...context, destination: { country: 'US', postalCode: '1' } } });
  const { isError, data } = await call('case_find_offers', { caseId });
  assert.equal(isError, false, JSON.stringify(data));
  assert.equal(stub.asked.length, 1);
});

test('an offer search sends the item name, part number, country and currency once, and returns leads without recording any path', async () => {
  const stub = offerStub(() => [lead(), lead({ seller: 'Shop B', domain: null, url: 'https://search.example/shopping/product/9', priceCents: null, namesPartNumber: false })]);
  const { call, caseId } = await withOffers(stub, { context: { ...context, destination: { country: 'US', region: 'CA', postalCode: '92780' } } });
  const { data, isError } = await call('case_find_offers', { caseId });
  assert.equal(isError, false);
  assert.deepEqual(stub.asked, [{ text: 'MacBook Pro 16-inch MX4Q3LL/A', partNumber: MPN, country: 'US', currency: 'USD' }]);
  assert.deepEqual(data, {
    caseId, status: 'found', source: 'web search', observedAt: '2026-12-14T02:00:00.000Z', query: 'MacBook Pro 16-inch MX4Q3LL/A', currency: 'USD',
    leads: [
      { evidence: 'lead:1.1', seller: 'Kitchen A', domain: 'kitchen-a.example', title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://www.kitchen-a.example/p/1?utm=1&session=abc', priceCents: 299900, condition: 'unspecified', namesPartNumber: true },
      { evidence: 'lead:1.2', seller: 'Shop B', domain: null, title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://search.example/shopping/product/9', priceCents: null, condition: 'unspecified', namesPartNumber: false },
    ],
    note: 'These are leads from one web search, not confirmed offers. A listed price can be out of date and leaves out tax, shipping and fees, and a listing says nothing about stock. A lead becomes a choice only after the seller\'s own page or cart confirms the part number, condition and price. If you record one before that, record its price as estimated and everything it does not show as unknown. A lead without a seller domain needs the seller\'s own site found first.',
  });
  // No path was recorded.
  assert.deepEqual((await call('case_compare', { caseId })).data.unranked, []);
});

test('a lead is kept as dated search evidence whose stored link has no query string', async () => {
  const { call, caseId } = await withOffers(offerStub());
  await call('case_find_offers', { caseId });
  const recorded = offer('kitchen-a', 299900, 24000);
  recorded.path.offered.evidence = 'lead:1.1';
  (recorded.path.lines as Record<string, unknown>[])[0].status = 'estimated';
  assert.equal((await call('case_record_offer', { caseId, ...recorded })).isError, false);
  const source = (await call('case_checkout_brief', { caseId, pathId: 'kitchen-a' })).data.sources.find((e: any) => e.id === 'lead:1.1');
  assert.deepEqual(source, { id: 'lead:1.1', source: 'search', url: 'https://www.kitchen-a.example/p/1', observedAt: '2026-12-14T02:00:00.000Z' });
});

test('a search that finds nothing says so, and a later search never rewrites earlier leads', async () => {
  let found: OfferLead[] = [];
  const { call, caseId } = await withOffers(offerStub(() => found));
  const empty = (await call('case_find_offers', { caseId })).data;
  assert.deepEqual([empty.status, empty.leads, empty.observedAt], ['none_found', [], '2026-12-14T02:00:00.000Z']);
  found = [lead()];
  assert.equal((await call('case_find_offers', { caseId })).data.leads[0].evidence, 'lead:2.1');
});

test('the search text is built from the item only: personal details and odd part numbers are refused unsent, and a GTIN stands in for a missing part number', async () => {
  const stub = offerStub();
  const named = await withOffers(stub, { item: { ...item, name: 'MacBook for Dr. Jane Doe, 12 Main Street' } });
  assert.equal((await named.call('case_find_offers', { caseId: named.caseId })).data.error, 'invalid_input');
  const odd = await withOffers(stub, { item: { ...item, mpn: 'see https://example.com' } });
  assert.equal((await odd.call('case_find_offers', { caseId: odd.caseId })).data.error, 'invalid_input');
  assert.deepEqual(stub.asked, []);
  const { mpn, ...noMpn } = item;
  const gtin = await withOffers(stub, { item: { ...noMpn, gtin: '00195949000000' } });
  await gtin.call('case_find_offers', { caseId: gtin.caseId });
  assert.deepEqual(stub.asked, [{ text: 'MacBook Pro 16-inch 00195949000000', partNumber: '00195949000000', country: 'US', currency: 'USD' }]);
});

test('offer searches reject postal codes in the final query before calling the provider', async () => {
  const stub = offerStub();
  const { mpn, ...withoutMpn } = item;
  for (const product of [
    { ...item, mpn: '00000' },
    { ...item, mpn: 'MODEL-00-000' },
    { ...item, name: 'Laptop CA00_000' },
    { ...item, name: 'Laptop 00‑000' },
    { ...withoutMpn, gtin: '00195949000000' },
    { ...item, name: 'Laptop 00', mpn: '000' },
  ]) {
    const { call, caseId } = await withOffers(stub, { item: product, context: { ...context, destination: { country: 'US', postalCode: '00000' } } });
    assert.equal((await call('case_find_offers', { caseId })).data.error, 'invalid_input');
  }
  for (const location of ['SW1A%201AA', 'SW1A%2D1AA', 'SW1A%25201AA', 'SW1A%E2%80%931AA', '%53W1A%201AA']) {
    const { call, caseId } = await withOffers(stub, {
      item: { ...item, name: 'Laptop near ' + location },
      context: { ...context, destination: { country: 'GB', postalCode: 'SW1A 1AA' } },
    });
    assert.equal((await call('case_find_offers', { caseId })).data.error, 'invalid_input', location);
  }
  assert.deepEqual(stub.asked, []);
});

test('offer searches stop at the allowance, count failures, and fail as tool errors', async () => {
  let error: Error | null = new OfferError('rate_limited', 30);
  const stub = { offers: { async find() { if (error) throw error; return [lead()]; } } as OfferSource };
  const { call, caseId } = await withOffers(stub, {}, { offerSearchLimit: 3 });
  const limited = (await call('case_find_offers', { caseId })).data;
  assert.equal(limited.error, 'rate_limited');
  assert.match(limited.message, /30 seconds/);
  error = new OfferError('access');
  assert.equal((await call('case_find_offers', { caseId })).data.error, 'access');
  error = null;
  assert.equal((await call('case_find_offers', { caseId })).data.status, 'found');
  assert.equal((await call('case_find_offers', { caseId })).data.error, 'allowance_used');
  const plain = await opened();
  assert.equal((await plain.call('case_find_offers', { caseId: plain.caseId })).data.error, 'not_configured');
});

test('a link too long for a case file is left out, and the rest of the search is kept', async () => {
  // Encoding makes each of these characters nine, so a short link can be stored as a long one.
  const urls = ['https://long.example.com/' + '電'.repeat(300), 'https://shop.example.com/p/1'];
  const title = 'MacBook Pro 16-inch MX4Q3LL/A';
  const fetch = async () => Response.json({
    results: urls.map(url => ({ title, url, snippet: '$2,999.00', content: '$2,999.00' })),
    shopping: urls.map(link => ({ title, source: new URL(link).hostname, link, price: '$2,999.00' })),
  });
  for (const source of [createPerplexityOfferSource, createWebOfferSource, createShoppingOfferSource]) {
    const { call, caseId } = await withOffers({ offers: source('example-only', { fetch }) });
    const { data, isError } = await call('case_find_offers', { caseId });
    assert.equal(isError, false, JSON.stringify(data));
    assert.deepEqual((data.leads as OfferLead[]).map(lead => lead.url), [urls[1]]);
  }
});
