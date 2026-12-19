import assert from 'node:assert/strict';
import test from 'node:test';
import { products, type Product } from '../src/cards.ts';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';

const html = (text: string) => new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const product = (sku: unknown, extra = {}) => ({
  '@type': 'Product', sku, offers: {
    '@type': 'Offer', price: '179.95', priceCurrency: 'USD', availability: 'https://schema.org/InStock', ...extra,
  },
});
const ld = (data: unknown) => `<script nonce="one" type='application/ld+json'>${JSON.stringify(data)}</script>`;
const nord = 'nord-electro-7-hp';
const thomann = (currency: string) => `
  <meta content="634971" itemprop="sku" />
  <meta itemprop="priceCurrency" content="${currency}">
  <meta itemprop='price' content='2488.5'>
  <link href="https://schema.org/OutOfStock" itemprop="availability">`;

test('only fetch reviewed URLs, keeping manual camera links and unknown cards offline', async () => {
  const urls: string[] = [];
  const get: typeof fetch = async url => {
    urls.push(String(url));
    return html(ld({ '@graph': [product('1890', { price: 1999.95 })] }));
  };
  for (const id of ['unknown', '__proto__', 'https://example.com/', 'sony-a7-v?zip=12345']) {
    assert.deepEqual(await retailerSnapshots(id, get), []);
  }
  for (const id of ['sony-a7-v', 'canon-r6-iii', 'nikon-z6-iii']) {
    const rows = await retailerSnapshots(id, get);
    assert.equal(rows.length, id === 'nikon-z6-iii' ? 4 : 5);
    assert.equal(rows[0].merchant, 'bhphotovideo.com');
    assert.equal(rows[1].merchant, 'adorama.com');
    assert.ok(rows.every(row => row.currency === 'USD' && Number.isFinite(Date.parse(row.checkedAt))));
    for (const row of rows) {
      if (row.merchant === 'nikonusa.com' || (row.merchant === 'procam.com' && id === 'nikon-z6-iii')) assert.equal(row.priceCents, 199995);
      else assert.deepEqual([row.stock, row.priceCents], ['unknown', null]);
    }
  }
  assert.deepEqual(urls.map(url => new URL(url).hostname), [
    'procam.com', 'www.glazerscamera.com', 'procam.com', 'www.pictureline.com', 'www.nikonusa.com', 'procam.com',
  ]);
});

test('Nord sources start in parallel with anonymous GETs and preserve each local currency', async () => {
  const calls: Request[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const ready = Promise.withResolvers<void>();
  const pending = retailerSnapshots(nord, async (url, init) => {
    const request = new Request(url, init);
    calls.push(request);
    signals.push(init?.signal);
    await ready.promise;
    switch (new URL(request.url).hostname) {
      case 'www.guitarcenter.com': return html(ld([product(1500000477627)]));
      case 'www.andertons.co.uk': {
        const piano = product('NOR0055', { priceCurrency: 'GBP', price: '2500' });
        return html(ld({ ...piano, offers: [piano.offers] }));
      }
      case 'www.thomann.de': return html(thomann('EUR'));
      default: return html(thomann('USD'));
    }
  });
  ready.resolve();
  assert.equal(calls.length, 4);
  assert.ok(signals.every(signal => signal instanceof AbortSignal));
  const rows = await pending;
  assert.deepEqual(calls.map(req => req.url), rows.map(row => row.url));
  for (const req of calls) {
    assert.equal(req.method, 'GET');
    assert.equal(req.credentials, 'omit');
    assert.equal(req.redirect, 'error');
    assert.equal(req.body, null);
    assert.deepEqual([...req.headers], [['accept', 'text/html']]);
    assert.match(req.url, /^https:\/\/[^?#@]+$/);
  }
  assert.deepEqual(rows.map(row => [row.merchant, row.currency, row.priceCents, row.stock]), [
    ['guitarcenter.com', 'USD', 17995, 'in_stock'], ['andertons.co.uk', 'GBP', 250000, 'in_stock'],
    ['thomann.de', 'EUR', 248850, 'out_of_stock'], ['thomannmusic.com', 'USD', 248850, 'out_of_stock'],
  ]);
});

test('Thomann prices and stock must belong to the same product and offer as the Nord SKU', async () => {
  const product = (body: string) => `<div itemscope itemtype="https://schema.org/Product">${body}</div>`;
  const offer = (body: string) => `<div itemprop="offers" itemscope itemtype="http://schema.org/Offer">${body}</div>`;
  const sku = '<meta itemprop="sku" content="634971">';
  const price = '<meta itemprop="price" content="9.99"><meta itemprop="priceCurrency" content="EUR">';
  const stock = '<link itemprop="availability" href="https://schema.org/InStock">';
  const observe = async (text: string) => {
    const rows = await retailerSnapshots(nord, async () => html(text));
    return [rows[2].priceCents, rows[2].stock];
  };
  const matching = product(`<div>${sku}</div>${offer(`<div>${price}</div>${stock}`)}`);
  assert.deepEqual(await observe(`<!-- ${matching} --><script>const ad = '${matching}'</script>${matching}`), [999, 'in_stock']);
  assert.deepEqual(await observe(matching.replace('itemprop="sku"', 'itemprop="mpn sku"')), [999, 'in_stock']);
  for (const text of [
    product(sku) + product('<span itemprop="name">Cable</span>' + offer(price + stock)),
    product(sku) + offer(price + stock),
    product(sku + offer(price) + offer(stock)),
    product(sku + offer(price + stock) + offer('')),
    product(sku + offer(price)) + stock,
    product(sku + offer(price + '<div itemscope itemtype="https://schema.org/Service">' + stock + '</div>')),
    product(sku + offer(price + stock + '<meta itemprop="lowPrice price" content="599.99">')),
    product(sku + offer(price + stock + '<meta itemprop="lowPrice&#32;price" content="599.99">')),
    product(sku + offer(price + stock + '<meta itemprop="pr&#105;ce" content="599.99">')),
    product(sku + offer(price + stock + '<link itemprop="availability\thttps://example.org/state" href="https://schema.org/OutOfStock">')),
    product(sku + '<meta itemprop="mpn sku" content="634970">' + offer(price + stock)),
    product(sku + offer(price.replace('itemprop="price"', 'itemprop="price sku"') + stock)),
    product(sku + offer(price + stock) + '<div itemprop="related offers"></div>'),
  ]) {
    assert.deepEqual(await observe(text), [null, 'unknown'], text);
  }
});

test('Scarlett each requires the exact merchant SKU, even on the same host', async () => {
  for (const [id, gc, focusrite] of [['scarlett-2i2', '1500000401653', 'MOSC0033'], ['scarlett-solo', '1500000401654', 'MOSC0032']]) {
    const rows = await retailerSnapshots(id, async url => html(ld([
      product('other', { price: '1' }), product(String(url).includes('guitarcenter.com') ? gc : focusrite),
    ])));
    assert.deepEqual(rows.map(row => row.priceCents), [17995, 17995]);
  }
});

test('reject unrelated products, duplicate quotes, mismatched currencies and ambiguous structured data', async () => {
  const p = product('1890');
  const matching = ld(product('1890', { itemOffered: { '@type': 'Product', sku: 1890 } }));
  const camera = await retailerSnapshots('nikon-z6-iii', async () => html(matching));
  assert.equal(camera.find(row => row.merchant === 'nikonusa.com')?.priceCents, 17995);
  for (const text of [
    ld(product('18900')), ld(product(['1890'])), ld(product('1890', { priceCurrency: 'CAD' })),
    ld(product('1890', { sku: '1891' })), ld(product('1890', { '@type': 'AggregateOffer' })),
    ld(product('1890', { itemOffered: { '@type': 'Product', sku: '1891' } })),
    ld(product('1890', { itemOffered: { '@type': 'Service', sku: '1890' } })),
    ld(product('1890', { itemOffered: [{ sku: '1890' }, { sku: '1891' }] })),
    ld({ ...p, offers: [p.offers, p.offers] }), ld(p) + ld(product('1890', { price: '2000' })), `<!-- ${ld(p)} -->`, '<script type="application/ld+json">{bad}</script>',
  ]) {
    const rows = await retailerSnapshots('nikon-z6-iii', async () => html(text));
    assert.ok(rows.every(row => row.priceCents === null && row.stock === 'unknown'));
  }
  for (const text of [
    thomann('GBP'), thomann('EUR').replace('634971', '634970'), thomann('EUR') + '<meta itemprop="price" content="100">',
    thomann('USD') + '<meta itemprop="sku" content="634971">', ld(product('634971')),
  ]) {
    const rows = await retailerSnapshots(nord, async () => html(text));
    assert.ok(rows.every(row => row.priceCents === null && row.stock === 'unknown'));
  }
});

test('invalid amounts and unrecognized availability never become a price or stock claim', async () => {
  for (const price of [0, -10, '0.00', '99.999', '$500', '10/mo', ['200'], '1e3', '1,200.00']) {
    const rows = await retailerSnapshots('nikon-z6-iii', async () => html(ld(product('1890', {
      price, availability: 'https://schema.org/PreOrder',
    }))));
    assert.deepEqual([rows[2].priceCents, rows[2].stock], [null, 'unknown']);
  }
});

test('transport errors and oversized streams leave the other seller usable and never expose raw HTML', async () => {
  for (const failure of [
    () => Response.redirect('https://other.example/'),
    () => new Response('private raw response', { status: 403 }),
    () => { throw new Error('private network error'); },
    () => html(ld(product('1500000401653')) + 'x'.repeat(4 * 1024 * 1024)),
  ]) {
    let calls = 0;
    const rows = await retailerSnapshots('scarlett-2i2', async () => ++calls === 1 ? failure() : html(ld(product('MOSC0033'))));
    assert.equal(calls, 2);
    assert.deepEqual(rows.map(row => row.priceCents), [null, 17995]);
    assert.doesNotMatch(JSON.stringify(rows), /private|application\/ld\+json/);
  }
});

test('ignore broken unrelated metadata and recognize either schema.org identifier', async () => {
  const broken = '<script type="application/ld+json">{bad}</script>';
  for (const availability of ['http://schema.org/InStock', 'https://schema.org/InStock']) {
    const rows = await retailerSnapshots(nord, async () => html(broken + ld(product('1500000477627', { availability }))));
    assert.deepEqual([rows[0].priceCents, rows[0].stock], [17995, 'in_stock']);
  }
});

test('camera sellers require the body SKU and repeated single offers must agree on all displayed facts', async () => {
  for (const [id, body, second] of [['sony-a7-v', 'ILCE7M5/B', '32317'], ['canon-r6-iii', '7084C002', '7084C002']]) {
    const rows = await retailerSnapshots(id, async url => html(String(url).includes('procam.com')
      ? ld(product(body, { price: '2599.00' })) + ld(product(body, { sku: body, price: 2599 }))
      : ld(product(second))));
    assert.deepEqual(rows.slice(3).map(r => r.priceCents), [259900, 17995]);
    const first = ld(product(body));
    for (const extra of [{ price: 10 }, { sku: 'kit' }, { priceCurrency: 'CAD' }, { availability: 'https://schema.org/OutOfStock' }]) {
      const mixed = await retailerSnapshots(id, async () => html(first + ld(product(body, extra))));
      assert.ok(mixed.every(r => r.priceCents === null && r.stock === 'unknown'));
    }
    const kit = await retailerSnapshots(id, async () => html(ld(product(body + '-KIT'))));
    assert.ok(kit.every(r => r.priceCents === null));
  }
});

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
