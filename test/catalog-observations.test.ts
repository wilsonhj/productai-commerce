import assert from 'node:assert/strict';
import test from 'node:test';
import type { StorefrontScope } from '../src/retailer-snapshots.ts';
import type { RetailerSnapshot } from '../src/contract.ts';
import { connect, context, item } from './fixtures/case-server.ts';

const sony = { ...item, name: 'Sony a7 V body only', mpn: 'ILCE-7M5' };
const nord = { ...item, name: 'Nord Electro 7 73 HP', mpn: undefined };
const seller = { merchant: 'Demo', url: 'https://seller.example/model', stock: 'out_of_stock' as const,
  checkedAt: '2026-12-01T18:20:00Z', priceCents: 12345 };

test('seller checks require opt-in, stay separate from search and create no ranked path', async t => {
  const reads: [string, StorefrontScope][] = [];
  const { client, call } = await connect(undefined, undefined, undefined, {
    offers: { find: async () => [] },
    snapshots: async (id, markets) => {
      reads.push([id, markets]);
      return [{ ...seller, currency: 'USD' }, { ...seller, currency: 'EUR' }, { ...seller, currency: 'USD', priceCents: null }];
    },
  });
  t.after(() => client.close());
  for (const [product, country, currency] of [[sony, 'US', 'USD'], [nord, 'DE', 'EUR']] as const) {
    const { caseId } = (await call('case_open', { item: product, context: { ...context, currency, destination: { country } } })).data;
    const before = reads.length;
    assert.equal((await call('case_find_offers', { caseId })).data.retailerObservations, undefined);
    assert.equal(reads.length, before);
    const { data } = await call('case_find_offers', { caseId, checkRetailers: true });
    assert.deepEqual(data.leads, []);
    assert.deepEqual(data.retailerObservations, [{ ...seller, currency }]);
    assert.deepEqual((await call('case_compare', { caseId })).data.ranked, []);
  }
  assert.deepEqual(reads, [
    ['sony-a7-v', { countries: ['US'], includeExports: false }],
    ['nord-electro-7-hp', { countries: ['DE'], includeExports: false }],
  ]);
});

test('unrelated models, conflicting parts, variants and private queries cannot initiate seller checks', async t => {
  let reads = 0;
  const { client, call } = await connect(undefined, undefined, undefined, {
    offers: { find: async () => [] }, snapshots: async () => { reads++; return []; },
  });
  t.after(() => client.close());
  for (const product of [item, { ...sony, mpn: 'ILCE-7M4' }, { ...sony, name: 'Sony A7V kit' },
    { ...nord, name: 'Nord Electro 7 73' }, { ...nord, variant: { condition: 'used' } },
    { ...sony, variant: { condition: 'new', configuration: 'kit' } }, { ...sony, name: 'Sony A7V 90210' }]) {
    const { caseId } = (await call('case_open', { item: product,
      context: { ...context, destination: { country: 'US', postalCode: '90210' } } })).data;
    const result = await call('case_find_offers', { caseId, checkRetailers: true });
    if (product.name.includes('90210')) assert.ok(result.isError);
    else assert.deepEqual(result.data.retailerObservations, []);
  }
  assert.equal(reads, 0);
});

test('matching catalog GTINs allow checks only when the title, parts and variant agree', async t => {
  const reads: string[] = [];
  const { client, call } = await connect(undefined, undefined, undefined, {
    offers: { find: async () => [] }, snapshots: async id => { reads.push(id); return []; },
  });
  t.after(() => client.close());
  const read = async (product: object) => {
    const { data } = await call('case_open', { item: product, context });
    return (await call('case_find_offers', { caseId: data.caseId, checkRetailers: true })).data.retailerStatus;
  };
  const gtin = '027242934061';
  for (const identifier of [gtin, '0' + gtin, '00' + gtin]) {
    assert.equal(await read({ ...sony, mpn: undefined, gtin: identifier }), 'checked');
  }
  for (const product of [
    { ...sony, gtin: '018208018901' },
    { ...sony, gtin: gtin.slice(1) },
    { ...sony, gtin, mpn: 'ILCE-7M4' },
    { ...sony, gtin, name: 'Sony a7 V kit' },
    { ...sony, gtin, variant: { condition: 'used' } },
    { ...nord, gtin },
  ]) assert.equal(await read(product), 'unsupported');
  assert.deepEqual(reads, ['sony-a7-v', 'sony-a7-v', 'sony-a7-v']);
});

test('catalog checks disclose whether a seller was queried and cover other exact catalog names', async t => {
  const offers = { find: async () => [] };
  const request = async (product: object, snapshots?: Parameters<typeof connect>[3]) => {
    const { client, call } = await connect(undefined, undefined, undefined, { offers, ...snapshots });
    t.after(() => client.close());
    const { caseId } = (await call('case_open', { item: product, context })).data;
    return (await call('case_find_offers', { caseId, checkRetailers: true })).data;
  };
  assert.equal((await request(sony)).retailerStatus, 'not_configured');
  const reads: string[] = [];
  const configured = { snapshots: async (id: string) => { reads.push(id); return []; } };
  const unsupported = await request(item, configured);
  assert.equal(unsupported.retailerStatus, 'unsupported');
  assert.equal(unsupported.retailerNote, undefined);
  for (const [name, mpn] of [['Nikon Z6 III', '1890'], ['Canon EOS R6 Mark III body', '7084C002'],
    ['Focusrite Scarlett Solo (4th Generation)', 'MOSC0032'], ['Focusrite Scarlett 2i2 (4th Generation)', 'MOSC0033']]) {
    assert.equal((await request({ ...item, name, mpn }, configured)).retailerStatus, 'checked');
  }
  assert.deepEqual(reads, ['nikon-z6-iii', 'canon-r6-iii', 'scarlett-solo', 'scarlett-2i2']);
});

test('link-only targets cannot hide an outage, while an ambiguous page counts as a completed read', async t => {
  const unknown = { ...seller, stock: 'unknown', currency: 'USD', priceCents: null } as const;
  const manual: RetailerSnapshot = { ...unknown, reason: 'manual' };
  const offline: RetailerSnapshot = { ...unknown, merchant: 'offline.example', reason: 'unavailable' };
  const ambiguous: RetailerSnapshot = { ...unknown, merchant: 'ambiguous.example', reason: 'ambiguous' };
  const observed: RetailerSnapshot = { ...seller, merchant: 'observed.example', currency: 'USD' };
  let rows: RetailerSnapshot[] = [];
  const { client, call } = await connect(undefined, undefined, undefined, {
    offers: { find: async () => [] }, snapshots: async () => rows,
  });
  t.after(() => client.close());
  const { caseId } = (await call('case_open', { item: sony, context })).data;
  for (const [remaining, status, observations] of [
    [[offline, { ...offline, merchant: 'also-offline.example' }], 'unavailable', []],
    [[offline, ambiguous], 'checked', []],
    [[offline, observed], 'checked', [observed]],
  ] as const) {
    rows = [manual, ...remaining];
    const { data } = await call('case_find_offers', { caseId, checkRetailers: true });
    assert.equal(data.retailerStatus, status);
    assert.deepEqual(data.retailerObservations, observations);
  }
});
