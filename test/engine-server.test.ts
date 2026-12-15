import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DealsError } from '../src/contract.ts';
import type { StoreCheck } from '../src/contract.ts';
import { PolicyError } from '../src/engine/policy.ts';
import type { PolicySource } from '../src/engine/policy.ts';
import { createCaseServer } from '../src/engine/server.ts';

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

async function connect(stores?: Stores, policy?: PolicySource, policyLimit?: number) {
  let n = 0;
  const server = createCaseServer({ newId: () => `case-${++n}`, stores, policy, policyLimit, now: () => new Date('2026-12-14T02:00:00Z') });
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
  assert.deepEqual(tools.map(t => t.name), ['case_open', 'case_record_offer', 'case_check_eligibility', 'case_compare', 'case_checkout_brief', 'case_check_stores', 'case_find_policy']);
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
  assert.deepEqual(facts, { competitor: 'micro-center', competitorDomain: 'micro-center.example', mpn: MPN, itemCents: 280000, stock: 'ready', method: 'pickup', place: null, observedAt: '2026-12-01T17:40:00Z' });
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
