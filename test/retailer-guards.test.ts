import assert from 'node:assert/strict';
import test from 'node:test';
import { cards, products, type SellerTarget } from '../src/cards.ts';
import type { ComparisonAdapter } from '../src/comparison.ts';
import { withRetailerObservations } from '../src/research-retailers.ts';
import { deliverySnapshot, retailerSnapshots } from '../src/retailer-snapshots.ts';
import { html, ld, nord, product, scopedPiano, thomann } from './fixtures/retailer-metadata.ts';

const z6 = products.find(row => row.id === 'nikon-z6-iii')!;
const photo = { url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const;
const read = async (response: () => Response, target: SellerTarget = photo) =>
  (await retailerSnapshots(z6.id, async () => response(), [{ ...z6, targets: [target] }]))[0];
const facts = (row: { priceCents: number | null; stock: string; reason?: string }) => [row.priceCents, row.stock, row.reason];

test('only a 200 HTML response can supply a seller observation', async () => {
  const page = ld(product('1890'));
  assert.deepEqual(facts(await read(() => html(page))), [17995, 'in_stock', undefined]);
  for (const status of [203, 404, 503]) {
    const row = await read(() => new Response(page, { status, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    assert.deepEqual(facts(row), [null, 'unknown', 'unavailable'], String(status));
  }
  for (const type of ['application/json', 'text/plain', 'application/xhtml+xml', 'text/htmlx']) {
    const row = await read(() => new Response(page, { headers: { 'content-type': type } }));
    assert.deepEqual(facts(row), [null, 'unknown', 'unavailable'], type);
  }
});

test('only a seller reviewed for repeated copies may publish one offer twice', async () => {
  const page = () => html(ld(product('1890')) + ld(product('1890')));
  assert.deepEqual(facts(await read(page)), [null, 'unknown', 'ambiguous']);
  assert.deepEqual(facts(await read(page, { ...photo, repeated: true })), [17995, 'in_stock', undefined]);
});

test('quantity and transaction-volume terms leave an offer for manual review', async () => {
  for (const terms of [
    { eligibleQuantity: { '@type': 'QuantitativeValue', minValue: 2 } },
    { eligibleTransactionVolume: { '@type': 'PriceSpecification', minPrice: 500, priceCurrency: 'USD' } },
  ]) {
    assert.deepEqual(facts(await read(() => html(ld(product('1890', terms))))), [null, 'unknown', 'ambiguous'], Object.keys(terms)[0]);
  }
});

test('an unclosed microdata scope cannot supply an offer', async () => {
  const thomannRow = async (page: string) => (await retailerSnapshots(nord, async url =>
    new URL(String(url)).hostname === 'www.thomann.de' ? html(page) : new Response('', { status: 503 })))
    .find(row => row.merchant === 'thomann.de')!;
  const page = scopedPiano('EUR');
  assert.deepEqual(facts(await thomannRow(page)), [224900, 'out_of_stock', undefined]);
  for (const unclosed of [page.replace(/<\/div>\s*<\/body>/, '</body>'), page.replace('</body>', '')]) {
    assert.notEqual(unclosed, page);
    assert.deepEqual(facts(await thomannRow(unclosed)), [null, 'unknown', 'ambiguous']);
  }
});

test('a pinned delivery check never reads an export storefront', async () => {
  const targets = products.find(row => row.id === nord)!.targets;
  const domestic = targets.find(row => new URL(row.url).hostname === 'www.thomann.de')!;
  const exported = targets.find(row => row.exportFrom)!;
  assert.ok(domestic.format === 'microdata' && exported.format === 'microdata');
  let calls = 0;
  const get: typeof fetch = async url => { calls++; return html(thomann(url === exported.url ? 'USD' : 'EUR')); };
  assert.equal((await deliverySnapshot(nord, domestic.url, domestic.sku, get, Date.now))?.stock, 'out_of_stock');
  assert.equal(calls, 1);
  assert.equal(await deliverySnapshot(nord, exported.url, exported.sku, get, Date.now), undefined);
  assert.equal(calls, 1);
});

test('research keeps an ambiguous catalog page as a seller link without price or stock', async () => {
  const search: ComparisonAdapter = async () => ({ mode: 'live', options: [], evidence: [], notice: '' });
  const ambiguous = { merchant: 'store.example', url: 'https://store.example/piano', currency: 'USD' as const,
    priceCents: null, stock: 'unknown' as const, checkedAt: '2026-12-01T18:20:00Z', reason: 'ambiguous' as const };
  const result = await withRetailerObservations(search, async () => [ambiguous])(cards.find(row => row.id === nord)!, { prompt: 'Compare US prices' });
  assert.deepEqual(result.retailerObservations?.map(row => [row.url, row.reason, row.priceCents, row.stock]),
    [[ambiguous.url, 'ambiguous', null, 'unknown']]);
  assert.equal(result.stockUpdates, undefined);
});
