import assert from 'node:assert/strict';
import test from 'node:test';
import { products } from '../src/cards.ts';
import { deliverySnapshot, retailerSnapshots } from '../src/retailer-snapshots.ts';
import { html, ld, nord, product, scopedPiano, thomann } from './fixtures/retailer-metadata.ts';

const sony = 'sony-a7-v';
const sku = 'ILCE7M5/B';
const sold = (fields = {}) => product(sku, { availability: 'https://schema.org/OutOfStock', ...fields });
const target = (id: string, host: string) => products.find(row => row.id === id)!.targets
  .find(row => new URL(row.url).hostname === host)!;
const procam = target(sony, 'procam.com');

async function both(page: string, valid: boolean, id = sony, host = 'procam.com') {
  const source = target(id, host);
  assert.ok(source.format !== 'manual');
  const fetchPage: typeof fetch = async url => url === source.url ? html(page) : new Response('', { status: 503 });
  const row = (await retailerSnapshots(id, fetchPage)).find(row => row.url === source.url)!;
  const stock = await deliverySnapshot(id, source.url, source.sku, fetchPage, Date.now);
  if (valid) {
    assert.equal(row.stock, 'out_of_stock');
    assert.equal(stock?.stock, row.stock);
    assert.equal(stock?.priceCents, null);
    assert.equal(stock?.condition, undefined);
  } else {
    assert.deepEqual([row.reason, row.stock, row.priceCents], ['ambiguous', 'unknown', null]);
    assert.equal(stock, undefined);
  }
}

test('all matching representations must describe the same unrestricted delivery sale', async () => {
  for (const relation of ['@graph', '@included', 'mainEntity', 'hasVariant', 'isVariantOf', '@list', '@set']) {
    const wrap = (data: unknown) => ({ [relation]: [data] });
    await both(ld(wrap(sold())), true);
    await both(ld([sold(), wrap(sold())]), true);
    await both(ld([sold(), wrap({ ...sold(), sku: 'other', eligibleRegion: 'CA' })]), true);
    for (const restricted of [
      sold({ availableDeliveryMethod: 'https://schema.org/OnSitePickup' }),
      sold({ eligibleRegion: 'CA' }), sold({ validThrough: '2001-01-01T00:00:00Z' }),
      sold({ availabilityStarts: '2099-01-01T00:00:00Z' }), sold({ validForMemberTier: 'Club' }),
      sold({ priceSpecification: [{ validForMemberTier: 'Club' }] }),
      sold({ itemOffered: { sku, description: 'For parts only. Broken.' } }),
      { ...sold(), name: 'Sony a7 V Members Only' }, { ...sold(), description: 'Pickup only' },
      { ...sold(), name: 'Sony a7 V 7084C002' }, { ...sold(), name: 'Sony a7 V Spare Parts Only' },
      { ...sold(), seller: { name: 'Another shop' } },
    ]) {
      await both(ld([sold(), wrap(restricted)]), false);
      await both(ld(wrap(restricted)) + ld(sold()), false);
    }
  }
});

test('terms can reference one local definition across scripts, without inheriting unrelated restrictions', async () => {
  const ref = { '@id': '#shipping' };
  const offer = ld(sold({ shippingDetails: ref }));
  const local = { '@id': procam.url + '#shipping', '@type': 'OfferShippingDetails', doesNotShip: false };
  await both(offer + ld({ '@graph': [local, { '@id': '#excluded', doesNotShip: true }] }), true);
  for (const extra of [
    '', ld({ ...local, doesNotShip: true }), ld({ ...local, shippingDestination: 'CA' }),
    ld({ ...local, shippingConditions: { doesNotShip: true } }), ld({ ...local, shippingRate: ref }),
    ld([local, { ...ref, doesNotShip: true }]),
  ]) await both(offer + extra, false);
  await both(ld(sold({ shippingDetails: { '@id': 'https://example.net/terms' } })), false);
  await both(ld([sold({ priceSpecification: ref }), { ...ref, validForMemberTier: 'Club' }]), false);
  await both(ld(sold({ description: 'Free shipping for members. No membership required.' })), true);
});

test('the same reviewed aliases and exact identifiers qualify a single delivery read and a catalog read', async () => {
  const glazers = { ...sold(), sku: '32317', name: 'Sony Alpha a7 V', mpn: '27242934061' };
  const canon = '7084C002';
  const pictureline = { ...sold({ sku: canon, name: 'Default Title', gtin12: '013803385540' }),
    sku: canon, name: 'Canon EOS R6 Mark III Body' };
  await both(ld(glazers), true, sony, 'www.glazerscamera.com');
  await both(ld({ ...glazers, mpn: '027242934061' }), false, sony, 'www.glazerscamera.com');
  await both(ld(pictureline), true, 'canon-r6-iii', 'www.pictureline.com');
  await both(ld({ ...pictureline, name: undefined }), false, 'canon-r6-iii', 'www.pictureline.com');
});

test('microdata restrictions belong to the active offer, never to a breadcrumb or template', async () => {
  for (const term of ['<meta itemprop="description" content="Broken">',
    '<meta itemprop="validForMemberTier" content="Club">',
    '<link itemprop="availableDeliveryMethod" href="https://schema.org/OnSitePickup">',
    '<time itemprop="validThrough" datetime="2001-01-01T00:00:00Z"></time>']) {
    await both(thomann('EUR') + term, false, nord, 'www.thomann.de');
    await both(scopedPiano('EUR').replace('<meta itemprop="price"', term + '<meta itemprop="price"'), false, nord, 'www.thomann.de');
    await both('<template>' + term + '</template>' + thomann('EUR'), true, nord, 'www.thomann.de');
  }
});

test('a pinned check reads once and dates delivery eligibility from cache through retrieval', async () => {
  const start = Date.parse('2026-12-19T18:00:00Z');
  const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();
  let now = start;
  let calls = 0;
  const read = (from: number, through: number, url = procam.url, part = sku) => {
    now = start;
    return deliverySnapshot(sony, url, part, async () => {
      calls++;
      now += 1000;
      const page = html(ld(sold({ validFrom: at(from), validThrough: at(through) })));
      page.headers.set('Age', '120');
      return page;
    }, () => now);
  };
  await read(-120, 2, procam.url, 'wrong');
  await read(-120, 2, 'https://example.org/product');
  assert.equal(calls, 0);
  const row = await read(-120, 2);
  assert.equal(calls, 1);
  assert.deepEqual([row?.stock, row?.checkedAt, row?.observedAt], ['out_of_stock', at(0), at(-120)]);
  assert.equal(await read(-119, 2), undefined);
  assert.equal(await read(-120, 1), undefined);
});
