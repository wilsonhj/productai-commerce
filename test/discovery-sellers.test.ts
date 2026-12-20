import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiscovery } from '../src/discovery.ts';
import { OfferError } from '../src/engine/offers.ts';

const sony = { name: 'Sony a7 V', variant: 'Body only', market: 'US', condition: 'new', checkSellers: true };
const now = Date.parse('2026-02-01T08:00:00Z');

test('the approval covers the exact seller requests and can only be used once', async () => {
  const calls: string[] = [];
  const discovery = createDiscovery('perplexity', { find: async () => [] }, () => now, {
    fetch: async (url, init) => {
      calls.push([url, init?.method, init?.credentials, init?.redirect].join(' '));
      return new Response('', { status: 503 });
    },
  });
  const p = discovery.preview('tab', sony);
  assert.ok(p.sellers);
  assert.equal(p.sellers.pages.length, 2);
  const expected = p.sellers.pages.map(row => row.url + ' GET omit error');
  assert.deepEqual(calls, []);
  const edited = await discovery.search('tab', { ...sony, checkSellers: false, approval: p.approval });
  assert.equal(edited.error, 'expired');
  const searchOnly = { ...sony, checkSellers: false };
  const approval = discovery.preview('tab', searchOnly).approval;
  await discovery.search('tab', { ...searchOnly, approval });
  assert.deepEqual(calls, []);
  const approved = { ...sony, approval: discovery.preview('tab', sony).approval };
  const result = await discovery.search('tab', approved);
  assert.deepEqual(calls.sort(), expected.sort());
  assert.equal(result.sellers?.listings.length, 2);
  assert.ok(result.sellers?.listings.every(x => x.reason === 'unavailable'));
  assert.equal((await discovery.search('tab', approved)).error, 'expired');
  assert.equal(calls.length, 2);
  assert.equal(discovery.preview('tab', { ...sony, url: 'https://shop.example/mine' }).error, 'invalid');
  assert.equal(discovery.preview('tab', { ...sony, checkSellers: 'true' }).error, 'invalid');
  assert.equal(discovery.preview('tab', { ...sony, market: 'JP', partNumber: 'ILCE-7M5' }).sellers?.pages.length, 1);
  assert.equal(discovery.preview('tab', { ...sony, market: 'JP', partNumber: 'ILCE-7M5/B' }).sellers?.pages.length, 0);
  assert.equal(discovery.preview('tab', { ...sony, condition: 'open-box' }).sellers?.pages.length, 0);
});

test('a local feed can cover any SKU and survive search failure without sharing its contents', async t => {
  const path = await mkdtemp(join(tmpdir(), 'feed-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const file = join(path, 'operator.json');
  const item = { name: 'Orbit headphones', partNumber: 'OM-42', variant: 'Black', condition: 'new', market: 'US' };
  const listing = { ...item, currency: 'USD', price: '79.50', sku: 'private-feed-sku', url: 'https://example.com/product/42',
    observedAt: '2026-02-01T07:45:00Z', expiresAt: '2026-02-01T08:10:00Z', stock: 'in_stock' };
  const input = { ...item, checkSellers: true };
  const sent: unknown[] = [];
  const discovery = createDiscovery('perplexity', { find: async q => { sent.push(q); throw new OfferError('unavailable'); } },
    () => now, { inventory: { file, host: 'example.com' }, fetch: async () => assert.fail('file supply must never fetch a URL') });
  const preview = discovery.preview('tab', input);
  assert.deepEqual(preview.sellers, { pages: [], feed: 'example.com' });
  assert.ok(!JSON.stringify(preview).includes(file));
  await writeFile(file, JSON.stringify({ version: 1, offers: [listing] }));
  const result = await discovery.search('tab', { ...input, approval: preview.approval });
  assert.equal(result.searchError, 'unavailable');
  assert.equal(result.sellers?.inventory?.rows[0].priceCents, 7950);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(JSON.stringify(sent), /private-feed|example\.com|operator\.json|79\.50/);
});

test('an updated seller page retires older file prices and stock across cards without mixing units', async () => {
  const { reconcileSellers } = await import('../src/reader/discovery-stock.js');
  const older = { url: 'https://www.shop.example/42', sku: 'aa42', currency: 'USD',
    stock: 'in_stock', checkedAt: '2026-02-01T08:00:00Z', priceCents: 12345 };
  const sold = { ...older, url: 'https://shop.example/42/', sku: 'AA42',
    stock: 'out_of_stock', checkedAt: '2026-02-01T08:01:00Z', priceCents: null };
  const alternate = { ...older, unitId: 'UNIT-32' };
  const tied = { ...older, checkedAt: sold.checkedAt, url: 'https://shop.example/other' };
  const otherSeller = { ...older, url: 'https://other.example/42' };
  const file = { inventory: { rows: [older, alternate, tied, otherSeller] } };
  reconcileSellers([file, { listings: [sold] }]);
  assert.deepEqual([older.priceCents, tied.priceCents, alternate.priceCents, otherSeller.priceCents], [null, null, 12345, 12345]);
  reconcileSellers([file]);
  assert.equal(older.priceCents, null);
});
