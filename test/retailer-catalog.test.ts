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
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett 2i2 (Gen4) USB-C Audio Interface'],
    ['scarlett-solo', 'MOSC0032', 'Focusrite Scarlett Solo Fourth Generation'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony Alpha a7 V Body (ILCE-7M5/B) In Stock'],
    ['sony-a7-v', 'ILCE7M5/B', 'α7 V Body'],
    ['canon-r6-iii', '7084C002', 'Canon EOS R6 Mark III Mirrorless Camera Body'],
    ['nikon-z6-iii', '1890', 'Nikon Z6III Camera Body'],
    [nord, '1500000477627', 'Nord Electro 7HP 73-Key Hammer Action Digital Piano'],
  ]) {
    const rows = await retailerSnapshots(id, async () => html(ld({ ...product(sku), name })));
    assert.ok(rows.some(row => row.stock === 'in_stock' && row.priceCents === 17995), name);
  }
  for (const [id, sku, name] of [
    ['scarlett-2i2', '1500000401653', 'Scarlett 2i2 3rd Generation'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett Solo (4th Gen)'],
    ['scarlett-2i2', 'MOSC0033', 'USB cable for Focusrite Scarlett 2i2'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett 2i2 Rental'],
    ['scarlett-2i2', 'MOSC0033', 'Power Supply for Scarlett 2i2'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett 2i2 (Gen3)'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett 2i2 Third Generation'],
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Scarlett 4i4 4th Gen'],
    ['scarlett-solo', 'MOSC0032', 'Focusrite Scarlett 18i20 Gen 4'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V Out of Stock'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V Not In Stock'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony Alpha a9 III'],
    ['canon-r6-iii', '7084C002', 'Canon EOS R5 Mark II'],
    ['nikon-z6-iii', '1890', 'Nikon Z8'],
    [nord, '1500000477627', 'Nord Electro 6 HP'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V with 28-70mm lens kit'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V + 24-70'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V with FE 28–70'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V (Import)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V (Asia)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V (Japan)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V [EU]'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V International Version'],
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
  const valid = ld({ ...item, description: 'Kit: "sku": "other" and braces {} are text' });
  const read = (page: string) => retailerSnapshots('nikon-z6-iii', async () => html(page));
  assert.ok((await read(valid)).some(row => row.priceCents === 17995));
  for (const page of [
    valid.replace('"sku":', '"sku":"kit","sku":'),
    valid.replace('"sku":', '"s\\u006bu":"kit","sku":'),
    valid.replace('"price":', '"price":"4000","price":'),
  ]) {
    assert.ok((await read(page)).every(row => row.priceCents === null && row.stock === 'unknown'));
  }
  const clash = product('1890', { sku: '1890', price: '2384.00', availability: 'https://schema.org/OutOfStock' });
  for (const data of [{ ...item, '@graph': [clash] }, [item, { '@graph': [clash] }]]) {
    const rows = await read(ld(data));
    assert.ok(rows.every(row => row.priceCents === null && row.stock === 'unknown'));
  }
  const unrelated = { ...clash.offers, sku: 'other' };
  assert.ok((await read(ld([item, unrelated]))).some(row => row.priceCents === 17995));
  for (const fields of [
    [product('1890', { itemOffered: clash })],
    [product('1890', { offers: clash.offers })],
    [{ ...item, itemOffered: clash }],
    [product('1890', { itemOffered: { sku: 1890, itemOffered: clash } })],
    [item, clash.offers],
    [item, { ...clash.offers, sku: undefined, itemOffered: { sku: 1890 } }],
    [item, product('kit', { sku: '1890' })],
    [item, { ...product('kit'), '@id': '#camera' }],
    [product('1890', { '@id': '#offer' }), product('kit', { '@id': '#offer', price: '2599' })],
    [item, product('kit', { itemOffered: { '@id': '#camera', sku: 'kit' } })],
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
  const soldOut = '<meta itemprop="name" content="Nord Electro 7 HP Sold Out">';
  assert.equal((await read(soldOut + thomann('EUR'))).stock, 'out_of_stock');
  const inStock = '<meta itemprop="name" content="Nord Electro 7 HP In Stock">';
  for (const data of [inStock + thomann('EUR'), piano(soldOut), piano('', soldOut), name + thomann('EUR'), piano(name), piano('', name),
    piano('<h1 itemprop="name">Nord Electro 7 SW 73</h1>'),
    piano('<span itemprop="name">Nord Electro 7 <b>SW</b> 73</span>')]) {
    const row = await read(data);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous']);
  }
});
