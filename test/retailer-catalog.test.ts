import { germanCondition } from '../src/condition-labels.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { products, type Product } from '../src/cards.ts';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';
import { html, ld, nord, product, scopedPiano, thomann } from './fixtures/retailer-metadata.ts';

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

test('offer and seller links must agree with the reviewed storefront', async () => {
  const target = { url: 'https://www.photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const;
  const catalog: Product[] = [{ ...products.find(row => row.id === 'nikon-z6-iii')!, targets: [target] }];
  let calls = 0;
  const read = async (offer: object) => (await retailerSnapshots('nikon-z6-iii', async url => {
    assert.equal(url, target.url);
    calls++;
    return html(ld(product('1890', offer)));
  }, catalog))[0];
  const accepted = [
    {},
    { url: target.url, seller: { url: 'https://photo.example/' } },
    { url: '/products/z6iii?utm_source=example', seller: { url: { '@id': '/about' } } },
    { url: { '@id': '//PHOTO.EXAMPLE/products/z6iii' } },
    { seller: 'Photo Store' },
    { seller: { name: 'Photo Store' } },
    { seller: { '@type': 'Organization', '@id': '#org', name: 'Photo' } },
    { seller: { '@id': '_:localSeller', url: '/' } },
  ];
  for (const offer of accepted) {
    const row = await read(offer);
    assert.deepEqual([row.priceCents, row.stock, row.url], [17995, 'in_stock', target.url]);
  }
  const rejected = [
    { seller: { '@type': 'Organization', '@id': '#org' } },
    { seller: { '@type': 'Organization', '@id': 'https://photo.example/#org' } },
    { seller: { '@id': '_:localSeller' } },
    { seller: 'https://photo.example/#org' },
    { seller: '//www.photo.example/#org' },
    { seller: '#org' },
    { seller: 'photo.example/#org' },
    { url: '/products/other' },
    { url: 'https://another-seller.example/products/canon-r6-mark-iii' },
    { url: '/products/canon-r6-mark-iii' },
    { url: 'https://www.photo.example.other.example/products/z6iii' },
    { url: 'https://photo.example@other.example/products/z6iii' },
    { url: 'https://other.example@photo.example/products/z6iii' },
    { url: 'https://photo.example:8443/products/z6iii' },
    { seller: { url: 'https://another-seller.example/' } },
    { seller: { '@type': 'Organization', '@id': 'https://another-seller.example/#org' } },
    { seller: { '@id': '//another-seller.example/#org', url: 'https://photo.example/' } },
    { seller: { '@set': [{ '@id': 'https://another-seller.example/#org' }] } },
    { seller: 'https://another-seller.example/#org' },
    { seller: '//another-seller.example/#org' },
    { seller: 'another-seller.example/#org' },
    { seller: 'another-seller.example./#org' },
    { seller: { url: { '@id': 'another-seller.example/#org' } } },
    { seller: [{ name: 'Photo' }, { url: { '@id': '//another-seller.example' } }] },
  ];
  for (const offer of rejected) {
    const row = await read(offer);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], JSON.stringify(offer));
  }
  assert.equal(calls, accepted.length + rejected.length);
});

test('local seller references are checked against linked JSON-LD identities only', async () => {
  const target = { url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const;
  const catalog: Product[] = [{ ...products.find(row => row.id === 'nikon-z6-iii')!, targets: [target] }];
  const offer = product('1890', { seller: { '@id': '#seller' } });
  const foreign = { '@id': '#seller', '@type': 'Organization', url: 'https://another-seller.example/' };
  const own = { ...foreign, url: 'https://photo.example/' };
  const unrelated = { ...foreign, '@id': '#unrelated' };
  const cycle = { ...own, '@list': [{ '@id': '#next' }] };
  const read = async (page: string) => (await retailerSnapshots('nikon-z6-iii', async url => {
    assert.equal(url, target.url);
    return html(page);
  }, catalog))[0];
  for (const graph of [[offer, own, unrelated], [offer, { '@id': '#seller', name: 'Photo Store' }]]) {
    const row = await read(ld({ '@graph': graph }));
    assert.deepEqual([row.priceCents, row.stock], [17995, 'in_stock']);
  }
  for (const page of [
    ld({ '@graph': [offer] }),
    ld({ '@graph': [offer, unrelated] }),
    ld({ '@graph': [offer, cycle, { '@id': '#next', '@set': [{ '@id': '#seller' }] }] }),
    ld({ '@graph': [foreign, offer] }),
    ld(offer) + ld({ '@graph': [foreign] }),
    ld({ '@graph': [offer, own, foreign] }),
    ld({ '@graph': [offer, { ...foreign, '@id': target.url + '#seller' }] }),
    ld({ '@graph': [product('1890', { seller: '#seller' }), foreign] }),
    ld({ '@graph': [offer, cycle, { '@id': '#next', '@set': [{ '@id': '#seller' }], url: foreign.url }] }),
  ]) {
    const row = await read(page);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous']);
  }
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
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V Body Only (No Lens)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V Body Only (Sony E Mount)'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V Body Only, 24-30 fps'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V, no import fees, never used'],
    ['nikon-z6-iii', '1890', 'Nikon Z6 III body only, no lens included'],
    [nord, '1500000477627', 'Nord Electro 7 HP (stand not included)'],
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
    ['scarlett-2i2', 'MOSC0033', 'Focusrite Clarett+ 2Pre'],
    [nord, '1500000477627', 'Nord Stage 4 73'],
    ['nikon-z6-iii', '1890', 'Nikon D850 DSLR body'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony FX3 Cinema Camera'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V - No US warranty'],
    ['sony-a7-v', 'ILCE7M5/B', 'Sony a7 V - currently not available'],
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

test('equivalent JSON-LD IDs cannot define conflicting products, offers or items', async () => {
  const target = { url: 'https://photo.example/products/z6iii', format: 'json-ld', currency: 'USD', sku: '1890' } as const;
  const catalog: Product[] = [{ ...products.find(row => row.id === 'nikon-z6-iii')!, targets: [target] }];
  const read = async (data: unknown) => (await retailerSnapshots('nikon-z6-iii', async url => {
    assert.equal(url, target.url);
    return html(ld(data));
  }, catalog))[0];
  const conflict = { '@type': 'Product', sku: 'kit', name: 'Nikon Z6 III Lens Kit' };
  const badOffer = { '@type': 'Offer', sku: 'kit', price: '1.00', availability: 'https://schema.org/OutOfStock' };
  const definitions = [
    [{ ...product('1890'), '@id': '#identity' }, conflict],
    [product('1890', { '@id': '#identity' }), badOffer],
    [product('1890', { itemOffered: { '@id': '#identity', '@type': 'Product', sku: '1890' } }), conflict],
  ];
  for (const [valid, contradictory] of definitions) {
    for (const id of ['#identity', target.url + '#identity', '/products/z6iii#identity',
      'https://PHOTO.EXAMPLE/products/a/../z6iii#identity']) {
      for (const graph of [[valid, { ...contradictory, '@id': id }], [{ ...contradictory, '@id': id }, valid]]) {
        const row = await read({ '@graph': graph });
        assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], id);
      }
    }
    const graph = [valid, { '@id': target.url + '#identity' }, { ...contradictory, '@id': '/other#identity' }];
    const row = await read({ '@graph': graph });
    assert.deepEqual([row.priceCents, row.stock, row.reason], [17995, 'in_stock', undefined]);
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

const sonySku = 'ILCE7M5/B';
const sonyBody = { ...product(sonySku), name: 'Sony a7 V' };
async function procam(page: string) {
  const rows = await retailerSnapshots('sony-a7-v', async () => html(page));
  const row = rows.find(row => row.merchant === 'procam.com')!;
  return [row.priceCents, row.stock, row.reason];
}

test('the product, offer and item offered must agree with the new camera body', async () => {
  const identity = { brand: { '@type': 'Brand', name: 'Sony' }, mpn: 'ILCE-7M5/B',
    model: { name: 'Sony Alpha 7 V' }, itemCondition: 'https://schema.org/NewCondition' };
  assert.deepEqual(await procam(ld({ ...sonyBody, ...identity })), [17995, 'in_stock', undefined]);
  for (const fields of [
    { name: 'Nikon D850' }, { name: 'Canon EOS 5D Mark IV' }, { name: 'Sony a7 V Japan Import' },
    { brand: 'Nikon' }, { brand: { name: 'Canon' } }, { model: 'Nikon Z6III' }, { mpn: 'ILCE-7M4' },
    { itemCondition: 'https://schema.org/UsedCondition' }, { itemCondition: { '@id': 'https://schema.org/RefurbishedCondition' } },
    { name: 'Sony a7 V (Demo)' }, { name: 'Sony a7 V Refurbished' }, { name: 'Sony a7 V Open Box' },
  ]) {
    for (const item of [{ ...sonyBody, ...fields }, product(sonySku, fields), product(sonySku, { itemOffered: { sku: sonySku, ...fields } })]) {
      assert.deepEqual(await procam(ld([{ '@graph': [item] }])), [null, 'unknown', 'ambiguous'], JSON.stringify(fields));
    }
  }
});

test('a related JSON-LD node may contradict the SKU without being a top-level product', async () => {
  const sold = product(sonySku, { price: '3599', availability: 'https://schema.org/OutOfStock' });
  const other = { ...sold, sku: 'other' };
  const seller = (name: string) => product(sonySku, { seller: { name } });
  for (const node of [
    { '@type': 'WebPage', mainEntity: sold }, { '@type': 'ProductGroup', hasVariant: [sold] },
    { '@included': [{ '@graph': [sold] }] }, { mainEntity: { hasVariant: [sold] } },
    { mainEntity: { ...other, '@id': '#camera' } }, { '@included': [{ ...sold.offers, sku: sonySku }] },
    product(sonySku, { '@included': [sold] }), product('other', { mainEntity: sold }),
    product(sonySku, { itemCondition: 'https://schema.org/UsedCondition' }),
  ]) {
    assert.deepEqual(await procam(ld([{ ...sonyBody, '@id': '#camera' }, node])), [null, 'unknown', 'ambiguous']);
  }
  // Each repeated copy must name this store on its own; copies that agree may write it differently.
  for (const [first, second] of [[{ name: 'PROCAM' }, { name: 'Store B' }], [{ name: 'Store B' }, { name: 'PROCAM' }], [undefined, { name: 'Store B' }]]) {
    for (const key of ['seller', 'offeredBy']) {
      assert.deepEqual(await procam(ld([product(sonySku, { [key]: first }), product(sonySku, { [key]: second })])), [null, 'unknown', 'ambiguous']);
    }
  }
  assert.deepEqual(await procam(ld([seller('Store A'), seller('Store A')])), [null, 'unknown', 'ambiguous']);
  assert.deepEqual(await procam(ld([seller('PROCAM'), seller('PROCAM')])), [17995, 'in_stock', undefined]);
  for (const [first, second] of [
    [undefined, { '@type': 'Organization', name: 'PROCAM' }], ['PROCAM', { name: 'PROCAM' }],
    [{ name: 'PROCAM' }, { '@type': 'Organization', name: 'PROCAM' }], [{ name: 'PROCAM' }, { url: 'https://procam.com/' }],
  ]) {
    for (const key of ['seller', 'offeredBy']) {
      assert.deepEqual(await procam(ld([product(sonySku, { [key]: first }), product(sonySku, { [key]: second })])),
        [17995, 'in_stock', undefined], JSON.stringify([key, first, second]));
    }
  }
  assert.deepEqual(await procam(ld([product(sonySku), product(sonySku, { availability: 'http://schema.org/InStock' })])),
    [17995, 'in_stock', undefined]);
  for (const availability of ['https://schema.org/OutOfStock', 'https://schema.org/InStoreOnly', 'https://schema.org/PreOrder']) {
    assert.deepEqual(await procam(ld([product(sonySku), product(sonySku, { availability })])), [null, 'unknown', 'ambiguous'], availability);
  }
  assert.deepEqual(await procam(ld([{ ...sonyBody, '@id': '#camera' }, { mainEntity: { '@id': '#camera' } }])),
    [17995, 'in_stock', undefined]);
  assert.deepEqual(await procam(ld([sonyBody, { hasVariant: [other] }])), [17995, 'in_stock', undefined]);
});

test('repeated offers must agree even when availability cannot establish stock', async () => {
  const repeated = (first: string, second?: string) =>
    procam(ld([first, second].map(availability => product(sonySku, { availability }))));
  const preorder = 'https://schema.org/PreOrder';
  for (const other of ['https://schema.org/BackOrder', 'https://schema.org/LimitedAvailability', undefined]) {
    assert.deepEqual(await repeated(preorder, other), [null, 'unknown', 'ambiguous']);
  }
  assert.deepEqual(await repeated(preorder, preorder), [17995, 'unknown', undefined]);
  assert.deepEqual(await repeated('SoldOut', 'https://schema.org/OutOfStock'), [17995, 'out_of_stock', undefined]);
  assert.deepEqual(await repeated('in_stock', 'https://schema.org/InStock'), [null, 'unknown', 'ambiguous']);
});

test('inert HTML cannot supply or contradict the active JSON-LD', async () => {
  for (const tag of ['template', 'textarea', 'title', 'style', 'noscript']) {
    const wrap = (body: string) => '<' + tag + '>' + body + '</' + tag + '>';
    const inert = wrap((tag === 'template' ? wrap('') : '') + ld(sonyBody));
    assert.deepEqual(await procam(inert), [null, 'unknown', 'ambiguous'], tag);
    assert.deepEqual(await procam(wrap(ld(product(sonySku, { price: 999 }))) + ld(sonyBody)), [17995, 'in_stock', undefined], tag);
  }
});

test('flat microdata identity and condition can contradict a matching SKU', async () => {
  for (const metadata of ['<meta itemprop="brand" content="Sony">', '<meta itemprop="model" content="Nord Stage 4 73">',
    '<meta itemprop="mpn" content="ILCE-7M4">', '<link itemprop="itemCondition" href="https://schema.org/UsedCondition">']) {
    const row = (await retailerSnapshots(nord, async () => html(metadata + thomann('EUR'))))[2];
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous']);
  }
});

test('a supplied camera name must identify the requested model in new condition', async () => {
  const body = product(sonySku, { price: 899 });
  for (const name of ['Fujifilm X-T5', 'Panasonic Lumix S5 II', 'Sony ZV-E10 II',
    'Sony a7 V (B-Stock)', 'Sony a7 V (Ex-Display)', 'Sony a7 V factory reconditioned', 'Sony a7 V Like New']) {
    for (const data of [{ ...body, name }, { ...body, offers: { ...body.offers, name } },
      { ...body, offers: { ...body.offers, itemOffered: { sku: sonySku, name } } }]) {
      assert.deepEqual(await procam(ld(data)), [null, 'unknown', 'ambiguous'], name);
    }
  }
  for (const name of [undefined, 'ILCE-7M5/B', 'Sony α7 V Body Only (New)', 'Sony a7 V, never used']) {
    assert.deepEqual(await procam(ld({ ...body, name })), [89900, 'in_stock', undefined]);
  }
});

test('a non-scalar SKU or a variant group can contradict a matching camera offer', async () => {
  const body = product(sonySku, { price: 899 });
  const sold = product(sonySku, { price: 3599, availability: 'https://schema.org/OutOfStock' });
  for (const sku of [[sonySku], ['other', sonySku], [{ '@value': sonySku }], { '@set': [sonySku] }]) {
    assert.deepEqual(await procam(ld({ '@graph': [body, { ...sold, sku }] })), [null, 'unknown', 'ambiguous']);
  }
  const variant = (sku: string) => ({ ...body, isVariantOf: { '@type': 'ProductGroup', hasVariant: [{ ...sold, sku }] } });
  assert.deepEqual(await procam(ld(variant(sonySku))), [null, 'unknown', 'ambiguous']);
  assert.deepEqual(await procam(ld(variant('other'))), [89900, 'in_stock', undefined]);
  assert.deepEqual(await procam(ld([body, { ...sold, sku: ['other'] }])), [89900, 'in_stock', undefined]);
});

test('a wrapped variant can contradict stock without supplying a different seller SKU', async () => {
  const body = product(sonySku, { price: 899 });
  const sold = product(sonySku, { price: 3599, availability: 'https://schema.org/OutOfStock' });
  for (const key of ['@set', '@list']) {
    const group = (sku: string) => ({ '@type': 'ProductGroup', hasVariant: { [key]: [{ ...sold, sku }] } });
    assert.deepEqual(await procam(ld([body, group(sonySku)])), [null, 'unknown', 'ambiguous'], key);
    assert.deepEqual(await procam(ld([body, group('other')])), [89900, 'in_stock', undefined], key);
    assert.deepEqual(await procam(ld(product('other', { itemOffered: { [key]: [body] } }))), [null, 'unknown', 'ambiguous']);
  }
});

test('retailer condition and import labels disqualify an otherwise matching body', async () => {
  for (const label of ['Canada', 'Australia', 'Canadian Edition', 'Korean Version', 'Not Brand New', 'Gebraucht', 'B-Ware',
    'Not (New)', 'Not [Brand New]', 'Opened Box', 'Like (New)', 'Floor Model', 'Scratch and Dent', 'OpenBox', 'Australian Import', 'Scratched & Dented',
    'Scratch-n-Dent', 'ExDemo', 'Display Unit', 'Grade A', 'Grade B', 'Very Good Condition', 'Single Owner', 'One-owner']) {
    const name = 'Sony a7 V (' + label + ')';
    assert.deepEqual(await procam(ld({ ...sonyBody, name })), [null, 'unknown', 'ambiguous'], label);
  }
  assert.deepEqual(await procam(ld({ ...sonyBody, name: 'Sony a7 V (No import fees)' })), [17995, 'in_stock', undefined]);
});

test('a product name reads condition labels with the shared condition reader', async () => {
  for (const label of ['Previously Owned', 'Display Item', 'Factory Recertified', '2nd Hand', 'Demonstration Unit', 'Customer Return']) {
    assert.deepEqual(await procam(ld({ ...sonyBody, name: 'Sony a7 V ' + label })), [null, 'unknown', 'ambiguous'], label);
  }
  for (const name of ['Sony a7 V Mirrorless Camera', 'Sony a7 V - New']) {
    assert.deepEqual(await procam(ld({ ...sonyBody, name })), [17995, 'in_stock', undefined], name);
  }
});

test('camera UPC aliases apply only to the reviewed seller, body and product field', async () => {
  for (const [id, merchant, sku, name, mpn] of [
    ['sony-a7-v', 'procam.com', sonySku, 'Sony a7 V', '027242934061'],
    ['canon-r6-iii', 'procam.com', '7084C002', 'Canon EOS R6 Mark III', '013803385540'],
    ['nikon-z6-iii', 'procam.com', '1890', 'Nikon Z6 III', '018208018901'],
    ['sony-a7-v', 'glazerscamera.com', '32317', 'Sony Alpha a7 V', '27242934061'],
  ]) {
    const read = async (data: unknown) => (await retailerSnapshots(id, async () => html(ld(data))))
      .find(row => row.merchant === merchant)!;
    const body = { ...product(sku), name, mpn };
    const copy = { ...body, offers: { ...body.offers, sku, mpn: sku, gtin12: mpn, itemCondition: 'https://schema.org/NewCondition' } };
    const row = await read(merchant === 'procam.com' ? [body, copy] : body);
    assert.deepEqual([row.priceCents, row.stock, row.condition], [17995, 'in_stock', merchant === 'procam.com' ? 'new' : undefined]);
    for (const data of [
      { ...body, mpn: mpn + '1' }, { ...body, sku: mpn }, { ...body, name: undefined },
      { ...body, name: name + ' (Import)' }, { ...body, offers: { ...body.offers, mpn } },
      { ...body, offers: { ...body.offers, gtin12: '012345678905' } },
      { ...body, offers: { ...body.offers, itemCondition: 'UsedCondition' } },
    ]) {
      const result = await read(data);
      assert.deepEqual([result.priceCents, result.stock, result.condition], [null, 'unknown', undefined]);
    }
  }
  const nikon = { ...product('1890'), name: 'Nikon Z6III', mpn: '018208018901' };
  const rows = await retailerSnapshots('nikon-z6-iii', async () => html(ld(nikon)));
  assert.equal(rows.find(row => row.merchant === 'nikonusa.com')?.reason, 'ambiguous');
});

test('Pictureline’s placeholder offer requires the Canon body name, exact offer SKU and UPC', async () => {
  const sku = '7084C002';
  const body = { ...product(sku, { sku, name: 'Default Title', gtin12: '013803385540' }), name: 'Canon EOS R6 Mark III Body' };
  const read = (data: unknown) => retailerSnapshots('canon-r6-iii', async () => html(ld(data)));
  assert.deepEqual((await read(body)).slice(3).map(row => row.priceCents), [null, 17995]);
  for (const data of [
    { ...body, name: 'Canon EOS R6 Mark II' }, { ...body, name: undefined }, { ...body, name: body.name + ' Used' },
    ...[{ name: 'Default Title (Demo)' }, { sku: undefined }, { gtin12: undefined }, { sku: 'kit' }, { gtin12: '027242934061' }]
      .map(fields => ({ ...body, offers: { ...body.offers, ...fields } })),
  ]) assert.ok((await read(data)).every(row => row.priceCents === null && row.stock === 'unknown'));
});

test('Clavia Nord is a reviewed brand on the UK and Thomann targets only', async () => {
  const read = async (brand: string) => retailerSnapshots(nord, async url => {
    const uk = String(url).includes('andertons');
    return html(ld({ ...product(uk ? 'NOR0055' : '1500000477627', { priceCurrency: uk ? 'GBP' : 'USD' }),
      name: 'Nord Electro 7 73HP Stage Piano', brand: { name: brand }, itemCondition: 'NewCondition' }));
  });
  const [us, uk] = await read('Clavia Nord');
  assert.equal(us.reason, 'ambiguous');
  assert.deepEqual([uk.priceCents, uk.condition], [17995, 'new']);
  assert.equal((await read('Clavia Nord Other'))[1].reason, 'ambiguous');
});

test('Thomann accepts one nested Brand with one name, isolated from offer fields', async () => {
  for (const currency of ['EUR', 'USD']) {
    const read = async (text: string) => (await retailerSnapshots(nord, async () => html(text)))[currency === 'EUR' ? 2 : 3];
    const piano = scopedPiano(currency);
    const name = '<meta itemprop="name" content="Clavia Nord">';
    const row = await read(piano);
    assert.deepEqual([row.priceCents, row.stock, row.condition], [224900, 'out_of_stock', undefined]);
    const condition = '<link itemprop="itemCondition" href="https://schema.org/NewCondition">';
    assert.equal((await read(piano.replace('<h1', condition + '<h1'))).condition, 'new');
    for (const text of [
      piano.replace(name, ''), piano.replace(name, name + name), piano.replace(name, name.replace('Clavia Nord', 'Other')),
      piano.replace('/Brand', '/Organization'), piano.replace(name, name + condition),
      piano.replace(name, name + '<meta itemprop="price" content="100">'),
      piano.replace('<h1', '<meta itemprop="brand" content="Nord"><h1'),
      piano.replace('Electro 7 HP', 'Electro 7 SW73'), piano.replace('634971', '634970'),
      piano.replace('<h1', '<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"></div><h1'),
    ]) {
      const invalid = await read(text);
      assert.deepEqual([invalid.priceCents, invalid.stock, invalid.condition], [null, 'unknown', undefined]);
    }
  }
});

test('only a validated product or offer condition can establish new condition', async () => {
  const read = async (data: unknown) => (await retailerSnapshots('nikon-z6-iii', async () => html(ld(data))))[2];
  const itemCondition = { '@id': 'https://schema.org/NewCondition' };
  assert.equal((await read(product('1890', { itemCondition }))).condition, 'new');
  for (const data of [
    { ...product('1890', { isNew: true }), name: 'New Nikon Z6 III' },
    [product('1890'), product('other', { itemCondition })],
    product('1890', { itemOffered: { sku: '1890', itemCondition } }),
  ]) assert.equal((await read(data)).condition, undefined);
  const clash = await read({ ...product('1890', { itemCondition: 'UsedCondition' }), itemCondition });
  assert.deepEqual([clash.condition, clash.priceCents, clash.stock], [undefined, null, 'unknown']);
});

test('a domestic edition can corroborate the HP SKU only at the corresponding storefront', async () => {
  for (const [region, merchant] of [['UK', 'andertons.co.uk'], ['EU', 'thomann.de'], ['US', 'thomannmusic.com']]) {
    const name = 'Nord Electro 7 HP (' + region + ' Version)';
    const rows = await retailerSnapshots(nord, async url => {
      if (String(url).includes('andertons')) return html(ld({ ...product('NOR0055', { priceCurrency: 'GBP' }), name }));
      return html('<meta itemprop="name" content="' + name + '">' + thomann(String(url).includes('thomann.de') ? 'EUR' : 'USD'));
    });
    assert.deepEqual(rows.filter(row => row.priceCents !== null).map(row => row.merchant), [merchant], region);
  }
});

test('an exact HP SKU cannot override a conflicting action or condition in German metadata', async () => {
  for (const label of ['7 SW', '7 73 SW', '7 HP 73 SW', '7SW', '7 HP Gebraucht', '7 HP B-Ware', '7 HP Wie neu']) {
    const name = 'Nord Electro ' + label;
    const page = '<meta itemprop="name" content="' + name + '">' + thomann('EUR');
    const row = (await retailerSnapshots(nord, async () => html(page))).find(row => row.merchant === 'thomann.de')!;
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], name);
  }
});

test('a nested graph under a different offer cannot establish an observation', async () => {
  for (const link of ['mainEntity', '@included', '@graph', 'hasVariant', 'isVariantOf']) {
    const node = { [link]: sonyBody };
    assert.deepEqual(await procam(ld(product('other', node))), [null, 'unknown', 'ambiguous']);
    assert.deepEqual(await procam(ld(product('other', { itemOffered: node }))), [null, 'unknown', 'ambiguous']);
    assert.deepEqual(await procam(ld(product(sonySku, node))), [null, 'unknown', 'ambiguous']);
  }
  assert.deepEqual(await procam(ld({ mainEntity: sonyBody })), [17995, 'in_stock', undefined]);
});

test('isolated microdata scopes cannot supply or contradict seller metadata', async () => {
  const read = async (text: string) => (await retailerSnapshots(nord, async () => html(text)))[2];
  const condition = '<link itemprop="itemCondition" href="https://schema.org/NewCondition">';
  const nested = '<div itemscope itemtype="https://schema.org/Organization">'
    + '<meta itemprop="brand" content="Other"><meta itemprop="sku mpn" content="not-the-sku">' + condition + '</div>';
  const row = await read(scopedPiano('EUR').replace('<h1', nested + '<h1'));
  assert.deepEqual([row.priceCents, row.condition], [224900, undefined]);
  assert.equal((await read(condition + thomann('EUR'))).condition, 'new');
  assert.equal((await read(nested + thomann('EUR'))).condition, undefined);
});

test('page-level condition cannot establish or contradict the condition of a scoped offer', async () => {
  const piano = scopedPiano('EUR');
  const read = async (text: string) => (await retailerSnapshots(nord, async () => html(text)))[2];
  for (const condition of ['NewCondition', 'UsedCondition', 'New&#67;ondition']) {
    const metadata = '<link itemprop="itemCondition" href="https://schema.org/' + condition + '">';
    for (const page of [metadata + piano, piano + metadata,
      piano.replace('<body itemscope itemtype="https://schema.org/WebPage">',
        '<body itemscope itemtype="https://schema.org/WebPage">' + metadata)]) {
      const row = await read(page);
      assert.deepEqual([row.priceCents, row.stock, row.condition], [224900, 'out_of_stock', undefined]);
    }
  }
  const offer = piano.replace('<meta itemprop="priceCurrency"',
    '<link itemprop="itemCondition" href="https://schema.org/NewCondition"><meta itemprop="priceCurrency"');
  assert.equal((await read(offer)).condition, 'new');
});

test('every supplied camera GTIN must agree at the product, offer or item-offered level', async () => {
  const read = async (data: unknown) => (await retailerSnapshots('nikon-z6-iii', async () => html(ld(data))))[2];
  for (const [key, expected, conflicting] of [
    ['gtin', '018208018901', '027242934061'],
    ['gtin', '00018208018901', '00027242934061'],
    ['gtin8', null, '18208019'],
    ['gtin12', '018208018901', '027242934061'],
    ['gtin13', '0018208018901', '0027242934061'],
    ['gtin14', '00018208018901', '00027242934061'],
  ]) {
    const placements = [
      (fields: object) => ({ ...product('1890'), ...fields }),
      (fields: object) => product('1890', fields),
      (fields: object) => product('1890', { itemOffered: { sku: '1890', ...fields } }),
    ];
    for (const place of placements) {
      if (expected) {
        const row = await read(place({ [key]: expected }));
        assert.deepEqual([row.priceCents, row.stock], [17995, 'in_stock'], key);
      }
      for (const value of [conflicting, ['018208018901'], '0182080189010']) {
        const row = await read(place({ gtin12: '018208018901', [key]: value }));
        assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], key);
      }
    }
  }
});

test('GTINs must be well formed and agree even without an expected catalog identifier', async () => {
  const target = { url: 'https://audio.example/products/interface', format: 'json-ld', currency: 'USD', sku: 'SCAR4' } as const;
  const source = products.find(row => row.id === 'scarlett-2i2')!;
  const catalog: Product[] = [{ ...source, targets: [target] }];
  const read = async (data: unknown) => (await retailerSnapshots(source.id, async url => {
    assert.equal(url, target.url);
    return html(ld(data));
  }, catalog))[0];
  const gtin = '018208018901';
  const other = '013803385540';
  for (const data of [
    { ...product('SCAR4', { gtin: other }), gtin },
    { ...product('SCAR4'), gtin, gtin13: '0' + other },
    { ...product('SCAR4', { itemOffered: { sku: 'SCAR4', gtin14: '00' + other } }), gtin },
    product('SCAR4', { gtin: 'wrong' }),
    product('SCAR4', { gtin: '018208018910\n' }),
    product('SCAR4', { gtin12: '0018208018901' }),
    product('SCAR4', { gtin: '018208018902' }),
    product('SCAR4', { gtin: '000000000000' }),
  ]) {
    const row = await read(data);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], JSON.stringify(data));
  }
  for (const data of [product('SCAR4'), product('SCAR4', { gtin }),
    { ...product('SCAR4', { gtin13: '0' + gtin, itemOffered: { sku: 'SCAR4', gtin14: '00' + gtin } }), gtin }]) {
    const row = await read(data);
    assert.deepEqual([row.priceCents, row.stock, row.reason], [17995, 'in_stock', undefined]);
  }
});

test('microdata GTIN agreement covers the matching Product and Offer', async () => {
  const read = async (page: string) => (await retailerSnapshots(nord, async () => html(page)))[2];
  const productGtin = '<meta itemprop="gtin12" content="018208018901">';
  const offerGtin = '<meta itemprop="gtin13" content="0018208018901">';
  const page = scopedPiano('EUR').replace('<h1', productGtin + '<h1')
    .replace('<meta itemprop="priceCurrency"', offerGtin + '<meta itemprop="priceCurrency"');
  const row = await read(page);
  assert.deepEqual([row.priceCents, row.stock], [224900, 'out_of_stock']);
  for (const value of ['0013803385540', '0018208018902', 'wrong']) {
    const held = await read(page.replace('0018208018901', value));
    assert.deepEqual([held.priceCents, held.stock, held.reason], [null, 'unknown', 'ambiguous']);
  }
  const unrelated = await read(offerGtin.replace('0018208018901', 'wrong') + page);
  assert.deepEqual([unrelated.priceCents, unrelated.stock], [224900, 'out_of_stock']);
});

test('the Nikon Z6 III SKU cannot confirm stock or price for a mixed ZR listing', async () => {
  for (const name of ['Nikon Z6 III body plus Nikon ZR', 'Nikon Z6 III body and Z R']) {
    for (const data of [
      { ...product('1890', { availability: 'https://schema.org/OutOfStock' }), name },
      product('1890', { name }),
      product('1890', { itemOffered: { sku: '1890', name } }),
    ]) {
      const row = (await retailerSnapshots('nikon-z6-iii', async () => html(ld(data))))[2];
      assert.deepEqual([row.priceCents, row.stock, row.reason], [null, 'unknown', 'ambiguous'], name);
    }
  }
  const control = (await retailerSnapshots('nikon-z6-iii', async () => html(ld({
    ...product('1890'), name: 'Nikon Z6 III body',
  }))))[2];
  assert.deepEqual([control.priceCents, control.stock], [17995, 'in_stock']);
});

test('an exact SKU cannot price an unrelated instrument or interface', async () => {
  for (const [id, sku, name] of [[nord, '1500000477627', 'Yamaha P-125 Digital Piano'], ['scarlett-2i2', 'MOSC0033', 'Shure SM58 Microphone']]) {
    for (const item of [{ ...product(sku), name }, product(sku, { model: name })]) {
      const rows = await retailerSnapshots(id, async () => html(ld(item)));
      assert.ok(rows.every(row => row.priceCents === null && row.stock === 'unknown'));
    }
  }
  assert.deepEqual(await procam(ld({ ...sonyBody, name: 'Sony ILCE7M5B Interchangeable Lens Camera' })), [17995, 'in_stock', undefined]);
});

test('free returns describe a policy while returned stock describes the product', () => {
  assert.equal(germanCondition.test('30 Tage kostenlose Retoure'), false);
  assert.equal(germanCondition.test('Retourenware'), true);
  assert.equal(germanCondition.test('Retoure'), true);
});
