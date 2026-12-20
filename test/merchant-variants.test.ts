import assert from 'node:assert/strict';
import test from 'node:test';
import { merchantFeedSnapshots, merchantFeedTargets } from '../src/merchant-feeds.ts';
import { html, ld, product } from './fixtures/retailer-metadata.ts';

const market = { market: 'US', currency: 'USD', condition: 'new' };

test('a non-English qualification in the requested name or variant cannot disappear during matching', async () => {
  let calls = 0;
  for (const [name, variant] of [
    ['Sony α7 V', 'レンズキット'], ['Sony A7 V', '日本仕様'], ['Nord Electro 7 HP', '中古'],
    ['Sony A7 V', '렌즈 키트'], ['Sony A7 V', 'body only 日本仕様'], ['Nord Electro 7 HP', '７６鍵'],
  ]) {
    assert.ok(merchantFeedTargets({ ...market, name }).length);
    for (const request of [{ ...market, name, variant }, { ...market, name: name + variant }]) {
      assert.deepEqual(merchantFeedTargets(request), []);
      assert.deepEqual(await merchantFeedSnapshots(request, async () => { calls++; return html(''); }), []);
    }
  }
  assert.equal(calls, 0);
});

const request = { ...market, name: 'MacBook Pro M5 Pro', partNumber: 'MGDN4LL/A' };
const [{ sku, url }] = merchantFeedTargets(request);
const site = new URL(url).origin + '/';
const seller = { '@id': site + '#organization', '@type': 'Organization', name: 'Abt Electronics', url: site };
const extra = { url, itemCondition: 'https://schema.org/NewCondition', seller: { '@id': seller['@id'] } };
const specs = Object.entries({ 'Processor Core': 15, 'Processor Model': 'Apple M5 Pro', 'System Memory (RAM)': '24GB',
  'Storage Size': '1TB', 'Screen Size': 14.2, Color: 'Silver' }).map(([name, value]) => ({ name, value }));

async function read(offer: object, fields = {}) {
  const listing = {
    ...product(sku, { ...extra, ...offer }), color: 'Silver', url, mpn: sku, model: sku, gtin13: '0195950717266',
    name: 'Apple MacBook Pro Laptop 14.2-Inch M5 Pro Chip 15-Core CPU 16-Core GPU 24GB RAM 1TB SSD in Silver - ' + sku,
    brand: { name: 'Apple' }, additionalProperty: specs, description: 'The 14-inch family features M5 Pro or M5 Max.', ...fields,
  };
  return (await merchantFeedSnapshots(request, async () => html(ld(listing) + ld(seller))))[0];
}

test('an exact Abt SKU does not override a different variant in the offer or its item', async () => {
  const match = await read({ itemOffered: { sku, color: 'Silver', description: 'M5 Pro, 24GB, 1TB SSD.' } });
  assert.deepEqual([match.priceCents, match.stock], [17995, 'in_stock']);
  for (const conflict of [
    { color: 'Black' }, { title: 'Space Black' }, { description: 'This offer is for the 48GB 2TB version only.' },
    { description: '16-inch M5 Pro' }, { description: 'M5 Max only' }, { description: 'New M6 Pro with 24GB RAM' },
    { description: 'MHWX4LL/A' }, { description: '５１２ＧＢ SSD' }, { description: '18-core CPU' },
    { model: { name: sku, color: 'Black' } }, { additionalProperty: [{ name: 'Storage Size', value: '2TB' }] },
    { additionalProperty: [{ name: 'Memory', value: '48GB' }] }, { size: '16-inch' },
  ]) {
    for (const offer of [conflict, { itemOffered: { sku, ...conflict } }]) {
      const row = await read(offer);
      assert.deepEqual([row.reason, row.priceCents, row.stock], ['ambiguous', null, 'unknown'], JSON.stringify(offer));
    }
  }
  for (const fields of [
    { description: '48 GB unified memory' }, { description: 'Black finish' }, { description: 'M5 Max' },
    { additionalProperty: [...specs, { name: 'Graphics Card (GPU)', value: 'Apple M5 Max (32-Core)' }] },
  ]) assert.equal((await read({}, fields)).reason, 'ambiguous');
});
