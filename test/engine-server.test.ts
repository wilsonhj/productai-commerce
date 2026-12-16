import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DealsError } from '../src/contract.ts';
import type { Outcome, StoreCheck } from '../src/contract.ts';
import type { MerchantLookup } from '../src/deals/result.ts';
import type { CheckoutSource } from '../src/engine/server.ts';
import { OfferError } from '../src/engine/offers.ts';
import type { OfferLead, OfferQuery, OfferSource } from '../src/engine/offers.ts';
import { PolicyError } from '../src/engine/policy.ts';
import type { PolicySource } from '../src/engine/policy.ts';
import { createCaseServer } from '../src/engine/server.ts';
import { TruthError } from '../src/engine/truth.ts';
import type { ClaimAnswer, ShelfAnswer, TruthSource } from '../src/engine/truth.ts';

const MPN = 'MX4Q3LL/A';
const item = { name: 'MacBook Pro 16-inch', mpn: MPN, shelf: { slug: 'laptops', status: 'matched' }, variant: { condition: 'new' } };
const context = { currency: 'USD', purchaseOn: '2026-12-01', destination: { country: 'US', region: 'CA' }, withProtection: false };
const evidence = (id: string, url: string | null = null) => ({ id, source: 'page', url, observedAt: '2026-12-01T17:40:00Z', text: 'Example' });

function offer(id: string, itemCents: number, taxCents: number, extra: Record<string, unknown> = {}) {
  return {
    path: {
      id, seller: id, domain: `${id}.example`,
      offered: { mpn: MPN, variant: { condition: 'new' }, evidence: 'e1' },
      channel: 'direct',
      eligibility: { state: 'eligible', rule: 'Public price', evidence: 'e1', effectiveOn: '2026-12-01' },
      fulfilment: { method: 'pickup', stock: 'ready', evidence: 'e1' },
      lines: [['item', itemCents], ['tax', taxCents], ['shipping', 0], ['fee', 0]].map(([kind, cents]) => ({ kind, cents, status: 'confirmed', evidence: 'e1' })),
      ...extra,
    },
    evidence: [evidence('e1')],
  };
}

type Stores = { checkStore(domain: string): Promise<StoreCheck | null> };

type Extra = { truth?: TruthSource; claimLimit?: number; now?: () => Date; checkout?: CheckoutSource; checkoutLimit?: number; offers?: OfferSource; offerSearchLimit?: number };

async function connect(stores?: Stores, policy?: PolicySource, policyLimit?: number, extra: Extra = {}) {
  let n = 0;
  const server = createCaseServer({ newId: () => `case-${++n}`, stores, policy, policyLimit, now: () => new Date('2026-12-14T02:00:00Z'), ...extra });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, data: result.structuredContent as Record<string, any> };
  };
  return { client, call };
}

async function opened(stores?: Stores) {
  const session = await connect(stores);
  const { data } = await session.call('case_open', { item, context });
  return { ...session, caseId: data.caseId as string };
}

test('the server lists the case tools, each with an input schema', async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name), ['case_open', 'case_record_offer', 'case_check_eligibility', 'case_compare', 'case_checkout_brief', 'case_check_stores', 'case_find_policy', 'case_consult', 'case_ground_shelf', 'case_check_claim', 'case_check_codes', 'case_report_outcome', 'case_find_offers']);
  for (const tool of tools) assert.equal(tool.inputSchema.type, 'object', tool.name);
});

test('the published schemas spell out the nested fields and choices the server enforces', async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  const schemaOf = (name: string) => tools.find(t => t.name === name)!.inputSchema as any;
  const open = schemaOf('case_open').properties;
  assert.deepEqual(open.item.properties.variant.properties.condition.enum, ['new', 'open_box', 'refurbished', 'used', 'unspecified']);
  assert.deepEqual(open.item.properties.shelf.required, ['slug', 'status']);
  assert.ok(open.context.required.includes('withProtection'));
  const path = schemaOf('case_record_offer').properties.path;
  assert.deepEqual(path.properties.channel.enum, ['direct', 'education', 'price_match', 'import']);
  assert.deepEqual(path.properties.lines.items.properties.kind.enum, ['item', 'discount', 'shipping', 'fee', 'duty', 'tax', 'plan', 'adaptation', 'credit']);
  assert.deepEqual(schemaOf('case_check_eligibility').properties.eligibility.properties.state.enum, ['eligible', 'excluded', 'pending', 'unknown']);
  assert.equal(schemaOf('case_record_offer').properties.evidence.items.properties.source.enum.length, 6);
});

test('a refused call names the argument that is wrong', async () => {
  const { call } = await connect();
  const result = await call('case_open', { item: { ...item, variant: { condition: 'mint' } }, context });
  assert.match(result.data.message, /item\.variant\.condition/);
});

test('recorded offers are compared and the lowest confirmed total comes first', async () => {
  const { call, caseId } = await opened();
  assert.equal(caseId, 'case-1');
  const recorded = await call('case_record_offer', { caseId, ...offer('apple-education', 287500, 23000) });
  assert.deepEqual(recorded.data, { caseId, pathId: 'apple-education', relation: 'match' });
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  const { data, isError } = await call('case_compare', { caseId });
  assert.equal(isError, false);
  assert.equal(data.first, 'micro-center');
  assert.equal(data.fallback, 'apple-education');
  assert.equal(data.savingCents, 5300);
  assert.deepEqual(data.ranked.map((a: any) => a.totalCents), [305200, 310500]);
});

test('recording a path again replaces it', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  await call('case_record_offer', { caseId, ...offer('micro-center', 270000, 24300) });
  const { data } = await call('case_compare', { caseId });
  assert.deepEqual(data.ranked.map((a: any) => [a.path, a.totalCents]), [['micro-center', 294300]]);
});

test('a stored evidence link loses its query string and fragment', async () => {
  const { call, caseId } = await opened();
  const withLink = offer('micro-center', 280000, 25200);
  withLink.evidence = [evidence('e1', 'https://shop.example/product/123?session=abc&aff=xyz#reviews')];
  await call('case_record_offer', { caseId, ...withLink });
  const { data } = await call('case_checkout_brief', { caseId, pathId: 'micro-center' });
  assert.deepEqual(data.sources.map((s: any) => s.url), ['https://shop.example/product/123']);
  assert.doesNotMatch(JSON.stringify(data), /session=|aff=/);
});

test('a path that cites evidence named like a built-in object property, with no such evidence, is refused', async () => {
  const { call, caseId } = await opened();
  for (const ref of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const { data } = await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000, { offered: { mpn: MPN, variant: { condition: 'new' }, evidence: ref } }) });
    assert.equal(data.error, 'invalid_case', ref);
    assert.match(data.message, new RegExp(`unknown evidence "${ref}"`), ref);
  }
});

test('an evidence link that only grows too long once its path is encoded is refused as input, before anything is stored', async () => {
  const { call, caseId } = await opened();
  const long = `https://shop.example/${'é'.repeat(400)}`;
  assert.ok(long.length <= 2000);
  const { data } = await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000), evidence: [{ ...evidence('e1'), url: long }] });
  assert.equal(data.error, 'invalid_input');
  assert.match(data.message, /evidence url is longer than 2000 characters once encoded/);
  assert.equal((await call('case_compare', { caseId })).data.unranked.length, 0);
});

test('a destination country must be a two-letter ISO code, so searches and prices use the right market', async () => {
  const { call } = await connect();
  for (const country of ['Canada', 'ca', 'CAN', 'U.S.']) {
    const { data } = await call('case_open', { item, context: { ...context, destination: { country } } });
    assert.equal(data.error, 'invalid_input', country);
    assert.match(data.message, /destination\.country/, country);
  }
  assert.ok((await call('case_open', { item, context: { ...context, destination: { country: 'CA' } } })).data.caseId);
});

test('an evidence link that is not http or https is rejected', async () => {
  const { call, caseId } = await opened();
  const bad = offer('micro-center', 280000, 25200);
  bad.evidence = [evidence('e1', 'javascript:alert(1)')];
  const result = await call('case_record_offer', { caseId, ...bad });
  assert.equal(result.isError, true);
  assert.equal(result.data.error, 'invalid_input');
});

test('an invalid offer is refused as a tool result and leaves the case unchanged', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  const refused = await call('case_record_offer', { caseId, ...offer('best-buy', -1, 24000) });
  assert.equal(refused.isError, true);
  assert.equal(refused.data.error, 'invalid_case');
  assert.match(refused.data.message, /best-buy: item amount must be a nonnegative integer/);
  const { data } = await call('case_compare', { caseId });
  assert.deepEqual([...data.ranked, ...data.unranked].map((a: any) => a.path), ['micro-center']);
});

test('malformed arguments are refused without throwing', async () => {
  const { call, caseId } = await opened();
  for (const [name, args] of [
    ['case_open', { context }],
    ['case_open', { item: { ...item, variant: { condition: 'mint' } }, context }],
    ['case_record_offer', { caseId, path: { id: 'x' }, evidence: [] }],
    ['case_record_offer', { caseId, ...offer('x', 1, 1, { channel: 'barter' }) }],
    ['case_record_offer', { caseId, ...offer('x', 1, 1), evidence: [{ ...evidence('e1'), observedAt: 'yesterday' }] }],
    ['case_compare', {}],
    ['case_compare', { caseId, extra: true }],
  ] as const) {
    const result = await call(name, args as Record<string, unknown>);
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 60)}`);
    assert.equal(result.data.error, 'invalid_input');
  }
});

test('an unknown case, path or tool is refused as a tool result', async () => {
  const { call, caseId } = await opened();
  assert.equal((await call('case_compare', { caseId: 'case-999' })).data.error, 'not_found');
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'nowhere' })).data.error, 'not_found');
  const unknown = await call('case_delete_everything', {});
  assert.equal(unknown.isError, true);
  assert.equal(unknown.data.error, 'unknown_tool');
});

test('updating eligibility changes the comparison', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 270000, 21600, { channel: 'price_match', matches: 'micro-center' }) });
  assert.equal((await call('case_compare', { caseId })).data.first, 'best-buy-match');
  const updated = await call('case_check_eligibility', {
    caseId, pathId: 'best-buy-match',
    eligibility: { state: 'pending', rule: 'Needs approval at the counter', evidence: 'e2', effectiveOn: '2026-12-01', excludedDates: [{ from: '2026-11-19', to: '2026-11-30' }] },
    evidence: [evidence('e2', 'https://bestbuy.example/price-match?ref=1')],
  });
  assert.deepEqual(updated.data, { caseId, pathId: 'best-buy-match', ranked: false, reason: 'pending' });
  assert.equal((await call('case_compare', { caseId })).data.first, 'micro-center');
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.error, 'not_available');
});

test('a checkout brief says whether the competitor price to match is confirmed, an estimate or unknown', async () => {
  const { call, caseId } = await opened();
  const estimated = offer('micro-center', 280000, 25200);
  estimated.path.lines = estimated.path.lines.map(l => (l.kind === 'item' ? { ...l, status: 'estimated' } : l));
  await call('case_record_offer', { caseId, ...estimated });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 280000, 22400, { channel: 'price_match', matches: 'micro-center' }) });
  const match = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data;
  assert.deepEqual([match.priceMatch.netItemCents, match.priceMatch.priceStatus], [280000, 'estimated']);
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.priceMatch.priceStatus, 'confirmed');
  const unknown = offer('micro-center', 280000, 25200);
  unknown.path.lines = unknown.path.lines.map(l => (l.kind === 'item' ? { ...l, cents: null, status: 'unknown' } : l));
  await call('case_record_offer', { caseId, ...unknown });
  assert.deepEqual((await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.priceMatch.priceStatus, 'unknown');
});

test('a checkout brief gives the total, the checks to make and a price-match sheet', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 280000, 22400, { channel: 'price_match', matches: 'micro-center' }) });
  const direct = (await call('case_checkout_brief', { caseId, pathId: 'micro-center' })).data;
  assert.equal(direct.totalCents, 305200);
  assert.equal(direct.priceMatch, null);
  assert.equal(direct.storeCheck, 'not_checked');
  const match = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data;
  const { sources, ...facts } = match.priceMatch;
  assert.deepEqual(facts, { competitor: 'micro-center', competitorDomain: 'micro-center.example', mpn: MPN, itemCents: 280000, discountCents: 0, netItemCents: 280000, priceStatus: 'confirmed', stock: 'ready', method: 'pickup', place: null, observedAt: '2026-12-01T17:40:00Z' });
  assert.deepEqual(sources.map((s: any) => s.id), ['e1']);
});

test('a price-match brief cites the competitor listing and never invents its price', async () => {
  const { call, caseId } = await opened();
  const competitor = offer('micro-center', 280000, 25200);
  competitor.path.offered.evidence = 'mc-page';
  competitor.path.fulfilment.evidence = 'mc-page';
  competitor.evidence = [evidence('e1'), evidence('mc-page', 'https://microcenter.example/product/1?store=101')];
  await call('case_record_offer', { caseId, ...competitor });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 280000, 22400, { channel: 'price_match', matches: 'micro-center' }) });
  const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data;
  assert.deepEqual(brief.priceMatch.sources.map((s: any) => s.url), [null, 'https://microcenter.example/product/1']);

  const unpriced = offer('micro-center', 280000, 25200);
  unpriced.path.lines = unpriced.path.lines.filter((l: any) => l.kind !== 'item');
  await call('case_record_offer', { caseId, ...unpriced });
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.priceMatch.itemCents, null);
});

test('a price-match brief names the competitor store that has the item', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200, { fulfilment: { method: 'pickup', place: 'Tustin, CA store', stock: 'ready', evidence: 'e1' } }) });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 280000, 22400, { channel: 'price_match', matches: 'micro-center' }) });
  const { priceMatch } = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data;
  assert.equal(priceMatch.method, 'pickup');
  assert.equal(priceMatch.place, 'Tustin, CA store');
});

test('a checkout brief is refused for a sold-out path', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('bh-photo', 270000, 24300, { fulfilment: { method: 'delivery', stock: 'sold_out', evidence: 'e1' } }) });
  const result = await call('case_checkout_brief', { caseId, pathId: 'bh-photo' });
  assert.equal(result.isError, true);
  assert.equal(result.data.error, 'not_available');
});

const working: StoreCheck = { verdict: 'VERIFIED_OK', workingCount: 3, lastTestedAt: '2026-12-05T03:48:04.201Z', stale: true };
const none: StoreCheck = { verdict: 'CONFIDENT_NO', workingCount: 0, lastTestedAt: '2026-11-17T02:06:29.437Z', stale: true };

async function withSellers(stores: Stores, ...sellers: string[]) {
  const session = await opened(stores);
  for (const id of sellers) await session.call('case_record_offer', { caseId: session.caseId, ...offer(id, 280000, 25200) });
  return session;
}

test('a store check refuses a path whose domain is not a seller host, before sending any request', async () => {
  const sent: string[] = [];
  const stores = { checkStore: async (domain: string) => { sent.push(domain); return working; } };
  const { call, caseId } = await withSellers(stores, 'best-buy');
  await call('case_record_offer', { caseId, ...offer('odd', 280000, 25200, { domain: 'https://retailer.example/product?session=example-only' }) });
  const { data } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'odd'] });
  assert.equal(data.error, 'invalid_input');
  assert.match(data.message, /path "odd" has a domain that is not a seller's own host name/);
  assert.doesNotMatch(data.message, /session/);
  assert.deepEqual(sent, []);
});

test('store checks run once per named seller, in order, and are kept with the case', async () => {
  const asked: string[] = [];
  const stores = { checkStore: async (domain: string) => { asked.push(domain); return domain.startsWith('best-buy') ? working : none; } };
  const { call, caseId } = await withSellers(stores, 'best-buy', 'micro-center', 'apple');
  const { data, isError } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'micro-center'] });
  assert.equal(isError, false);
  assert.deepEqual(asked, ['best-buy.example', 'micro-center.example']);
  assert.deepEqual(data.results, [
    { pathId: 'best-buy', domain: 'best-buy.example', status: 'checked', store: working },
    { pathId: 'micro-center', domain: 'micro-center.example', status: 'checked', store: none },
  ]);
  assert.equal(data.source, 'SimplyCodes');
  assert.deepEqual((await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data.storeCheck, working);
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'apple' })).data.storeCheck, 'not_checked');
});

test('two paths at one seller cost one store check', async () => {
  const asked: string[] = [];
  const stores = { checkStore: async (domain: string) => { asked.push(domain); return working; } };
  const { call, caseId } = await withSellers(stores, 'best-buy');
  await call('case_record_offer', { caseId, ...offer('best-buy-open-box', 252000, 22680, { domain: 'best-buy.example' }) });
  const { data } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'best-buy-open-box'] });
  assert.deepEqual(asked, ['best-buy.example']);
  assert.deepEqual(data.results.map((r: any) => r.status), ['checked', 'checked']);
});

test('a rate limit stops the action and names every seller that was not checked', async () => {
  const asked: string[] = [];
  const stores = { checkStore: async (domain: string) => {
    asked.push(domain);
    if (domain.startsWith('micro-center')) throw new DealsError(429, 'rate_limited', 41);
    return working;
  } };
  const { call, caseId } = await withSellers(stores, 'best-buy', 'micro-center', 'apple');
  const { data } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'micro-center', 'apple'] });
  assert.deepEqual(asked, ['best-buy.example', 'micro-center.example']);
  assert.deepEqual(data.results.map((r: any) => [r.pathId, r.status]), [['best-buy', 'checked'], ['micro-center', 'not_checked'], ['apple', 'not_checked']]);
  assert.deepEqual(data.stopped, { reason: 'rate_limited', retryAfterSeconds: 41 });
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'micro-center' })).data.storeCheck, 'not_checked');
});

test('a failed store check is recorded as failed, never as no codes, and the rest still run', async () => {
  const stores = { checkStore: async (domain: string) => {
    if (domain.startsWith('best-buy')) throw new DealsError(502, 'unavailable');
    return domain.startsWith('apple') ? null : working;
  } };
  const { call, caseId } = await withSellers(stores, 'best-buy', 'micro-center', 'apple');
  const { data } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'micro-center', 'apple'] });
  assert.deepEqual(data.results.map((r: any) => [r.status, r.store]), [['failed', null], ['checked', working], ['no_record', null]]);
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data.storeCheck, 'not_checked');
});

test('more than six sellers, an unknown path or a server without store access is refused before any call', async () => {
  const asked: string[] = [];
  const stores = { checkStore: async (domain: string) => { asked.push(domain); return working; } };
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const { call, caseId } = await withSellers(stores, ...ids);
  assert.equal((await call('case_check_stores', { caseId, pathIds: ids })).data.error, 'invalid_input');
  assert.equal((await call('case_check_stores', { caseId, pathIds: [] })).data.error, 'invalid_input');
  assert.equal((await call('case_check_stores', { caseId, pathIds: ['a', 'nowhere'] })).data.error, 'not_found');
  assert.deepEqual(asked, []);
  const offline = await withSellers(undefined as unknown as Stores, 'a');
  assert.equal((await offline.call('case_check_stores', { caseId: offline.caseId, pathIds: ['a'] })).data.error, 'not_configured');
});

async function withPolicy(policy: PolicySource, limit?: number) {
  const session = await connect(undefined, policy, limit);
  const { data } = await session.call('case_open', { item, context });
  await session.call('case_record_offer', { caseId: data.caseId, ...offer('best-buy', 300000, 24000) });
  return { ...session, caseId: data.caseId as string };
}
test('a policy search or code check refused for a non-host domain does not repeat the domain', async () => {
  const policy: PolicySource = { async find() { throw new Error('must not search'); } };
  const odd = { domain: 'https://retailer.example/product?session=example-only' };
  const searched = await withPolicy(policy);
  await searched.call('case_record_offer', { caseId: searched.caseId, ...offer('odd', 280000, 25200, odd) });
  const refusedPolicy = (await searched.call('case_find_policy', { caseId: searched.caseId, pathId: 'odd', topic: 'price_match' })).data;
  const coded = await withCheckout(checkoutStub());
  await coded.call('case_record_offer', { caseId: coded.caseId, ...offer('odd', 280000, 25200, odd) });
  const refusedCodes = (await coded.call('case_check_codes', { caseId: coded.caseId, pathId: 'odd' })).data;
  for (const refused of [refusedPolicy, refusedCodes]) {
    assert.equal(refused.error, 'invalid_input');
    assert.match(refused.message, /path "odd" has a domain that is not a seller's own host name/);
    assert.doesNotMatch(refused.message, /session|retailer\.example/);
  }
});

const policyPage = { url: 'https://www.best-buy.example/help/price-match', title: 'Price Match Guarantee', text: 'We match qualified competitors.' };

test('a policy search runs once for the seller and topic and keeps the pages as dated evidence', async () => {
  const asked: [string, string][] = [];
  const { call, caseId } = await withPolicy({ find: async (domain, topic) => { asked.push([domain, topic]); return [policyPage]; } });
  const { data, isError } = await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'price_match' });
  assert.equal(isError, false);
  assert.deepEqual(asked, [['best-buy.example', 'price_match']]);
  assert.deepEqual(data, {
    caseId, pathId: 'best-buy', domain: 'best-buy.example', topic: 'price_match', status: 'found',
    pages: [{ evidence: 'policy:best-buy.example:price_match:1.1', ...policyPage, observedAt: '2026-12-14T02:00:00.000Z' }],
    note: 'These are the seller\'s own pages as found by search. Read the page for the rule that applies on the purchase date before relying on it.',
  });
  // The page can now be cited by an eligibility rule.
  const cited = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [],
    eligibility: { state: 'pending', rule: 'Price match needs approval', evidence: 'policy:best-buy.example:price_match:1.1', effectiveOn: '2026-12-01' } });
  assert.equal(cited.isError, false);
});

test('a search that finds no page on the seller site says so and stores nothing', async () => {
  const { call, caseId } = await withPolicy({ find: async () => [] });
  const { data, isError } = await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'returns' });
  assert.equal(isError, false);
  assert.equal(data.status, 'none_found');
  assert.deepEqual(data.pages, []);
});

test('a failed policy search is a tool error, never an empty result', async () => {
  for (const [error, code] of [[new PolicyError('rate_limited', 60), 'rate_limited'], [new PolicyError('limit_reached'), 'limit_reached'],
    [new PolicyError('access'), 'access'], [new Error('boom'), 'unavailable']] as const) {
    const { call, caseId } = await withPolicy({ find: async () => { throw error; } });
    const result = await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'returns' });
    assert.equal(result.isError, true);
    assert.equal(result.data.error, code);
  }
});

test('policy searches stop at the allowance, and a refused or unconfigured search sends nothing', async () => {
  let sent = 0;
  const { call, caseId } = await withPolicy({ find: async () => { sent++; return [policyPage]; } }, 2);
  for (const topic of ['price_match', 'returns']) assert.equal((await call('case_find_policy', { caseId, pathId: 'best-buy', topic })).isError, false);
  const over = await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'warranty' });
  assert.equal(over.data.error, 'allowance_used');
  assert.equal((await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'refunds' })).data.error, 'invalid_input');
  assert.equal((await call('case_find_policy', { caseId, pathId: 'nowhere', topic: 'returns' })).data.error, 'not_found');
  assert.equal(sent, 2);
  const offline = await opened();
  await offline.call('case_record_offer', { caseId: offline.caseId, ...offer('best-buy', 300000, 24000) });
  assert.equal((await offline.call('case_find_policy', { caseId: offline.caseId, pathId: 'best-buy', topic: 'returns' })).data.error, 'not_configured');
});

test('a seller name that is not a host is refused before the search and does not use the allowance', async () => {
  let sent = 0;
  const session = await connect(undefined, { find: async () => { sent++; return [policyPage]; } }, 1);
  const { data } = await session.call('case_open', { item, context });
  await session.call('case_record_offer', { caseId: data.caseId, ...offer('named', 1, 1, { domain: 'Best Buy' }) });
  await session.call('case_record_offer', { caseId: data.caseId, ...offer('best-buy', 300000, 24000) });
  for (let i = 0; i < 2; i++) {
    const refused = await session.call('case_find_policy', { caseId: data.caseId, pathId: 'named', topic: 'returns' });
    assert.equal(refused.data.error, 'invalid_input');
  }
  assert.equal(sent, 0);
  assert.equal((await session.call('case_find_policy', { caseId: data.caseId, pathId: 'best-buy', topic: 'returns' })).isError, false);
});

test('a failed search still uses the allowance', async () => {
  const { call, caseId } = await withPolicy({ find: async () => { throw new PolicyError('unavailable'); } }, 1);
  assert.equal((await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'returns' })).data.error, 'unavailable');
  assert.equal((await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'returns' })).data.error, 'allowance_used');
});

test('a repeat search never rewrites evidence a rule already cites', async () => {
  const replies = [[policyPage, { ...policyPage, url: 'https://www.best-buy.example/help/two' }], [{ ...policyPage, url: 'https://www.best-buy.example/help/other' }]];
  const { call, caseId } = await withPolicy({ find: async () => replies.shift()! });
  const first = (await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'price_match' })).data;
  const cited = first.pages[0].evidence;
  await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [],
    eligibility: { state: 'pending', rule: 'Needs approval', evidence: cited, effectiveOn: '2026-12-01' } });
  const second = (await call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'price_match' })).data;
  assert.notEqual(second.pages[0].evidence, cited);
  const sources = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data.sources;
  assert.equal(sources.find((s: any) => s.id === cited).url, 'https://www.best-buy.example/help/price-match');
});

test('an offer recorded while a search is in flight is kept', async () => {
  const gate = Promise.withResolvers<void>();
  const { call, caseId } = await withPolicy({ find: async () => { await gate.promise; return [policyPage]; } });
  const search = call('case_find_policy', { caseId, pathId: 'best-buy', topic: 'returns' });
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  gate.resolve();
  assert.equal((await search).isError, false);
  assert.equal((await call('case_compare', { caseId })).data.first, 'micro-center');
});

function runEntry(env: Record<string, string>, input: string): Promise<{ code: number | null; out: string; err: string }> {
  const entry = fileURLToPath(new URL('../src/engine/stdio.ts', import.meta.url));
  return new Promise(resolve => {
    const child = spawn(process.execPath, [entry], { env: { PATH: process.env.PATH ?? '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const done = (code: number | null) => resolve({ code, out, err });
    child.stdout.on('data', chunk => { out += chunk; if (out.includes('\n')) child.kill(); });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('close', done);
    child.stdin.end(input);
  });
}

const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }) + '\n';

test('the stdio entry answers initialize in the local profile', { timeout: 10000 }, async () => {
  const { out } = await runEntry({}, initialize);
  assert.equal(JSON.parse(out.split('\n')[0]).result.serverInfo.name, 'productai-purchase-case');
});

test('the stdio entry starts when the pilot setting is explicitly off', { timeout: 10000 }, async () => {
  const { out } = await runEntry({ PILOT_MODE: '0' }, initialize);
  assert.equal(JSON.parse(out.split('\n')[0]).result.serverInfo.name, 'productai-purchase-case');
});

test('the stdio entry refuses to start in the hosted or pilot profile', { timeout: 10000 }, async () => {
  for (const env of [{ PUBLIC_HOST: 'cards.example' }, { PILOT_MODE: '1' }]) {
    const { code, out, err } = await runEntry(env, initialize);
    assert.equal(code, 1);
    assert.equal(out, '');
    assert.match(err, /local profile only/);
  }
});

test('a trade-in taken at checkout is recorded, and the brief says what is left to pay', async () => {
  const { call, caseId } = await opened();
  const withTradeIn = offer('best-buy', 300000, 24000);
  const lines = withTradeIn.path.lines as Record<string, unknown>[];
  lines.find(l => l.kind === 'fee')!.status = 'estimated';
  lines.push({ kind: 'credit', cents: 110000, status: 'confirmed', evidence: 'e1', redeem: 'same_transaction', at: 'best-buy.example' });
  assert.equal((await call('case_record_offer', { caseId, ...withTradeIn })).isError, false);
  const compared = (await call('case_compare', { caseId })).data;
  assert.deepEqual(compared.ranked, []);
  assert.deepEqual(compared.provisional.map((a: any) => [a.path, a.outOfPocketCents]), [['best-buy', 214000]]);
  const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
  assert.deepEqual([brief.totalCents, brief.creditCents, brief.outOfPocketCents, brief.estimated], [324000, 110000, 214000, ['fee']]);
});

test('a credit line with an unknown way of redeeming it is refused', async () => {
  const { call, caseId } = await opened();
  const bad = offer('best-buy', 300000, 24000);
  (bad.path.lines as Record<string, unknown>[]).push({ kind: 'credit', cents: 1000, status: 'confirmed', evidence: 'e1', redeem: 'whenever' });
  const { data } = await call('case_record_offer', { caseId, ...bad });
  assert.equal(data.error, 'invalid_input');
  assert.match(data.message, /redeem/);
});

test('npm run engine reads settings from .env in the working directory', { timeout: 10000 }, async () => {
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const script: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.engine;
  const [, ...args] = script.split(' ');
  const entry = fileURLToPath(new URL('../src/engine/stdio.ts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'engine-env-'));
  try {
    // A hosted setting in .env is visible only if the script loads the file: the entry then refuses to start.
    writeFileSync(join(dir, '.env'), 'PUBLIC_HOST=cards.example\n');
    const err = await new Promise<string>(resolve => {
      const child = spawn(process.execPath, args.map(a => (a === 'src/engine/stdio.ts' ? entry : a)), { cwd: dir, env: { PATH: process.env.PATH ?? '' }, stdio: ['pipe', 'pipe', 'pipe'] });
      let text = '';
      child.stderr.on('data', chunk => { text += chunk; });
      child.stdout.on('data', () => child.kill());
      child.on('close', () => resolve(text));
      child.stdin.end(initialize);
    });
    assert.match(err, /local profile only/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a case holds at most the 40 ways to buy a case file can hold, so every accepted case can be saved and read back', async () => {
  const { call, caseId } = await opened();
  for (let i = 1; i <= 40; i++) assert.equal((await call('case_record_offer', { caseId, ...offer(`seller-${i}`, 300000, 24000) })).isError, false, `offer ${i}`);
  const refused = await call('case_record_offer', { caseId, ...offer('seller-41', 300000, 24000) });
  assert.equal(refused.data.error, 'invalid_case');
  assert.match(refused.data.message, /case\.paths: a case holds at most 40 ways to buy/);
  assert.equal((await call('case_compare', { caseId })).data.ranked.length + (await call('case_compare', { caseId })).data.unranked.length, 40);
});

test('a case update refused for an earlier problem names that problem, not the path limit', async () => {
  const { call, caseId } = await opened();
  for (let i = 1; i <= 40; i++) await call('case_record_offer', { caseId, ...offer(`seller-${i}`, 300000, 24000) });
  // The link fits the argument limit, but its stored, percent-encoded path does not fit a case file:
  // it is refused as input, by its own problem, before the path limit is reached.
  const long = { ...evidence('e-long', `https://seller-41.example/${'é'.repeat(400)}`) };
  const refused = await call('case_record_offer', { caseId, ...offer('seller-41', 300000, 24000), evidence: [evidence('e1'), long] });
  assert.equal(refused.data.error, 'invalid_input');
  assert.match(refused.data.message, /evidence url is longer than 2000 characters once encoded/);
  assert.doesNotMatch(refused.data.message, /40 ways to buy/);
});

// Category guidance from the Truth Graph, through a stand-in source. Law text is invented.
const exampleLaw = { id: 'LAP.L1.1.2', text: 'Example law about sustained power.', tier: 'forged' as const, layer: 'L1' };
function shelfAnswer(extra: Partial<Extract<ShelfAnswer, { status: 'ok' }>> = {}): ShelfAnswer {
  return { status: 'ok', category: 'laptops', resolvedBy: 'slug', packId: 'pack_v1_laptops_0001', corpusEpoch: '2026-12-03', verification: 'baseline_unverified',
    laws: [exampleLaw], gates: [], unaddressedTerms: ['open-box'], liveKinds: ['prices and deals'], ...extra };
}
function truthStub(answers: { shelf?: (category: string) => ShelfAnswer; check?: (input: { claim: string; category?: string } | { checkId: string }) => ClaimAnswer } = {}) {
  const sent: unknown[] = [];
  const shelf = answers.shelf ?? (() => shelfAnswer());
  const truth: TruthSource = {
    async consult(category, question) { sent.push({ tool: 'consult', category, question }); return shelf(category); },
    async ground(category) { sent.push({ tool: 'ground', category }); return shelf(category); },
    async check(input) { sent.push({ tool: 'check', ...input }); return (answers.check ?? (() => ({ status: 'not_covered', reason: null })))(input); },
  };
  return { truth, sent };
}
async function withTruth(stub: { truth: TruthSource }, opened: { item?: Record<string, unknown>; context?: Record<string, unknown> } = {}, extra: Extra = {}) {
  const session = await connect(undefined, undefined, undefined, { truth: stub.truth, ...extra });
  const { data } = await session.call('case_open', { item: opened.item ?? item, context: opened.context ?? context });
  return { ...session, caseId: data.caseId as string };
}
const question = 'MacBook Pro 16-inch (new). Weighing: battery life, sustained compute.';

test('a consult first shows the exact text it would send, and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const { data, isError } = await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'] });
  assert.equal(isError, false);
  assert.deepEqual([data.status, data.shelf, data.question], ['preview', 'laptops', question]);
  assert.deepEqual(stub.sent, []);
});

test('an approved consult sends the shelf and that text only, and keeps each law as dated evidence', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'] });
  const { data, isError } = await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'], approved: question });
  assert.equal(isError, false);
  assert.deepEqual(stub.sent, [{ tool: 'consult', category: 'laptops', question }]);
  assert.deepEqual(data, {
    caseId, status: 'ok', shelf: { slug: 'laptops', status: 'matched' }, source: 'Axioms.ai Truth Graph',
    pack: { id: 'pack_v1_laptops_0001', corpusEpoch: '2026-12-03', verification: 'baseline_unverified' },
    laws: [{ evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', ...exampleLaw }], gates: [],
    unaddressedTerms: ['open-box'], liveKinds: ['prices and deals'],
    note: 'Laws are category background for weighing trade-offs. They are not facts about this product, its price or its stock. This shelf has not been through the provider\'s verification, so treat its laws as unverified.',
  });
  // A recorded rule can cite the law.
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const cited = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [],
    eligibility: { state: 'eligible', rule: 'Public price', evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', effectiveOn: '2026-12-01' } });
  assert.equal(cited.isError, false);
});

test('a consult whose approved text is not the exact preview is refused and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const { data } = await call('case_consult', { caseId, terms: ['battery life'], approved: question });
  assert.equal(data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});

test('a consult term with a link glued to a word, or written with one or a backward slash, is refused as a link', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const term of ['seexhttps://example.com/x', 'link_https:/example.com/x', 'at http:\\\\example.com\\x']) {
    const { data } = await call('case_consult', { caseId, terms: [term] });
    assert.equal(data.error, 'invalid_input', term);
    assert.match(data.message, /a link/, term);
  }
  assert.deepEqual(stub.sent, []);
});

test('a consult term or item name with personal details is refused without repeating it', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { context: { ...context, destination: { country: 'GB', postalCode: 'SW1A 1AA' } } });
  for (const term of ['for Jane Doe, 12 Main Street', 'mail jane@example.com', 'call 714 555 0100', 'order 4471002233', 'see https://example.com/x', 'ship to sw1a1aa', 'my name is Jane']) {
    const { data } = await call('case_consult', { caseId, terms: [term] });
    assert.equal(data.error, 'invalid_input', term);
    assert.ok(!data.message.includes(term), term);
  }
  const named = await withTruth(stub, { item: { ...item, name: 'MacBook for Dr. Jane Doe' } });
  assert.equal((await named.call('case_consult', { caseId: named.caseId, terms: ['battery'] })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
  // Ordinary product terms pass.
  const ok = await call('case_consult', { caseId, terms: ['24GB memory', '1 TB drive', 'M5 Pro 18-core', 'best way to run local AI models'] });
  assert.equal(ok.data.status, 'preview');
});

test('formatted phone numbers are blocked before preview or approval for both Truth Graph tools', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const number of ['(212) 555-0199', '+1 (212)555.0199', '(212) 555 0199', '(212) 555 - 0199',
    '212–555–0199', '+44 20 7946 0958', '+33 1 23 45 67 89']) {
    const text = `call ${number}`;
    for (const [tool, args, approval] of [
      ['case_consult', { terms: [text] }, `MacBook Pro 16-inch (new). Weighing: ${text}.`],
      ['case_check_claim', { claim: text }, text],
    ] as const) {
      for (const approved of [undefined, approval]) {
        const { data } = await call(tool, { caseId, ...args, approved });
        assert.equal(data.error, 'invalid_input', tool);
        assert.ok(!JSON.stringify(data).includes(number));
      }
    }
  }
  assert.deepEqual(stub.sent, []);
});

test('a shelf reached by alias gives no laws until the shopper confirms or corrects it', async () => {
  const stub = truthStub({ shelf: category => (category === 'keyboards'
    ? shelfAnswer({ category: 'computer-keyboards', resolvedBy: 'alias' }) : shelfAnswer({ category })) });
  const piano = { name: 'Nord Stage 4 88', mpn: 'NS4-88', shelf: { slug: 'keyboards', status: 'matched' }, variant: { condition: 'new' } };
  const { call, caseId } = await withTruth(stub, { item: piano });
  const first = (await call('case_ground_shelf', { caseId })).data;
  assert.deepEqual([first.status, first.shelf, first.resolvedShelf, first.resolvedBy, first.laws], ['confirm_shelf', { slug: 'keyboards', status: 'unresolved' }, 'computer-keyboards', 'alias', undefined]);
  // Nothing from the wrong shelf was kept.
  await call('case_record_offer', { caseId, ...offer('store', 300000, 24000, { offered: { mpn: 'NS4-88', variant: { condition: 'new' }, evidence: 'e1' } }) });
  const cited = await call('case_check_eligibility', { caseId, pathId: 'store', evidence: [],
    eligibility: { state: 'eligible', rule: 'x', evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', effectiveOn: '2026-12-01' } });
  assert.equal(cited.data.error, 'invalid_case');
  const corrected = (await call('case_ground_shelf', { caseId, shelf: 'stage-pianos' })).data;
  assert.deepEqual([corrected.status, corrected.shelf, corrected.laws.length], ['ok', { slug: 'stage-pianos', status: 'matched' }, 1]);
  assert.deepEqual(stub.sent, [{ tool: 'ground', category: 'keyboards' }, { tool: 'ground', category: 'stage-pianos' }]);
});

test('an answer that does not say how the shelf was reached is treated as unconfirmed', async () => {
  const stub = truthStub({ shelf: () => shelfAnswer({ resolvedBy: null }) });
  const { call, caseId } = await withTruth(stub);
  assert.equal((await call('case_ground_shelf', { caseId })).data.status, 'confirm_shelf');
});

test('an uncovered shelf names nearby shelves and leaves the case shelf unresolved', async () => {
  const stub = truthStub({ shelf: () => ({ status: 'not_covered', reason: 'shelf_not_served', nearestShelves: ['laptops', 'tv-displays'] }) });
  const { call, caseId } = await withTruth(stub);
  const { data, isError } = await call('case_ground_shelf', { caseId });
  assert.equal(isError, false);
  assert.deepEqual(data, { caseId, status: 'not_covered', shelf: { slug: 'laptops', status: 'unresolved' }, reason: 'shelf_not_served', nearestShelves: ['laptops', 'tv-displays'],
    note: 'No category guidance is available for this shelf. A nearby shelf applies only if the shopper confirms it; pass it as "shelf".' });
});

test('a case shelf that is not a slug is never sent', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { item: { ...item, shelf: { slug: 'Laptops for Jane', status: 'matched' } } });
  assert.equal((await call('case_ground_shelf', { caseId })).data.error, 'invalid_input');
  assert.equal((await call('case_ground_shelf', { caseId, shelf: 'Not A Slug' })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});

test('guidance that fails or is not configured is a tool error, never an empty answer', async () => {
  for (const [error, code] of [[new TruthError('rate_limited', '2026-12-16T00:00:00Z'), 'rate_limited'], [new TruthError('access'), 'access'], [new Error('boom'), 'unavailable']] as const) {
    const truth: TruthSource = { consult: async () => { throw error; }, ground: async () => { throw error; }, check: async () => { throw error; } };
    const { call, caseId } = await withTruth({ truth });
    const result = await call('case_ground_shelf', { caseId });
    assert.deepEqual([result.isError, result.data.error], [true, code]);
  }
  const { call, caseId } = await opened();
  for (const [tool, args] of [['case_ground_shelf', {}], ['case_consult', { terms: ['battery'] }], ['case_check_claim', { claim: 'x is y' }]] as const) {
    assert.equal((await call(tool, { caseId, ...args })).data.error, 'not_configured', tool);
  }
});

const checkId = 'chk_' + 'a'.repeat(32);
const gradedClaim = { index: 0, text: 'Example claim.', state: 'checked_not_settled' as const, plainTruth: 'Not settled.', whatWouldChange: 'A primary record.', condition: 'Only at full brightness.', qualifier: null, reason: null, reuseUntil: '2027-01-06T00:00:00.000Z' };

test('a claim check shows the text first, strips link queries, and starts only once approved', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  const claim = 'This model has an OLED panel: https://www.best-buy.example/site/macbook/6534615.p?skuId=6534615&ref=abc#specs';
  const sentText = 'This model has an OLED panel: https://www.best-buy.example/site/macbook/6534615.p';
  const preview = (await call('case_check_claim', { caseId, claim })).data;
  assert.deepEqual([preview.status, preview.claim], ['preview', sentText]);
  // Space around the claim is not part of the text to approve.
  assert.equal((await call('case_check_claim', { caseId, claim: ` ${claim}\n` })).data.claim, sentText);
  assert.deepEqual(stub.sent, []);
  assert.equal((await call('case_check_claim', { caseId, claim, approved: claim })).data.error, 'invalid_input');
  const started = (await call('case_check_claim', { caseId, claim, approved: sentText })).data;
  assert.deepEqual([started.status, started.checkId, started.retryAfterMs], ['pending', checkId, 3000]);
  assert.deepEqual(stub.sent, [{ tool: 'check', claim: sentText, category: 'laptops' }]);
});

test('a claim with personal details or a non-https link is refused and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const claim of ['Jane at jane@example.com says it lasts 20 hours', 'Rep at 12 Main Street said it is unbinned', 'See http://example.com/specs', 'See https://user:secret@example.com/specs', 'Order 4471002233 includes AppleCare']) {
    assert.equal((await call('case_check_claim', { caseId, claim })).data.error, 'invalid_input', claim);
  }
  // A link that is not plain https, including one that does not parse, says so rather than
  // reading as some other personal detail, and is never previewed with its query.
  for (const claim of ['See http://example.com/specs', 'See https://exa%zz.example/p?session=example-only']) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.error, 'invalid_input', claim);
    assert.match(data.message, /plain https link/, claim);
  }
  assert.deepEqual(stub.sent, []);
});

test('a check is polled by its own case only, not before the provider asked, and its grades become evidence', async () => {
  let clock = Date.parse('2026-12-14T02:00:00Z');
  const stub = truthStub({ check: input => ('checkId' in input ? { status: 'graded', checkId, claims: [gradedClaim] } : { status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub, {}, { now: () => new Date(clock) });
  assert.equal((await call('case_check_claim', { caseId, checkId })).data.error, 'not_found');
  await call('case_check_claim', { caseId, claim: 'Example claim.' });
  await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' });
  const early = (await call('case_check_claim', { caseId, checkId })).data;
  assert.deepEqual([early.status, early.retryAfterMs], ['pending', 3000]);
  assert.equal(stub.sent.length, 1);
  clock += 3000;
  const { data } = await call('case_check_claim', { caseId, checkId });
  assert.deepEqual(stub.sent[1], { tool: 'check', checkId });
  assert.deepEqual(data, {
    caseId, status: 'graded', checkId, source: 'Axioms.ai Truth Graph',
    claims: [{ evidence: 'claim:1.1', ...gradedClaim }],
    note: 'Only "verified" and "failed_check" are findings. Every other state means the claim was not settled, and says nothing for or against it.',
  });
  const other = await withTruth(stub);
  assert.equal((await other.call('case_check_claim', { caseId: other.caseId, checkId })).data.error, 'not_found');
  // A finished check answers from the case without another call.
  assert.equal((await call('case_check_claim', { caseId, checkId })).data.status, 'graded');
  assert.equal(stub.sent.length, 2);
});

test('new claim checks stop at the allowance; previews and polls do not count', async () => {
  const stub = truthStub({ check: () => ({ status: 'not_covered', reason: 'record not fetched' }) });
  const { call, caseId } = await withTruth(stub, {}, { claimLimit: 1 });
  await call('case_check_claim', { caseId, claim: 'Claim one.' });
  const first = (await call('case_check_claim', { caseId, claim: 'Claim one.', approved: 'Claim one.' })).data;
  assert.deepEqual([first.status, first.reason], ['not_covered', 'record not fetched']);
  await call('case_check_claim', { caseId, claim: 'Claim two.' });
  assert.equal((await call('case_check_claim', { caseId, claim: 'Claim two.', approved: 'Claim two.' })).data.error, 'allowance_used');
  assert.equal(stub.sent.length, 1);
});

test('a price-match brief gives the competitor price net of its recorded discount, with the discount source', async () => {
  const { call, caseId } = await opened();
  const competitor = offer('micro-center', 100000, 7000);
  (competitor.path.lines as Record<string, unknown>[]).push({ kind: 'discount', cents: 10000, status: 'confirmed', evidence: 'mc-ad' });
  competitor.evidence = [evidence('e1'), evidence('mc-ad', 'https://microcenter.example/ad')];
  await call('case_record_offer', { caseId, ...competitor });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 90000, 7000, { channel: 'price_match', matches: 'micro-center' }) });
  const { priceMatch } = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data;
  assert.deepEqual([priceMatch.itemCents, priceMatch.discountCents, priceMatch.netItemCents], [100000, 10000, 90000]);
  assert.ok(priceMatch.sources.some((s: any) => s.id === 'mc-ad'));
  // An unknown discount amount leaves the net price unknown rather than showing the full price as the price to match.
  (competitor.path.lines as Record<string, unknown>[]).at(-1)!.cents = null;
  (competitor.path.lines as Record<string, unknown>[]).at(-1)!.status = 'unknown';
  await call('case_record_offer', { caseId, ...competitor });
  const unknown = (await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.priceMatch;
  assert.deepEqual([unknown.itemCents, unknown.discountCents, unknown.netItemCents], [100000, null, null]);
});

// The capped checkout lookup and outcome reporting, through a stand-in source. All values are invented.
const revealLink = 'https://simplycodes.com/reveal?a=2&a=1&ref=x%2Fy';
function codesFound(extra: Partial<MerchantLookup> = {}): MerchantLookup {
  return {
    mode: 'live', merchant: 'best-buy.example', state: 'offers', capsule: 'Illustrative store-level evidence.', channels: ['web'], caveats: [],
    evidenceAt: '2026-12-13T18:00:00Z', freshness: 'measured', checkoutLink: 'https://www.best-buy.example/cart?promo=1',
    offers: [
      { title: 'Example offer A', testStatus: 'green', testedAt: '2026-12-12T12:00:00Z', destination: revealLink, linkKind: 'reveal_code', codeRef: 'synthetic-ref-a', percentOff: 10, minimumSpendCents: null, endsOn: null },
      { title: 'Example offer B', testStatus: 'yellow', testedAt: null, destination: 'https://elsewhere.example/offer', linkKind: 'reveal_code', codeRef: null, percentOff: null, minimumSpendCents: 5000, endsOn: '2026-12-31' },
    ],
    deals: [], store: { verdict: 'VERIFIED_OK', workingCount: 2, lastTestedAt: '2026-12-12T12:00:00Z', stale: false },
    ...extra,
  };
}
function checkoutStub(answer: (domain: string) => MerchantLookup = () => codesFound(), report: (...args: [string, string, Outcome]) => void = () => {}) {
  const lookups: string[] = [], reports: [string, string, Outcome][] = [];
  const checkout: CheckoutSource = {
    async lookupMerchant(domain) { lookups.push(domain); return answer(domain); },
    async report(merchant, codeRef, outcome) { reports.push([merchant, codeRef, outcome]); report(merchant, codeRef, outcome); },
  };
  return { checkout, lookups, reports };
}
async function withCheckout(stub: { checkout: CheckoutSource }, extra: Extra = {}, stores?: Stores) {
  const session = await connect(stores, undefined, undefined, { checkout: stub.checkout, ...extra });
  const { data } = await session.call('case_open', { item, context });
  const caseId = data.caseId as string;
  await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  return { ...session, caseId };
}

test('a code check sends one lookup for the one seller and returns the offers in the provider order, without code references', async () => {
  const stub = checkoutStub();
  const { call, caseId } = await withCheckout(stub);
  const { data, isError } = await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal(isError, false);
  assert.deepEqual(stub.lookups, ['best-buy.example']);
  assert.deepEqual(data, {
    caseId, pathId: 'best-buy', domain: 'best-buy.example', source: 'SimplyCodes', state: 'offers', evidence: 'codes:best-buy.example:1',
    checkedAt: '2026-12-14T02:00:00.000Z', evidenceAt: '2026-12-13T18:00:00Z', freshness: 'measured', channels: ['web'],
    summary: 'SimplyCodes lists 2 offers for this store.',
    offers: [
      { offerId: 'offer:1.1', title: 'Example offer A', testStatus: 'green', testedAt: '2026-12-12T12:00:00Z', link: revealLink, linkKind: 'reveal_code', percentOff: 10, minimumSpendCents: null, endsOn: null, canReport: true },
      // A link to a host that is neither the seller nor SimplyCodes is not served.
      { offerId: 'offer:1.2', title: 'Example offer B', testStatus: 'yellow', testedAt: null, link: null, linkKind: null, percentOff: null, minimumSpendCents: 5000, endsOn: '2026-12-31', canReport: false },
    ],
    deals: [], checkoutLink: 'https://www.best-buy.example/cart?promo=1',
    store: { verdict: 'VERIFIED_OK', workingCount: 2, lastTestedAt: '2026-12-12T12:00:00Z', stale: false },
    scope: 'Savings checks cover the store. Confirm whether this product qualifies at checkout.',
    note: 'An offer is evidence that a code was recently tested at this store, not a saving on this cart. State a saving only from the cart total before and after a code is applied. Give the shopper each link exactly as returned. SimplyCodes may earn a commission.',
  });
  assert.ok(!JSON.stringify(data).includes('synthetic-ref-a'));
});

test('an out-of-date negative code check keeps its freshness and the provider date, so the brief can tell it from a current one', async () => {
  const stub = checkoutStub(() => codesFound({ state: 'empty', offers: [], freshness: 'stale', evidenceAt: '2026-11-01T00:00:00Z', store: null }));
  const { call, caseId } = await withCheckout(stub);
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  const { codeCheck } = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
  assert.deepEqual([codeCheck.state, codeCheck.freshness, codeCheck.evidenceAt, codeCheck.checkedAt], ['empty', 'stale', '2026-11-01T00:00:00Z', '2026-12-14T02:00:00.000Z']);
});

test('a provider date the deals adapter accepts, such as a bare day or an offset without a colon, is kept with the case', async () => {
  for (const date of ['2026-12-12', '2026-12-12T08:30Z', '2026-12-12T08:30:00+0000']) {
    const stub = checkoutStub(() => codesFound({ state: 'empty', offers: [], evidenceAt: date, store: { verdict: 'VERIFIED_OK', workingCount: 1, lastTestedAt: date, stale: false } }));
    const stores = { checkStore: async () => ({ verdict: 'VERIFIED_OK' as const, workingCount: 1, lastTestedAt: date, stale: false }) };
    const { call, caseId } = await withCheckout(stub, {}, stores);
    const checked = await call('case_check_stores', { caseId, pathIds: ['best-buy'] });
    assert.ok(!checked.isError, `${date}: ${JSON.stringify(checked.data)}`);
    const looked = await call('case_check_codes', { caseId, pathId: 'best-buy' });
    assert.ok(!looked.isError, `${date}: ${JSON.stringify(looked.data)}`);
    const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
    assert.deepEqual([brief.codeCheck.evidenceAt, brief.storeCheck.lastTestedAt], [date, date], date);
  }
});

test('a code check is kept with the case as dated evidence without any link, and shows in the checkout brief', async () => {
  const stub = checkoutStub();
  const { call, caseId } = await withCheckout(stub);
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data.codeCheck, 'not_checked');
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
  assert.deepEqual(brief.codeCheck, {
    source: 'SimplyCodes', scope: 'Savings checks cover the store. Confirm whether this product qualifies at checkout.',
    summary: 'SimplyCodes lists 2 offers for this store.', freshness: 'measured', evidenceAt: '2026-12-13T18:00:00Z',
    state: 'offers', offers: 2, channels: ['web'], checkedAt: '2026-12-14T02:00:00.000Z', evidence: 'codes:best-buy.example:1' });
  const cited = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [],
    eligibility: { state: 'eligible', rule: 'Public price', evidence: 'codes:best-buy.example:1', effectiveOn: '2026-12-01' } });
  assert.equal(cited.isError, false);
  const source = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data.sources.find((e: any) => e.id === 'codes:best-buy.example:1');
  assert.deepEqual([source.source, source.url], ['simplycodes', null]);
});

test('a code check for a www seller serves links to its bare domain too, and to no other host', async () => {
  const stub = checkoutStub(() => codesFound({ merchant: 'www.best-buy.example', checkoutLink: 'https://best-buy.example/cart',
    offers: [{ ...codesFound().offers[0], destination: 'https://shop.best-buy.example/offer' }] }));
  const session = await connect(undefined, undefined, undefined, { checkout: stub.checkout });
  const caseId = (await session.call('case_open', { item, context })).data.caseId;
  await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000, { domain: 'www.best-buy.example' }) });
  const { data } = await session.call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal(data.checkoutLink, 'https://best-buy.example/cart');
  assert.equal(data.offers[0].link, null);
});

test('a scoped negative names the channels it covers and never says no codes exist', async () => {
  const stub = checkoutStub(() => codesFound({ state: 'scoped_negative', channels: ['web', 'app'], offers: [], checkoutLink: null }));
  const { call, caseId } = await withCheckout(stub);
  const { data } = await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal(data.summary, 'SimplyCodes found no offers in the channels it checked: web, app. That does not mean no code exists.');
  for (const [state, expected] of [['untested', /no claim either way/], ['withheld', /no claim either way/], ['unresolved', /does not list this store/], ['empty', /lists no code offers/]] as const) {
    const other = await withCheckout(checkoutStub(() => codesFound({ state, offers: [], checkoutLink: null, channels: [] })));
    assert.match((await other.call('case_check_codes', { caseId: other.caseId, pathId: 'best-buy' })).data.summary, expected, state);
  }
});

test('a store check that found no working codes does not stand in for the code check', async () => {
  const stub = checkoutStub();
  const stores = { checkStore: async () => ({ verdict: 'CONFIDENT_NO' as const, workingCount: 0, lastTestedAt: null, stale: false }) };
  const { call, caseId } = await withCheckout(stub, {}, stores);
  await call('case_check_stores', { caseId, pathIds: ['best-buy'] });
  assert.deepEqual(stub.lookups, []);
  assert.equal((await call('case_check_codes', { caseId, pathId: 'best-buy' })).data.state, 'offers');
  assert.deepEqual(stub.lookups, ['best-buy.example']);
});

test('an offer recorded while a store or code check is in flight is kept, and so is the check', async () => {
  const gate = Promise.withResolvers<void>();
  const stores = { checkStore: async () => { await gate.promise; return working; } };
  const stub = checkoutStub(() => codesFound());
  const slow: CheckoutSource = { ...stub.checkout, async lookupMerchant(domain) { await gate.promise; return stub.checkout.lookupMerchant(domain); } };
  const { call, caseId } = await withCheckout({ checkout: slow }, {}, stores);
  const storeCheck = call('case_check_stores', { caseId, pathIds: ['best-buy'] });
  const codeCheck = call('case_check_codes', { caseId, pathId: 'best-buy' });
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  gate.resolve();
  assert.equal((await storeCheck).isError, false);
  assert.equal((await codeCheck).isError, false);
  assert.equal((await call('case_compare', { caseId })).data.first, 'micro-center');
  const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
  assert.equal(brief.codeCheck.state, 'offers');
  assert.deepEqual(brief.storeCheck, codesFound().store);
});

test('code checks stop at the allowance, count failures, and send nothing when refused or not configured', async () => {
  let fail = true;
  const stub = checkoutStub(() => { if (fail) throw new DealsError(429, 'rate_limited', 45); return codesFound(); });
  const { call, caseId } = await withCheckout(stub, { checkoutLimit: 2 });
  await call('case_record_offer', { caseId, ...offer('odd', 300000, 24000, { domain: 'not a host' }) });
  assert.equal((await call('case_check_codes', { caseId, pathId: 'odd' })).data.error, 'invalid_input');
  assert.equal((await call('case_check_codes', { caseId, pathId: 'nowhere' })).data.error, 'not_found');
  assert.deepEqual(stub.lookups, []);
  const limited = (await call('case_check_codes', { caseId, pathId: 'best-buy' })).data;
  assert.equal(limited.error, 'rate_limited');
  assert.match(limited.message, /45 seconds/);
  fail = false;
  assert.equal((await call('case_check_codes', { caseId, pathId: 'best-buy' })).isError, false);
  assert.equal((await call('case_check_codes', { caseId, pathId: 'best-buy' })).data.error, 'allowance_used');
  assert.equal(stub.lookups.length, 2);
  const plain = await opened();
  await plain.call('case_record_offer', { caseId: plain.caseId, ...offer('best-buy', 300000, 24000) });
  assert.equal((await plain.call('case_check_codes', { caseId: plain.caseId, pathId: 'best-buy' })).data.error, 'not_configured');
  assert.equal((await plain.call('case_report_outcome', { caseId: plain.caseId, offerId: 'offer:1.1', outcome: 'worked' })).data.error, 'not_configured');
});

test('an outcome is reported once, for the offer the case was served, with the reference the server kept', async () => {
  const stub = checkoutStub();
  const { call, caseId } = await withCheckout(stub);
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  const first = await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'failed' });
  assert.deepEqual(first.data, { caseId, offerId: 'offer:1.1', outcome: 'failed', status: 'recorded' });
  assert.deepEqual(stub.reports, [['best-buy.example', 'synthetic-ref-a', 'failed']]);
  // The same report again answers from the record; a different outcome is refused.
  assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'failed' })).data.status, 'recorded');
  assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'worked' })).data.error, 'conflict');
  assert.equal(stub.reports.length, 1);
});

test('an outcome is refused for an offer the case was not served or that carries no reference', async () => {
  const stub = checkoutStub();
  const { call, caseId } = await withCheckout(stub);
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  // A second case on the same server cannot report on the first case's offer.
  const otherCase = (await call('case_open', { item, context })).data.caseId;
  assert.equal((await call('case_report_outcome', { caseId: otherCase, offerId: 'offer:1.1', outcome: 'worked' })).data.error, 'not_found');
  assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:9.9', outcome: 'worked' })).data.error, 'not_found');
  assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.2', outcome: 'worked' })).data.error, 'not_available');
  assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'maybe' })).data.error, 'invalid_input');
  assert.deepEqual(stub.reports, []);
});

test('a report that fails is never sent again: a timeout is unknown, a refusal is access', async () => {
  for (const [error, status] of [[new DealsError(504, 'unavailable'), 'unknown'], [new DealsError(403, 'access'), 'access'], [new Error('boom'), 'unknown']] as const) {
    const stub = checkoutStub(undefined, () => { throw error; });
    const { call, caseId } = await withCheckout(stub);
    await call('case_check_codes', { caseId, pathId: 'best-buy' });
    assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'worked' })).data.status, status);
    assert.equal((await call('case_report_outcome', { caseId, offerId: 'offer:1.1', outcome: 'worked' })).data.status, status);
    assert.equal(stub.reports.length, 1);
  }
});

test('an out-of-date negative makes no claim either way, and out-of-date offers say so', async () => {
  for (const state of ['scoped_negative', 'empty'] as const) {
    const stale = await withCheckout(checkoutStub(() => codesFound({ state, freshness: 'stale', offers: [], checkoutLink: null })));
    const args = { caseId: stale.caseId, pathId: 'best-buy' };
    const result = (await stale.call('case_check_codes', args)).data;
    assert.equal(result.summary, 'SimplyCodes has no claim either way for this store.', state);
    const receipt = (await stale.call('case_checkout_brief', args)).data.codeCheck;
    for (const key of ['freshness', 'evidenceAt', 'checkedAt', 'source', 'scope', 'summary']) assert.equal(receipt[key], result[key]);
  }
  const offers = await withCheckout(checkoutStub(() => codesFound({ freshness: 'stale' })));
  assert.match((await offers.call('case_check_codes', { caseId: offers.caseId, pathId: 'best-buy' })).data.summary, /2 offers.*may be out of date/);
});

test('an unknown eligibility needs no rule, and any other state is refused without one', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const unknown = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [], eligibility: { state: 'unknown' } });
  assert.deepEqual(unknown.data, { caseId, pathId: 'best-buy', ranked: false, reason: 'unknown_eligibility' });
  const bare = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [], eligibility: { state: 'eligible' } });
  assert.equal(bare.data.error, 'invalid_case');
  assert.match(bare.data.message, /needs rule, evidence and effectiveOn/);
});

test('a consult question does not repeat a configuration the item name already states', async () => {
  const stub = truthStub();
  const named = { ...item, name: 'MacBook Pro 16-inch, M5 Pro, 24GB memory', variant: { condition: 'new', configuration: 'M5 Pro, 24GB memory' } };
  const { call, caseId } = await withTruth(stub, { item: named });
  assert.equal((await call('case_consult', { caseId, terms: ['battery life'] })).data.question, 'MacBook Pro 16-inch, M5 Pro, 24GB memory (new). Weighing: battery life.');
  const other = await withTruth(stub, { item: { ...item, variant: { condition: 'new', configuration: '48GB memory' } } });
  assert.equal((await other.call('case_consult', { caseId: other.caseId, terms: ['battery life'] })).data.question, 'MacBook Pro 16-inch (new, 48GB memory). Weighing: battery life.');
});

// Offer leads from one shopping search, through a stand-in source. All values are invented.
const lead = (extra: Partial<OfferLead> = {}): OfferLead => ({ seller: 'Kitchen A', domain: 'kitchen-a.example', title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://www.kitchen-a.example/p/1?utm=1&session=abc',
  priceCents: 299900, condition: 'unspecified', namesPartNumber: true, ...extra });
function offerStub(answer: () => OfferLead[] = () => [lead()]) {
  const asked: OfferQuery[] = [];
  const offers: OfferSource = { async find(query) { asked.push(query); return answer(); } };
  return { offers, asked };
}
async function withOffers(stub: { offers: OfferSource }, opened: { item?: Record<string, unknown>; context?: Record<string, unknown> } = {}, extra: Extra = {}) {
  const session = await connect(undefined, undefined, undefined, { offers: stub.offers, ...extra });
  const { data } = await session.call('case_open', { item: opened.item ?? item, context: opened.context ?? context });
  return { ...session, caseId: data.caseId as string };
}

test('an offer search sends the item name, part number, country and currency once, and returns leads without recording any path', async () => {
  const stub = offerStub(() => [lead(), lead({ seller: 'Shop B', domain: null, url: 'https://www.google.com/shopping/product/9', priceCents: null, namesPartNumber: false })]);
  const { call, caseId } = await withOffers(stub, { context: { ...context, destination: { country: 'US', region: 'CA', postalCode: '92780' } } });
  const { data, isError } = await call('case_find_offers', { caseId });
  assert.equal(isError, false);
  assert.deepEqual(stub.asked, [{ text: 'MacBook Pro 16-inch MX4Q3LL/A', partNumber: MPN, country: 'US', currency: 'USD' }]);
  assert.deepEqual(data, {
    caseId, status: 'found', source: 'web search', observedAt: '2026-12-14T02:00:00.000Z', query: 'MacBook Pro 16-inch MX4Q3LL/A', currency: 'USD',
    leads: [
      { evidence: 'lead:1.1', seller: 'Kitchen A', domain: 'kitchen-a.example', title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://www.kitchen-a.example/p/1?utm=1&session=abc', priceCents: 299900, condition: 'unspecified', namesPartNumber: true },
      { evidence: 'lead:1.2', seller: 'Shop B', domain: null, title: 'MacBook Pro 16-inch MX4Q3LL/A', url: 'https://www.google.com/shopping/product/9', priceCents: null, condition: 'unspecified', namesPartNumber: false },
    ],
    note: 'These are leads from one web search, not confirmed offers. A listed price can be out of date and leaves out tax, shipping and fees, and a listing says nothing about stock. A lead becomes a choice only after the seller\'s own page or cart confirms the part number, condition and price. If you record one before that, record its price as estimated and everything it does not show as unknown. A lead without a seller domain needs the seller\'s own site found first.',
  });
  // No path was recorded.
  assert.deepEqual((await call('case_compare', { caseId })).data.unranked, []);
});

test('a lead is kept as dated search evidence whose stored link has no query string', async () => {
  const { call, caseId } = await withOffers(offerStub());
  await call('case_find_offers', { caseId });
  const recorded = offer('kitchen-a', 299900, 24000);
  recorded.path.offered.evidence = 'lead:1.1';
  (recorded.path.lines as Record<string, unknown>[])[0].status = 'estimated';
  assert.equal((await call('case_record_offer', { caseId, ...recorded })).isError, false);
  const source = (await call('case_checkout_brief', { caseId, pathId: 'kitchen-a' })).data.sources.find((e: any) => e.id === 'lead:1.1');
  assert.deepEqual(source, { id: 'lead:1.1', source: 'search', url: 'https://www.kitchen-a.example/p/1', observedAt: '2026-12-14T02:00:00.000Z' });
});

test('a search that finds nothing says so, and a later search never rewrites earlier leads', async () => {
  let found: OfferLead[] = [];
  const { call, caseId } = await withOffers(offerStub(() => found));
  const empty = (await call('case_find_offers', { caseId })).data;
  assert.deepEqual([empty.status, empty.leads, empty.observedAt], ['none_found', [], '2026-12-14T02:00:00.000Z']);
  found = [lead()];
  assert.equal((await call('case_find_offers', { caseId })).data.leads[0].evidence, 'lead:2.1');
});

test('the search text is built from the item only: personal details and odd part numbers are refused unsent, and a GTIN stands in for a missing part number', async () => {
  const stub = offerStub();
  const named = await withOffers(stub, { item: { ...item, name: 'MacBook for Dr. Jane Doe, 12 Main Street' } });
  assert.equal((await named.call('case_find_offers', { caseId: named.caseId })).data.error, 'invalid_input');
  const odd = await withOffers(stub, { item: { ...item, mpn: 'see https://example.com' } });
  assert.equal((await odd.call('case_find_offers', { caseId: odd.caseId })).data.error, 'invalid_input');
  assert.deepEqual(stub.asked, []);
  const { mpn, ...noMpn } = item;
  const gtin = await withOffers(stub, { item: { ...noMpn, gtin: '00195949000000' } });
  await gtin.call('case_find_offers', { caseId: gtin.caseId });
  assert.deepEqual(stub.asked, [{ text: 'MacBook Pro 16-inch 00195949000000', partNumber: '00195949000000', country: 'US', currency: 'USD' }]);
});

test('offer searches reject postal codes in the final query before calling the provider', async () => {
  const stub = offerStub();
  const { mpn, ...withoutMpn } = item;
  for (const product of [
    { ...item, mpn: '00000' },
    { ...item, mpn: 'MODEL-00-000' },
    { ...withoutMpn, gtin: '00195949000000' },
    { ...item, name: 'Laptop 00', mpn: '000' },
  ]) {
    const { call, caseId } = await withOffers(stub, { item: product, context: { ...context, destination: { country: 'US', postalCode: '00000' } } });
    assert.equal((await call('case_find_offers', { caseId })).data.error, 'invalid_input');
  }
  assert.deepEqual(stub.asked, []);
});

test('offer searches stop at the allowance, count failures, and fail as tool errors', async () => {
  let error: Error | null = new OfferError('rate_limited', 30);
  const stub = { offers: { async find() { if (error) throw error; return [lead()]; } } as OfferSource };
  const { call, caseId } = await withOffers(stub, {}, { offerSearchLimit: 3 });
  const limited = (await call('case_find_offers', { caseId })).data;
  assert.equal(limited.error, 'rate_limited');
  assert.match(limited.message, /30 seconds/);
  error = new OfferError('access');
  assert.equal((await call('case_find_offers', { caseId })).data.error, 'access');
  error = null;
  assert.equal((await call('case_find_offers', { caseId })).data.status, 'found');
  assert.equal((await call('case_find_offers', { caseId })).data.error, 'allowance_used');
  const plain = await opened();
  assert.equal((await plain.call('case_find_offers', { caseId: plain.caseId })).data.error, 'not_configured');
});

test('a claim link loses its whole query even when its path has an apostrophe or a bracket', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  for (const [claim, expected] of [
    ["Rated 18 hours: https://retailer.example/manufacturer's-laptop?session=example-only", "Rated 18 hours: https://retailer.example/manufacturer's-laptop"],
    ['Rated 18 hours (see https://retailer.example/p?session=example-only).', 'Rated 18 hours (see https://retailer.example/p).'],
    ['Rated 18 hours: https://retailer.example/laptop_(2026)?ref=abc#specs', 'Rated 18 hours: https://retailer.example/laptop_(2026)'],
    ["Its label reads 'https://retailer.example/p?session=example-only'.", "Its label reads 'https://retailer.example/p'."],
  ]) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.claim, expected, claim);
    assert.doesNotMatch(data.claim, /session|ref=|#specs/);
  }
  assert.deepEqual(stub.sent, []);
});

test('a claim link glued to a word, or written with a stray or backward slash, still loses its whole query', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  for (const [claim, expected] of [
    ['Rated 18 hours, listed athttps://retailer.example/p?session=example-only', 'Rated 18 hours, listed athttps://retailer.example/p'],
    ['Rated 18 hours: link_https://retailer.example/p?session=example-only', 'Rated 18 hours: link_https://retailer.example/p'],
    ['Rated 18 hours: https:/retailer.example/p?session=example-only', 'Rated 18 hours: https://retailer.example/p'],
    ['Rated 18 hours: https:\\\\retailer.example\\p?session=example-only', 'Rated 18 hours: https://retailer.example/p'],
  ]) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.claim, expected, claim);
    await call('case_check_claim', { caseId, claim, approved: data.claim });
  }
  assert.equal(stub.sent.length, 4);
  for (const sent of stub.sent) assert.doesNotMatch(JSON.stringify(sent), /session/);
});

test('two paths at the same seller, spelled differently, get one store check', async () => {
  const asked: string[] = [];
  const { call, caseId } = await opened({ checkStore: async (domain: string) => { asked.push(domain); return { verdict: 'VERIFIED_OK' as const, workingCount: 1, lastTestedAt: null, stale: false }; } });
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000, { domain: 'bestbuy.example' }) });
  await call('case_record_offer', { caseId, ...offer('best-buy-match', 290000, 23000, { domain: ' BESTBUY.EXAMPLE ' }) });
  const { data } = await call('case_check_stores', { caseId, pathIds: ['best-buy', 'best-buy-match'] });
  assert.deepEqual(asked, ['bestbuy.example']);
  assert.deepEqual(data.results.map((r: any) => [r.pathId, r.status]), [['best-buy', 'checked'], ['best-buy-match', 'checked']]);
  // Each path's brief shows the answer, whichever spelling it uses.
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'best-buy-match' })).data.storeCheck.workingCount, 1);
});

test('approval requires the current case, tool, shelf and exact one-use preview', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const claim = 'Example claim.';
  const terms = ['battery life', 'sustained compute'];
  const send = () => call('case_check_claim', { caseId, claim, approved: claim });
  assert.equal((await send()).data.error, 'invalid_input');
  assert.equal((await call('case_consult', { caseId, terms, approved: question })).data.error, 'invalid_input');
  await call('case_consult', { caseId, terms });
  assert.equal((await call('case_consult', { caseId, terms, shelf: 'phones', approved: question })).data.error, 'invalid_input');
  await call('case_check_claim', { caseId, claim });
  const other = (await call('case_open', { item, context })).data.caseId;
  assert.equal((await call('case_check_claim', { caseId: other, claim, approved: claim })).data.error, 'invalid_input');
  assert.equal((await send()).isError, false);
  assert.equal((await send()).data.error, 'invalid_input');
  assert.equal(stub.sent.length, 1);
});

const postalContext = { ...context, destination: { country: 'US', postalCode: '00000' } };
test('reject personal details in retained product links and shelf slugs', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { context: postalContext });
  for (const path of ['00000', '%30%30%30%30%30', 'name%40shop.example', '12-Main-Street']) {
    const claim = 'Laptop https://shop.example/product/' + path;
    assert.equal((await call('case_check_claim', { caseId, claim })).data.error, 'invalid_input');
    assert.equal((await call('case_check_claim', { caseId, claim, approved: claim })).data.error, 'invalid_input');
  }
  assert.equal((await call('case_ground_shelf', { caseId, shelf: 'item-00000' })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});

test('validate every seller host before any store check', async () => {
  const asked: string[] = [];
  const { call } = await connect({ checkStore: async domain => { asked.push(domain); return null; } });
  const caseId = (await call('case_open', { item, context: postalContext })).data.caseId;
  await call('case_record_offer', { caseId, ...offer('a', 200, 5) });
  for (const domain of ['not a seller', '00000.shop.example']) {
    await call('case_record_offer', { caseId, ...offer('b', 200, 5, { domain }) });
    assert.equal((await call('case_check_stores', { caseId, pathIds: ['a', 'b'] })).data.error, 'invalid_input');
  }
  assert.deepEqual(asked, []);
});

test('a conflicting evidence id cannot replace an earlier source', async () => {
  const { call, caseId } = await opened();
  const url = 'https://first.example/item';
  const first = { caseId, ...offer('first', 200, 5), evidence: [evidence('e1', url)] };
  assert.equal((await call('case_record_offer', first)).isError, false);
  assert.equal((await call('case_record_offer', first)).isError, false);
  const next = { caseId, ...offer('second', 100, 5), evidence: [evidence('e1', 'https://second.example/item')] };
  assert.equal((await call('case_record_offer', next)).isError, true);
  assert.equal((await call('case_checkout_brief', { caseId, pathId: 'first' })).data.sources[0].url, url);
  assert.equal((await call('case_compare', { caseId })).data.first, 'first');
});

test('category and search evidence cannot confirm identity, stock or price', async () => {
  const { call, caseId } = await opened();
  for (const source of ['truth_graph', 'search']) {
    for (const fact of ['identity', 'stock', 'price']) {
      const row = offer('first', 200, 5);
      row.evidence.push({ ...evidence('extra'), source });
      if (fact === 'identity') row.path.offered.evidence = 'extra';
      if (fact === 'stock') row.path.fulfilment.evidence = 'extra';
      if (fact === 'price') row.path.lines[0].evidence = 'extra';
      assert.equal((await call('case_record_offer', { caseId, ...row })).data.error, 'invalid_case');
    }
  }
});

test('recording and importing reject impossible days and imports reject private links', async () => {
  const { parseCase } = await import('../src/engine/load.ts');
  const { call, caseId } = await opened();
  const row = offer('seller', 120, 5);
  const record = { id: caseId, item, context, paths: [row.path], evidence: { e1: row.evidence[0] } };
  const parse = () => parseCase(JSON.stringify(record));
  const badContext = { ...context, purchaseOn: '2026-02-30' };
  assert.equal((await call('case_open', { item, context: badContext })).data.error, 'invalid_input');
  assert.throws(() => parseCase(JSON.stringify({ ...record, context: badContext })), /purchaseOn/);
  for (const value of ['yesterday', '2026-02-30T10:00:00Z', '2026-01-01T13:00:00']) {
    row.evidence[0].observedAt = value;
    assert.throws(parse, /observedAt/);
    assert.equal((await call('case_record_offer', { caseId, ...row })).data.error, 'invalid_input');
  }
  row.evidence[0].observedAt = '2024-02-29T23:15:00-08:00';
  const url = new URL('https://seller.example/offer');
  url.searchParams.set('x', '1');
  url.hash = 'fragment';
  row.evidence[0].url = url.href;
  row.evidence[0].text = 'See ' + url.href;
  assert.throws(parse, /evidence url/);
  row.evidence[0].url = 'file:///offer';
  assert.throws(parse, /evidence url/);
});

test('a sold out path gives its observation time in the comparison', async () => {
  const { call, caseId } = await opened();
  const row = offer('seller', 120, 5);
  row.path.fulfilment.stock = 'sold_out';
  await call('case_record_offer', { caseId, ...row });
  const result = (await call('case_compare', { caseId })).data;
  assert.equal(result.unranked[0].stockObservedAt, row.evidence[0].observedAt);
});

test('a partial list of channels cannot establish a scoped negative', async () => {
  for (const channels of [Array(11).fill('store'), ['web', 'x'.repeat(41)], ['']]) {
    const stub = checkoutStub(() => codesFound({ state: 'scoped_negative', channels, offers: [], checkoutLink: null }));
    const { caseId, call } = await withCheckout(stub);
    const args = { caseId, pathId: 'best-buy' };
    const result = (await call('case_check_codes', args)).data;
    assert.deepEqual(result.channels, []);
    assert.equal(result.summary, 'SimplyCodes has no claim either way for this store.');
    assert.equal((await call('case_checkout_brief', args)).data.codeCheck.summary, result.summary);
  }
});
