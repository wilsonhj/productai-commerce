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

test('descriptions distinguish restricted sales from ordinary product and shipping copy', async () => {
  for (const description of [
    'Used camera only', 'Condition: Used', 'Condition: Refurbished', 'Open box unit', 'Rental only',
    'Imported unit', 'Kit with 24-70 mm lens', 'Lens kit', 'Body bundled with a tripod',
    'Shipping unavailable', 'Not available for shipping', 'In-store purchase only', 'No home delivery',
    'In-store pickup required', 'Local pickup required', 'Must pick up at store', 'Must collect in person',
    'For in-store use only', 'We do not ship this item', 'Not eligible for shipping',
    'This item cannot be delivered', 'Ships to Canada only', 'Sony a7 IV body only',
    'Only available for pickup', 'Available only for in-store pickup', 'Pickup is mandatory',
    'Available only in store', 'Only available in-store', 'In store purchases only',
    'Shipping is not offered', 'Shipping not supported', 'Not shippable', 'We do not deliver this item',
    'Includes a 28-70mm kit lens', 'Includes the FE 28-70mm lens',
    'Includes FE 28-70mm lens', 'Sony a7 V with lens', 'Body + lens',
  ]) {
    await both(ld(sold({ description })), false);
    await both(ld({ ...sold(), description }), false);
    await both(ld(sold({ itemOffered: { sku, description } })), false);
  }
  for (const description of [
    'Can be used with tripods', 'Demo video: how to attach a lens', 'Body only. No lens included.',
    'No shipping restrictions', 'No shipping delays', 'Pickup preferred. Shipping also available.',
    'Free shipping. No pickup required.', 'No delivery charge', 'Includes the lens cap',
    'Does not include a 28-70mm kit lens',
    'No shipping charges. Store pickup also available.', 'New in box. Never used.',
    'Body only. Lens sold separately.', 'Can be used with a lens adapter.', 'Sony a7 V body only',
    'Pickup not required. Ships to Canada and the US.', 'No in-store pickup required.', 'Can be used with lens',
  ]) await both(ld(sold({ description })), true);
});

test('description prose disqualifies a listing only through a clear statement about the unit', async () => {
  for (const description of [
    'The same autofocus system used in the flagship Alpha 1 II.', 'Commonly used in studios and on location.',
    'One of the most widely used full-frame bodies among wedding shooters.', 'The most used audio interface in the world.',
    'As is typical for the Alpha line, the grip is deep and comfortable.',
    'Protects against damaged highlights with 15 stops of dynamic range.', 'Our one-year warranty covers defective units.',
    'Includes the Hitmaker Expansion software bundle.', 'A new standard for hybrid shooters. Not new to video? You will feel at home.',
    'Comes with a plug-in bundle and bundled software.',
    'Includes Sony USA warranty. This is not a grey market import.',
  ]) await both(ld(sold({ description })), true);
  for (const description of [
    'Used in 3 weddings.', 'Sold as is.', 'As-is condition.', 'Damaged box.', 'Box damaged in transit.', 'Defective unit.',
    'This unit is defective.', 'Bundle includes a bag and two batteries.', 'This bundle adds a 64GB card.', 'Camera bundle with a bag.',
    'Not new.', 'Not brand new: opened once.', 'This is a grey market import.',
    'Camera with a damaged screen.', 'Cosmetically damaged body.', 'Sold with a cracked LCD and a broken battery door.',
    'This camera was used daily.', 'Used in a studio for two years.', 'Lightly used in a home studio.', 'It was used at weddings for six months.',
    'Sold as a camera and lens bundle.', 'Camera and lens bundle.', 'Holiday bundle with a spare battery.', 'Bundled: charger and strap.',
  ]) await both(ld(sold({ description })), false);
});

test('generic usage prose cannot mask counted outings or a statement of prior use', async () => {
  for (const description of [
    'Used in 12 weddings.', 'Used in twelve weddings.', 'One year old. Used in production.', 'Condition: Used in studio only.', 'Used daily for six months.', 'Previously used in a studio.', 'This unit was used daily.',
    'Commonly used in studios. Previously used at home.',
  ]) await both(ld(sold({ description })), false);
  for (const description of ['Used in studios.', 'Never previously used in a studio.', 'Can be used in 12 modes.']) {
    await both(ld(sold({ description })), true);
  }
});

test('damage to the offered unit or an included part is distinct from warranty coverage', async () => {
  for (const description of [
    'Camera with a damaged screen.', 'Screen is cracked.', 'Sold with a defective sensor.', 'Includes a broken lens.',
  ]) await both(ld(sold({ description })), false);
  await both(ld(sold({ description: 'Warranty covers units with a damaged screen.' })), true);
});

test('physical kits and bundles contradict the body SKU even without an itemized list', async () => {
  for (const description of ['Sony a7 V 2-lens bundle.', 'Camera kit.', 'Sony a7 V accessory bundle.',
    'Bundled with a lens and software.', 'Sony a7 V with a 28-70mm lens.', 'Sony a7 V + 28–70mm lens.']) {
    await both(ld(sold({ description })), false);
  }
  for (const description of ['This software bundle includes editing tools.', 'Bundled with editing software.',
    'Can be used with a 28-70mm lens.', 'Compatible with a 28-70mm lens.']) {
    await both(ld(sold({ description })), true);
  }
});

test('contracted shipping refusals and destination limits do not establish delivery stock', async () => {
  for (const description of [
    "We don't ship this item.", 'We don’t ship this item.', "This item can't be shipped.",
    'This item can’t be shipped.', 'We can’t deliver this item.', "This item doesn't ship.",
    'We won’t deliver this item.', 'Shipping isn’t offered.', 'We only ship to California.',
    'We ship only to California.', 'We ship to California only.', 'We only deliver to California.',
    'We deliver only to California.', 'We deliver to New York only.', 'Ships only within California.',
    'We deliver within New York only.', 'We only deliver within California.',
  ]) await both(ld(sold({ description })), false);
  for (const description of [
    'No shipping fees.', 'We deliver to New York.', 'We ship to California and Oregon.',
    'We don’t charge for shipping.', 'We not only ship to California but also deliver nationwide.',
  ]) await both(ld(sold({ description })), true);
});

test('a shipping destination equal to the storefront market is not a restriction, while a foreign or partial one is', async () => {
  const ship = (shippingDestination: unknown, type: object = { '@type': 'OfferShippingDetails' }) =>
    ld(sold({ shippingDetails: { ...type, shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'USD' }, shippingDestination } }));
  const region = (addressCountry: unknown, extra = {}) => ({ '@type': 'DefinedRegion', addressCountry, ...extra });
  for (const page of [
    ship(region('US')), ship(region('US'), {}), ship({ addressCountry: 'US' }), ship(region('us')), ship([region('US')]),
    ship(region({ '@type': 'Country', name: 'US' })), ship([region('US'), region('CA')]),
  ]) await both(page, true);
  for (const page of [
    ship(region('CA')), ship([region('CA')]), ship(region('US', { addressRegion: 'CA' })), ship(region('US', { postalCode: '00000' })),
    ship([region('US', { addressRegion: 'CA' })]), ship(region({ '@type': 'Country', name: 'CA' })), ship(region(['US'])),
    ship({ '@id': '#us', addressCountry: 'US' }), ship(region('US'), { '@type': 'ShippingRateSettings' }), ship([]),
    ld(sold({ shippingDestination: region('US') })),
  ]) await both(page, false);
});

test('alternative shipping details can cover the same market without overriding restrictions', async () => {
  const shipping = (addressCountry: string, region = {}) => ({
    '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry, ...region },
  });
  const us = shipping('US');
  const ca = shipping('CA');
  const ref = { '@id': '#domestic' };
  await both(ld(sold({ shippingDetails: [us, ca] })), true);
  await both(ld([sold({ shippingDetails: [ca, ref] }), { ...ref, ...us }]), true);
  for (const shippingDetails of [
    [ca, shipping('GB')], [ca, shipping('US', { addressRegion: 'CA' })],
    [us, shipping('US', { postalCode: '00000' })], [us, { ...ca, doesNotShip: true }],
    [us, { ...ca, shippingConditions: { doesNotShip: true } }], [us, ref],
  ]) await both(ld(sold({ shippingDetails })), false);
  // Coverage belongs to one offer. A second copy cannot supply its missing destination.
  await both(ld([sold({ shippingDetails: us }), sold({ shippingDetails: ca })]), false);
});

test('a second definition anywhere in the page cannot change the seller or attached offer', async () => {
  const seller = new URL(procam.url).origin + '/';
  const listing = ld(sold({ seller, '@id': '#stock' }));
  const shop = { '@id': seller, '@type': 'Organization', name: 'PROCAM', url: seller };
  await both(listing, true);
  await both(listing + ld(shop), true);
  await both(listing + ld({ ...shop, name: 'Another seller' }), false);
  await both(listing + ld([shop, { ...shop, url: 'https://other.example/' }]), false);
  const about = (fields: object) => ld({ '@type': 'WebPage', about: { '@id': procam.url + '#stock', ...fields } });
  await both(listing + about({}), true);
  await both(listing + about({ '@id': '#other', seller: 'Another seller' }), true);
  for (const conflict of [
    { availableDeliveryMethod: 'OnSitePickup' }, { seller: 'https://other.example/' },
    { shippingDetails: { doesNotShip: true } },
  ]) await both(listing + about(conflict), false);
});

test('an explicit transaction and either seller field must describe a sale by this store', async () => {
  const prefix = 'http://purl.org/goodrelations/v1#';
  const offeredBy = { '@id': '#shop' };
  const shop = { ...offeredBy, name: 'PROCAM' };
  await both(ld([sold({ offeredBy, businessFunction: prefix + 'Sell' }), shop]), true);
  await both(ld(sold({ businessFunction: { '@id': prefix + 'Sell' } })), true);
  for (const businessFunction of [prefix + 'LeaseOut', { '@id': prefix + 'Repair' }, ['Sell', 'LeaseOut']]) {
    await both(ld(sold({ businessFunction })), false);
  }
  await both(ld(sold({ seller: 'PROCAM', offeredBy: { name: 'Another seller' } })), false);
  await both(ld([sold({ offeredBy }), { ...shop, url: 'https://other.example/' }]), false);
  await both(ld(sold({ url: procam.url + '?condition=used' })), false);
});

test('linked brand and opaque offer identifiers cannot hide conflicting definitions', async () => {
  const brand = { '@id': '#brand', name: 'Sony' };
  const id = 'https://other.example/#stock';
  const page = ld(sold({ brand, '@id': id }));
  await both(page, true);
  await both(page + ld({ about: { ...brand, name: 'Canon' } }), false);
  await both(page + ld({ about: { '@id': id, doesNotShip: true } }), false);
});

test('model identifiers must agree even when the model name matches', async () => {
  const model = { name: 'Sony a7 V', mpn: sku, brand: 'Sony', gtin12: '027242934061' };
  await both(ld(sold({ model })), true);
  for (const conflict of [{ mpn: 'ILCE7M4/B' }, { brand: 'Canon' }, { gtin12: '013803385540' }, { sku: 'other' }]) {
    await both(ld(sold({ model: { ...model, ...conflict } })), false);
  }
});

test('expired or invalid price dates withhold the amount without changing independent stock', async () => {
  for (const priceValidUntil of ['2000-01-01', '2099-02-31', '2099-01-01']) {
    const ref = { '@id': '#price' };
    for (const page of [
      ld(sold({ priceValidUntil })), ld(sold({ priceSpecification: { priceValidUntil } })),
      ld([sold({ priceSpecification: ref }), { ...ref, priceComponent: { priceValidUntil } }]),
    ]) {
      const rows = await retailerSnapshots(sony, async () => html(page));
      const row = rows.find(row => row.url === procam.url)!;
      assert.equal(row.stock, 'out_of_stock');
      assert.equal(row.priceCents, priceValidUntil === '2099-01-01' ? 17995 : null);
    }
  }
});

test('seller descriptions can disqualify a new offer or its advertised price', async () => {
  for (const description of ['Used by single owner.', 'With an eligible trade of your old device.']) {
    await both(ld(sold({ description })), false);
  }
  await both(ld(sold({ description: 'This model is used by professional photographers.' })), true);
});

test('terms can reference one local definition across scripts, without inheriting unrelated restrictions', async () => {
  const ref = { '@id': '#shipping' };
  const offer = ld(sold({ shippingDetails: ref }));
  const local = { '@id': procam.url + '#shipping', '@type': 'OfferShippingDetails', doesNotShip: false };
  await both(offer + ld({ '@graph': [local, { '@id': '#excluded', doesNotShip: true }] }), true);
  for (const extra of [
    ld({ about: { ...local, description: 'Available only for in-store pickup' } }),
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
  await both(thomann('EUR') + '<link itemprop="businessFunction" href="http://purl.org/goodrelations/v1#Sell">', true, nord, 'www.thomann.de');
  for (const term of ['<meta itemprop="description" content="Broken">',
    '<meta itemprop="description" content="Condition: Used">',
    '<meta itemprop="offeredBy" content="Other shop">',
    '<link itemprop="businessFunction" href="http://purl.org/goodrelations/v1#LeaseOut">',
    '<meta itemprop="description" content="Not available for shipping">',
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
