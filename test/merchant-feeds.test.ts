import assert from 'node:assert/strict';
import test from 'node:test';
import { merchantFeedSnapshots, merchantFeedTargets, type FeedItem } from '../src/merchant-feeds.ts';
import { connect, context, item } from './fixtures/case-server.ts';
import { html, ld, product, scopedPiano } from './fixtures/retailer-metadata.ts';

const us = { condition: 'new', market: 'US', currency: 'USD' };
const sony = { ...us, name: 'Sony A7 V', variant: 'body only', partNumber: 'ILCE-7M5/B' };
const nord = { ...us, name: 'Nord Electro 7 HP' };
const german = { ...nord, market: 'DE', currency: 'EUR' };
const m6 = { ...us, name: 'MacBook Pro M6', variant: '24GB 1TB', partNumber: 'MHWX4LL/A' };
const m5 = { ...m6, name: 'Apple MacBook Pro 14.2-inch M5 Pro', partNumber: 'MGDN4LL/A' };

test('preview and read agree on the approved domestic targets and never send shopper data', async () => {
  for (const [request, count] of [[sony, 2], [nord, 1], [german, 1], [m6, 1], [m5, 1]] as const) {
    const targets = merchantFeedTargets(request);
    assert.equal(targets.length, count);
    const calls: unknown[] = [];
    const rows = await merchantFeedSnapshots({ ...request, url: 'https://other.example/item' } as FeedItem, async (url, init) => {
      calls.push([url, init?.method, init?.credentials, init?.redirect, init?.body, init?.headers]);
      return html('');
    });
    assert.deepEqual(calls, targets.map(t => [t.url, 'GET', 'omit', 'error', undefined, { Accept: 'text/html' }]));
    assert.deepEqual(rows.map(r => r.url), targets.map(t => t.url));
    assert.ok(rows.every(r => r.reason === 'ambiguous'));
  }
  let calls = 0;
  for (const request of [
    { ...sony, variant: 'レンズキット' }, { ...sony, variant: '日本仕様' }, { ...nord, variant: '中古' },
    { ...sony, name: 'Sony A7 IV' }, { ...sony, variant: 'kit' }, { ...sony, market: 'CA' },
    { ...nord, name: 'Nord Electro 7 73' }, { ...nord, currency: 'EUR' }, { ...nord, condition: 'used' },
    { ...m6, partNumber: undefined }, { ...m6, partNumber: m5.partNumber }, { ...m6, currency: 'GBP' },
    { ...m5, variant: '48GB 1TB' }, { ...m6, variant: '24GB 2TB' }, { ...m6, variant: 'space black' },
    { ...m6, name: '16-inch MacBook Pro M6' }, { ...m5, name: 'MacBook Pro M5 Max' },
    { ...m5, name: 'https://other.example/item' },
  ]) {
    assert.deepEqual(merchantFeedTargets(request), []);
    assert.deepEqual(await merchantFeedSnapshots(request, async () => { calls++; return html(''); }), []);
  }
  assert.equal(calls, 0);
});

function laptop(request: typeof m5) {
  const [{ url, sku }] = merchantFeedTargets(request);
  const site = new URL(url).origin + '/';
  const org = { '@id': site + '#organization', '@type': 'Organization', name: 'Abt Electronics', url: site };
  const [chip, cores, gpu, gtin13] = request === m6
    ? ['M6', 12, 12, '0195951082172'] : ['M5 Pro', 15, 16, '0195950717266'];
  const additionalProperty = Object.entries({ 'Processor Core': cores, 'Processor Model': 'Apple ' + chip,
    'System Memory (RAM)': '24GB', 'Storage Size': '1TB', 'Screen Size': 14.2, Color: 'Silver' })
    .map(([name, value]) => ({ name, value }));
  const data = {
    ...product(sku, { url, itemCondition: 'https://schema.org/NewCondition', seller: { '@id': org['@id'] } }),
    name: `Apple MacBook Pro Laptop 14.2-Inch ${chip} Chip ${cores}-Core CPU ${gpu}-Core GPU 24GB RAM 1TB SSD in Silver - ${sku}`,
    color: 'Silver', url, mpn: sku, model: sku, gtin13, brand: { name: 'Apple' }, additionalProperty,
  };
  return { org, data };
}

test('Abt requires a single corroborated configuration, organization and unrestricted new offer', async () => {
  for (const request of [m5, m6]) {
    const { org, data } = laptop(request);
    const read = async (fields = {}, offer = {}, seller = {}) => (await merchantFeedSnapshots(request, async () =>
      html(ld({ ...data, ...fields, offers: { ...data.offers, ...offer } }) + ld(org) + ld({ ...org, logo: '/brand', ...seller }))))[0];
    const row = await read();
    assert.deepEqual([row.priceCents, row.stock, row.condition], [17995, 'in_stock', 'new']);
    for (const fields of [
      { name: data.name.replace('24GB', '48GB') }, { model: 'Other' }, { color: 'Black' },
      { gtin13: '0000000000000' }, { mpn: 'Other' }, { brand: { name: 'Other' } },
      { additionalProperty: data.additionalProperty.slice(1) },
      { additionalProperty: [...data.additionalProperty, { name: 'System Memory (RAM)', value: '16GB' }] },
    ]) assert.equal((await read(fields)).reason, 'ambiguous');
    for (const offer of [
      { itemCondition: 'UsedCondition' }, { itemCondition: undefined }, { priceCurrency: 'CAD' },
      { url: 'https://other.example/item' }, { priceSpecification: { priceType: 'Subscription' } },
      { eligibleQuantity: { value: 2 } }, { validForMemberTier: 'Club' }, { seller: undefined },
      { unitCode: 'MON' }, { referenceQuantity: { value: 4 } }, { billingDuration: 'P1M' },
    ]) assert.equal((await read({}, offer)).reason, 'ambiguous');
    assert.equal((await read({}, {}, { name: 'Third party' })).reason, 'ambiguous');
    assert.equal((await read({}, { priceValidUntil: '2020-01-01' })).priceCents, null);
  }
});

test('Guitar Center shipping policy must cover the whole reviewed market', async () => {
  const [{ sku }] = merchantFeedTargets(nord);
  const ref = { '@id': '#shipping' };
  const read = async (region = {}, terms = {}) => (await merchantFeedSnapshots(nord, async () =>
    html(ld(product(sku, { shippingDetails: ref })) + ld({
      ...ref, '@type': 'OfferShippingDetails', ...terms,
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US', ...region },
    }))))[0];
  assert.equal((await read()).stock, 'in_stock');
  for (const region of [{ addressCountry: 'CA' }, { addressRegion: 'CA' }, { postalCode: '00000' }, { '@id': '#restricted' }]) {
    assert.equal((await read(region)).reason, 'ambiguous');
  }
  assert.equal((await read({}, { doesNotShip: true })).reason, 'ambiguous');
});

test('Thomann checks the complete nested description and retains sold-out stock', async () => {
  const read = async (content: string) => (await merchantFeedSnapshots(german, async () => html(
    scopedPiano('EUR').replace('<meta itemprop="sku"', '<div itemprop="description"><ul><li>' + content
      + '</li></ul></div><meta itemprop="sku"'))))[0];
  const row = await read('<span>73&nbsp;keys</span> (<a href="/stand">stand</a - nicht im Lieferumfang enthalten)');
  assert.deepEqual([row.currency, row.priceCents, row.stock], ['EUR', 224900, 'out_of_stock']);
  for (const reason of ['Nur Abholung', 'Nur Selbstabholung', 'Nur für Mitglieder', 'Kein Versand',
    'Ausschließlich Abholung', 'Mitgliederpreis', '<span>Gebraucht</span>', '<span>Pick</span>up only', 'Use&#100;', '<p>Broken</p>',
    '<span itemprop="price">22</span>', '<span>Missing close', '<span>Used</span>']) {
    assert.equal((await read(reason)).reason, 'ambiguous');
  }
});

test('Sony seller aliases and usage prose preserve independent price expiry and condition checks', async () => {
  const [first, second] = merchantFeedTargets(sony);
  const read = (description: string) => merchantFeedSnapshots(sony, async url =>
    html(url === first.url ? ld([product(first.sku), product(first.sku, { priceValidUntil: '2020-01-01' })])
      : ld({ ...product(second.sku, { seller: { name: 'Glazer&#39;s Camera' } }), description })));
  const rows = await read('This feature is best used when shooting action.');
  assert.deepEqual(rows.map(r => [r.priceCents, r.stock]), [[null, 'in_stock'], [17995, 'in_stock']]);
  assert.equal((await read('This feature is best used when shooting action. Used by one owner.'))[1].reason, 'ambiguous');
});

test('a case can opt in to the same MacBook feed without creating a ranked path', async t => {
  const reads: string[] = [];
  const { client, call } = await connect(undefined, undefined, undefined, {
    offers: { find: async () => [] }, snapshots: async id => { reads.push(id); return []; },
  });
  t.after(() => client.close());
  const { caseId } = (await call('case_open', { item: {
    ...item, name: m6.name, mpn: m6.partNumber, variant: { condition: 'new', configuration: '24GB 1TB' },
  }, context })).data;
  await call('case_find_offers', { caseId });
  assert.equal(reads.length, 0);
  const result = await call('case_find_offers', { caseId, checkRetailers: true });
  assert.equal(result.data.retailerStatus, 'checked');
  assert.deepEqual(reads, ['abt-mhwx4lla']);
  assert.deepEqual((await call('case_compare', { caseId })).data.ranked, []);
});

test('the first applicable deadline follows a live offer into browser discovery', async () => {
  const [{ sku }] = merchantFeedTargets(nord);
  const sooner = new Date(Date.now() + 90_000).toISOString();
  const later = new Date(Date.now() + 180_000).toISOString();
  for (const terms of [
    { availabilityEnds: sooner, validThrough: later },
    { validThrough: sooner, priceValidUntil: later },
    { priceSpecification: { priceValidUntil: sooner }, availabilityEnds: later },
  ]) {
    const [listing] = await merchantFeedSnapshots(nord, async () => html(ld(product(sku, terms))));
    assert.equal(listing.stock, 'in_stock');
    assert.equal(listing.expiresAt, sooner);
  }
});
