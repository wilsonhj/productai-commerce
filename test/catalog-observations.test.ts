import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, context, item } from './fixtures/case-server.ts';

const sony = { ...item, name: 'Sony a7 V body only', mpn: 'ILCE-7M5' };
const nord = { ...item, name: 'Nord Electro 7 73 HP', mpn: undefined };
const seller = { merchant: 'Demo', url: 'https://seller.example/model', stock: 'out_of_stock' as const,
  checkedAt: '2026-12-01T18:20:00Z', priceCents: 12345 };

test('seller checks require opt-in, stay separate from search and create no ranked path', async t => {
  const reads: [string, readonly string[]][] = [];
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
  assert.deepEqual(reads, [['sony-a7-v', ['USD']], ['nord-electro-7-hp', ['EUR']]]);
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
