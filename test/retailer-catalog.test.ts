import assert from 'node:assert/strict';
import test from 'node:test';
import { products, type Product } from '../src/cards.ts';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';
import { html, ld, nord, product, thomann } from './fixtures/retailer-metadata.ts';

test('seller links distinguish manual checks, unreadable pages and conflicting offers without leaking details', async () => {
  const rows = await retailerSnapshots('nikon-z6-iii', async url => {
    if (String(url).includes('nikonusa.com')) throw new Error('private transport details');
    return html(ld(product('1890', { sku: 'private variant' })));
  });
  assert.deepEqual(rows.map(row => row.reason), ['manual', 'manual', 'unavailable', 'ambiguous']);
  assert.ok(rows.every(row => row.url.startsWith('https://') && row.priceCents === null && row.stock === 'unknown'));
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('a new seller needs only a catalog target and its existing metadata format', async () => {
  const target = { url: 'https://photo.example/products/body', format: 'json-ld', currency: 'GBP', sku: 'Z-6' } as const;
  const catalog: Product[] = [{ ...products.find(row => row.id === 'nikon-z6-iii')!, targets: [target] }];
  const get: typeof fetch = async url => {
    assert.equal(url, target.url);
    return html(ld(product('Z-6', { price: '1299', priceCurrency: 'GBP' })));
  };
  const rows = await retailerSnapshots('nikon-z6-iii', get, catalog);
  assert.deepEqual(rows.map(row => [row.merchant, row.currency, row.priceCents, row.stock, row.reason]),
    [['photo.example', 'GBP', 129900, 'in_stock', undefined]]);
});

test('an exact SKU cannot rescue a conflicting variant on the product or its offer', async () => {
  const correct = { ...product('ILCE7M5/B', { availability: 'https://schema.org/OutOfStock' }), name: 'Sony a7 V Sold out' };
  const sony = await retailerSnapshots('sony-a7-v', async () => html(ld(correct)));
  assert.equal(sony.find(row => row.merchant === 'procam.com')?.stock, 'out_of_stock');
  for (const [id, sku, name] of [
    ['scarlett-2i2', '1500000401653', 'Scarlett 2i2 3rd Generation'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett Solo (4th Gen)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V with 28-70mm lens kit'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 IV'],
    [nord, '1500000477627', 'Nord Electro 7 SW 73'],
  ]) {
    for (const data of [{ ...product(sku), name }, product(sku, { name }), product(sku, { itemOffered: { name, sku } })]) {
      const rows = await retailerSnapshots(id, async () => html(ld(data)));
      assert.ok(rows.every(row => row.stock === 'unknown' && row.priceCents === null), name);
    }
  }
});

test('a malformed seller URL cannot trigger a read, escape into a link or suppress a valid seller', async () => {
  const valid = 'https://shop.example/product';
  const urls = ['bad URL', 'http://shop.example/product', 'https://shop.example:8443/product',
    'https://shop.example/product?private', 'https://shop.example/product#variant', 'https://user@shop.example/product'];
  const requests: string[] = [];
  const source = products.find(entry => entry.id === 'nikon-z6-iii')!;
  const target = (url: string) => ({ url, sku: '1890', format: 'json-ld', currency: 'USD' } as const);
  const catalog: Product[] = [{ ...source, targets: [target(valid), ...urls.map(target)] }];
  const rows = await retailerSnapshots(source.id, async url => {
    requests.push(String(url));
    return html(ld(product('1890')));
  }, catalog);
  assert.deepEqual(requests, [valid]);
  assert.deepEqual(rows.map(row => row.url), [valid]);
});

test('conflicting SKUs for one JSON-LD identity or two unreadable prices cannot corroborate stock', async () => {
  const item = { ...product('1890'), '@id': '#camera' };
  for (const fields of [
    [item, { ...product('kit'), '@id': '#camera' }],
    [product('1890', { price: '100/mo' }), product('1890', { price: '200/mo' })],
  ]) {
    const rows = await retailerSnapshots('nikon-z6-iii', async () => html(ld({ '@graph': fields })));
    assert.ok(rows.every(row => row.priceCents === null && row.stock === 'unknown'));
  }
});

test('microdata names cannot contradict the Nord HP SKU in flat, product or offer fields', async () => {
  const sku = '<meta itemprop="sku" content="634971">';
  const name = '<meta itemprop="name" content="Nord Electro 7 SW 73">';
  const quote = '<meta itemprop="price" content="2399.99"><meta itemprop="priceCurrency" content="EUR">'
    + '<link itemprop="availability" href="https://schema.org/InStock">';
  const piano = (title: string, offer = '') => '<div itemscope itemtype="https://schema.org/Product">' + sku + title
    + '<div itemprop="offers" itemscope itemtype="https://schema.org/Offer">' + offer + quote + '</div></div>';
  const read = async (body: string) => (await retailerSnapshots(nord, async () => html(body)))[2];
  assert.equal((await read(piano('<h1 itemprop="name">Nord Electro 7 HP</h1>'))).priceCents, 239999);
  for (const data of [name + thomann('EUR'), piano(name), piano('', name),
    piano('<h1 itemprop="name">Nord Electro 7 SW 73</h1>'),
    piano('<span itemprop="name">Nord Electro 7 <b>SW</b> 73</span>')]) {
    const row = await read(data);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous']);
  }
});
