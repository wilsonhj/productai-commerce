import assert from 'node:assert/strict';
import test from 'node:test';
import { products } from '../src/cards.ts';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';
import { html, ld, nord, product, thomann } from './fixtures/retailer-metadata.ts';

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
  assert.deepEqual(rows.map(row => row.exportFrom), [undefined, undefined, undefined, 'DE']);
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

test('a long whitespace run after a negation cannot stall the page reader', async () => {
  const catalog = [{ ...products.find(row => row.id === 'nikon-z6-iii')!,
    targets: [{ url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const] }];
  const description = 'Great camera. Not' + ' '.repeat(1024 * 1024) + 'sold with a lens.';
  const started = performance.now();
  const [row] = await retailerSnapshots('nikon-z6-iii', async () => html(ld({ ...product('1890'), name: 'Nikon Z6 III', description })), catalog);
  assert.ok(performance.now() - started < 1000, `read took ${Math.round(performance.now() - started)} ms`);
  assert.deepEqual([row.priceCents, row.stock], [17995, 'in_stock']);
});

test('a long description full of usage prose is still read in linear time', async () => {
  const catalog = [{ ...products.find(row => row.id === 'nikon-z6-iii')!,
    targets: [{ url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const] }];
  const description = 'Commonly used in studios. ' + 'used in '.repeat(64 * 1024);
  const started = performance.now();
  const [row] = await retailerSnapshots('nikon-z6-iii', async () => html(ld({ ...product('1890'), name: 'Nikon Z6 III', description })), catalog);
  assert.ok(performance.now() - started < 1000, `read took ${Math.round(performance.now() - started)} ms`);
  assert.deepEqual([row.priceCents, row.stock], [17995, 'in_stock']);
});

test('sold-out and discontinued offers report no stock, and in-store-only offers stay manual', async () => {
  const z6 = products.find(row => row.id === 'nikon-z6-iii')!;
  const catalog = [{ ...z6, targets: [{ url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const] }];
  const read = async (availability: string) =>
    (await retailerSnapshots(z6.id, async () => html(ld(product('1890', { availability }))), catalog))[0];
  const forms = (value: string) => ['https://schema.org/', 'http://schema.org/', ''].map(prefix => prefix + value);
  for (const availability of ['OutOfStock', 'SoldOut', 'Discontinued'].flatMap(forms)) {
    const row = await read(availability);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [17995, 'out_of_stock', undefined], availability);
  }
  for (const availability of forms('InStoreOnly')) {
    const row = await read(availability);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], availability);
  }
  const thomannRow = async (availability: string) => (await retailerSnapshots(nord, async url => html(
    new URL(String(url)).hostname === 'www.thomann.de' ? thomann('EUR').replace('https://schema.org/OutOfStock', availability) : '')))
    .find(row => row.merchant === 'thomann.de')!;
  assert.deepEqual([(await thomannRow('https://schema.org/SoldOut')).stock, (await thomannRow('http://schema.org/Discontinued')).stock],
    ['out_of_stock', 'out_of_stock']);
  assert.deepEqual([(await thomannRow('https://schema.org/InStoreOnly')).reason, (await thomannRow('https://schema.org/InStoreOnly')).priceCents],
    ['ambiguous', null]);
});
