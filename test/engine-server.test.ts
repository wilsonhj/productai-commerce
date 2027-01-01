import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import manifest from '../package.json' with { type: 'json' };
import { DealsError } from '../src/contract.ts';
import type { StoreCheck } from '../src/contract.ts';
import { parseCase } from '../src/engine/load.ts';
import { PolicyError } from '../src/engine/policy.ts';
import type { PolicySource } from '../src/engine/policy.ts';
import type { CheckoutSource } from '../src/engine/server.ts';
import {
  MPN, checkoutStub, codesFound, connect, context, evidence, item, offer, opened, revealLink, withCheckout,
} from './fixtures/case-server.ts';
import type { Stores } from './fixtures/case-server.ts';

test('the server lists the case tools, each with an input schema', async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name), ['case_open', 'case_record_offer', 'case_check_eligibility', 'case_compare', 'case_checkout_brief', 'case_check_stores', 'case_find_policy', 'case_consult', 'case_ground_shelf', 'case_check_claim', 'case_check_codes', 'case_report_outcome', 'case_find_offers', 'case_save', 'case_load']);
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

test('a seller domain its pages could never match is refused when recorded, without repeating it', async () => {
  const { call, caseId } = await opened();
  const sellerPage = (domain: string) => ({ ...offer('alpha', 280000, 25200, { domain }), evidence: [evidence('e1', 'https://www.alpha.example/p/1')] });
  // The international name is invented, under the reserved .example suffix, and never contacted.
  for (const domain of ['https://www.alpha.example', 'alpha.example/', 'alpha.example.', 'alpha.example:443', 'müller.example', 'Alpha Store',
    // Private suffixes are needed to exercise the offline suffix list. No host is contacted.
    'github.io', 'pages.dev', 'www. alpha.example']) {
    const { isError, data } = await call('case_record_offer', { caseId, ...sellerPage(domain) });
    assert.equal(isError, true, domain);
    assert.equal(data.error, 'invalid_input', domain);
    assert.match(data.message, /path\.domain must be the seller's own host name, such as "bestbuy\.com"/, domain);
    assert.ok(!data.message.includes(domain), domain);
  }
  assert.deepEqual((await call('case_compare', { caseId })).data.unranked, []);
  // A tenant under that private suffix can own evidence. This origin is invented and never contacted.
  const tenant = 'example-shop.github.io';
  const accepted = { ...sellerPage(tenant), evidence: [evidence('e1', 'https://' + tenant + '/p/1')] };
  const separate = await opened();
  assert.equal((await separate.call('case_record_offer', { caseId: separate.caseId, ...accepted })).data.relation, 'match');
  // Capitals and a leading www still name the seller whose pages they cite.
  for (const domain of ['WWW.Alpha.Example', 'www.alpha.example', 'alpha.example']) {
    assert.equal((await call('case_record_offer', { caseId, ...sellerPage(domain) })).data.relation, 'match', domain);
    assert.equal((await call('case_compare', { caseId })).data.first, 'alpha', domain);
  }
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

test('a decision time with an offset no time zone uses is refused when the case is opened', async () => {
  const { call } = await connect();
  const refused = await call('case_open', { item, context: { ...context, asOf: '2026-12-01T23:59:59-23:59' } });
  assert.equal(refused.data.error, 'invalid_input');
  assert.match(refused.data.message, /context\.asOf/);
  assert.ok((await call('case_open', { item, context: { ...context, asOf: '2026-12-01T23:59:59-12:00' } })).data.caseId);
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
  competitor.path.domain = 'microcenter.example';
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

test('a path whose domain is not a seller host never reaches a store check', async () => {
  const sent: string[] = [];
  const stores = { checkStore: async (domain: string) => { sent.push(domain); return working; } };
  const { call, caseId } = await withSellers(stores, 'best-buy');
  const refused = (await call('case_record_offer', { caseId, ...offer('odd', 280000, 25200, { domain: 'https://retailer.example/product?session=example-only' }) })).data;
  assert.equal(refused.error, 'invalid_input');
  assert.doesNotMatch(refused.message, /session/);
  assert.equal((await call('case_check_stores', { caseId, pathIds: ['best-buy', 'odd'] })).data.error, 'not_found');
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
  assert.match((await call('case_check_stores', { caseId, pathIds: ids })).data.message, /pathIds takes at most 6/);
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
test('a non-host domain is refused without repeating it, so no policy search or code check can send it', async () => {
  const policy: PolicySource = { async find() { throw new Error('must not search'); } };
  const odd = { domain: 'https://retailer.example/product?session=example-only' };
  const searched = await withPolicy(policy);
  const coded = await withCheckout(checkoutStub());
  for (const session of [searched, coded]) {
    const refused = (await session.call('case_record_offer', { caseId: session.caseId, ...offer('odd', 280000, 25200, odd) })).data;
    assert.equal(refused.error, 'invalid_input');
    assert.match(refused.message, /path\.domain must be the seller's own host name/);
    assert.doesNotMatch(refused.message, /session|retailer\.example/);
  }
  assert.equal((await searched.call('case_find_policy', { caseId: searched.caseId, pathId: 'odd', topic: 'price_match' })).data.error, 'not_found');
  assert.equal((await coded.call('case_check_codes', { caseId: coded.caseId, pathId: 'odd' })).data.error, 'not_found');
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
  assert.equal((await session.call('case_record_offer', { caseId: data.caseId, ...offer('named', 1, 1, { domain: 'Best Buy' }) })).data.error, 'invalid_input');
  await session.call('case_record_offer', { caseId: data.caseId, ...offer('best-buy', 300000, 24000) });
  for (let i = 0; i < 2; i++) {
    const refused = await session.call('case_find_policy', { caseId: data.caseId, pathId: 'named', topic: 'returns' });
    assert.equal(refused.data.error, 'not_found');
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
  assert.deepEqual(JSON.parse(out.split('\n')[0]).result.serverInfo,
    { name: 'productai-purchase-case', version: manifest.version });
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

test('a price-match brief gives the competitor price net of its recorded discount, with the discount source', async () => {
  const { call, caseId } = await opened();
  const competitor = offer('micro-center', 100000, 7000);
  (competitor.path.lines as Record<string, unknown>[]).push({ kind: 'discount', cents: 10000, status: 'confirmed', evidence: 'mc-ad' });
  competitor.path.domain = 'microcenter.example';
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

test('a code check whose codes were left out tells the assistant where the shopper can find them', async () => {
  const offers = codesFound().offers.map(row => ({ ...row, title: 'Store offer', codeRef: null, destination: null }));
  const stub = checkoutStub(() => codesFound({ caveats: ['codes_withheld'], checkoutLink: null, offers }));
  const { call, caseId } = await withCheckout(stub);
  const { data } = await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.match(data.note, /Codes are not shown here\. The shopper can look up the store on SimplyCodes\.$/);
  const report = await call('case_report_outcome', { caseId, offerId: data.offers[0].offerId, outcome: 'worked' });
  assert.equal(report.data.error, 'not_available');
  assert.match(JSON.stringify(report.data), /This offer has no reference to report against/);
});

test('a store recorded under a regional page comes with a warning about the country', async () => {
  const { call, caseId } = await withCheckout(checkoutStub(() => codesFound({ caveats: ['regional_storefront'] })));
  const { data } = await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.match(String(data.summary), /regional page, so check that a code applies in the shopper's country/);
  // The warning stays with the saved check, so a later brief and a reopened case repeat it.
  const brief = (await call('case_checkout_brief', { caseId, pathId: 'best-buy' })).data;
  assert.match(JSON.stringify(brief.codeCheck), /regional page/);
});

test('a channel name the provider uses internally is written in plain words', async () => {
  const { call, caseId } = await withCheckout(checkoutStub(() => codesFound({ state: 'scoped_negative', offers: [], deals: [], channels: ['scssl_catalog', 'web'] })));
  const { data } = await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal(data.summary, 'SimplyCodes found no offers in the channels it checked: the SimplyCodes catalog, web. That does not mean no code exists.');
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
  assert.equal((await call('case_record_offer', { caseId, ...offer('odd', 300000, 24000, { domain: 'not a host' }) })).data.error, 'invalid_input');
  assert.equal((await call('case_check_codes', { caseId, pathId: 'odd' })).data.error, 'not_found');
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

const postalContext = { ...context, destination: { country: 'US', postalCode: '00000' } };

test('validate every seller host before any store check', async () => {
  const asked: string[] = [];
  const { call } = await connect({ checkStore: async domain => { asked.push(domain); return null; } });
  const caseId = (await call('case_open', { item, context: postalContext })).data.caseId;
  await call('case_record_offer', { caseId, ...offer('a', 200, 5) });
  assert.equal((await call('case_record_offer', { caseId, ...offer('b', 200, 5, { domain: 'not a seller' }) })).data.error, 'invalid_input');
  assert.equal((await call('case_check_stores', { caseId, pathIds: ['a', 'b'] })).data.error, 'not_found');
  // A host that carries the destination's postal code is recorded but never sent.
  await call('case_record_offer', { caseId, ...offer('b', 200, 5, { domain: '00000.shop.example' }) });
  assert.equal((await call('case_check_stores', { caseId, pathIds: ['a', 'b'] })).data.error, 'invalid_input');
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

test('case tools check stock against the shopper’s explicit instant and keep the dated quote for review', async () => {
  const { call } = await connect();
  const open = (asOf: string) => call('case_open', { item, context: { ...context, asOf } });
  for (const at of ['2026-12-02T10:30:00Z', '2026-12-01T10:30:00', '2026-12-01T10:30:00+25:00']) {
    assert.equal((await open(at)).isError, true);
  }
  const { caseId } = (await open('2026-12-01T09:30:00-08:00')).data;
  const row = offer('shop', 18000, 1000);
  await call('case_record_offer', { caseId, ...row });
  // The original seller page is in the future for every fact.
  const initial = (await call('case_checkout_brief', { caseId, pathId: 'shop' })).data;
  assert.deepEqual(initial.reasons, ['unresolved', 'unknown_eligibility', 'future_stock', 'unconfirmed_amount']);
  row.path.eligibility.evidence = 'rule';
  await call('case_check_eligibility', {
    caseId, pathId: 'shop', eligibility: row.path.eligibility,
    evidence: [{ ...evidence('rule'), source: 'policy', observedAt: '2026-12-01T17:30:00Z' }],
  });
  const review = (await call('case_checkout_brief', { caseId, pathId: 'shop' })).data;
  assert.deepEqual([review.ranked, review.reason, review.totalCents], [false, 'unresolved', 19000]);
  assert.equal(review.asOf, '2026-12-01T09:30:00-08:00');
  assert.match(review.nextCheck, /later than/);
  assert.deepEqual(review.reasons, ['unresolved', 'future_stock', 'unconfirmed_amount']);
  assert.equal(review.stockIssue, 'future_stock');
  assert.equal(review.stockObservedAt, row.evidence[0].observedAt);
  row.path.offered.evidence = 'earlier';
  for (const line of row.path.lines) line.evidence = 'earlier';
  row.path.fulfilment.evidence = 'earlier';
  row.evidence = [{ ...evidence('earlier'), observedAt: '2026-12-01T17:30:00Z' }];
  await call('case_record_offer', { caseId, ...row });
  assert.equal((await call('case_compare', { caseId })).data.first, 'shop');
});

test('a store verdict, a claim or a search lead cannot establish eligibility, but the seller policy can', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('shop', 18000, 1000) });
  for (const source of ['simplycodes', 'truth_graph', 'search', 'policy']) {
    const { data } = await call('case_check_eligibility', { caseId, pathId: 'shop',
      eligibility: { state: 'eligible', rule: 'Public price', evidence: source, effectiveOn: '2026-12-01' },
      evidence: [{ ...evidence(source), source }] });
    assert.equal(data.ranked, source === 'policy', source);
    assert.equal(data.reason, source === 'policy' ? null : 'unknown_eligibility');
  }
});

test('a seller page for another host cannot confirm the item even if the product code matches', async () => {
  const { call, caseId } = await opened();
  for (const [host, expected] of [['shop.example.other.example', false], ['other.example', false], ['www.shop.example', true]] as const) {
    const row = offer('shop', 18000, 1000);
    row.path.offered.evidence = host;
    row.evidence.push(evidence(host, 'https://' + host + '/product'));
    const recorded = (await call('case_record_offer', { caseId, ...row })).data;
    assert.equal(recorded.relation, expected ? 'match' : 'unresolved');
    assert.equal((await call('case_checkout_brief', { caseId, pathId: 'shop' })).data.ranked, expected);
  }
});

test('case tools state that every amount is in hundredths, and hold a JPY case to whole yen', async () => {
  const { client, call } = await connect();
  const record = (await client.listTools()).tools.find(tool => tool.name === 'case_record_offer')!;
  const cents = (record.inputSchema as any).properties.path.properties.lines.items.properties.cents.anyOf[0];
  for (const words of [record.description!, cents.description as string]) {
    assert.match(words, /hundredths/);
    assert.match(words, /¥149,800 is 14980000/);
  }
  const yen = { ...context, currency: 'JPY', destination: { country: 'JP' } };
  const { caseId } = (await call('case_open', { item, context: yen })).data;
  const refused = await call('case_record_offer', { caseId, ...offer('shop', 14980, 0) });
  assert.equal(refused.data.error, 'invalid_input');
  assert.match(refused.data.message, /whole yen.*¥149,800 is 14980000/);
  // The amount a seller showed in yen is held to whole yen too.
  const observed = offer('shop', 1_498_000, 0);
  Object.assign(observed.path.lines[0]!, { observed: { cents: 14981, currency: 'JPY', rate: 1, rateEvidence: 'e1' } });
  assert.match((await call('case_record_offer', { caseId, ...observed })).data.message, /whole yen/);
  assert.match((record.inputSchema as any).properties.path.properties.lines.items.properties.observed.properties.cents.description, /hundredths/);
  assert.deepEqual((await call('case_compare', { caseId })).data.unranked, []);
  // An agent that recorded yen as if they were hundredths can see what was stored.
  const { data } = await call('case_record_offer', { caseId, ...offer('shop', 149800, 0) });
  assert.deepEqual(data.readAs.slice(0, 1), ['item JPY 1,498']);
});

test('the brief gives every cost line with its status, source and date', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const { data } = await call('case_checkout_brief', { caseId, pathId: 'best-buy' });
  assert.deepEqual(data.lines[0], { kind: 'item', cents: 300000, status: 'confirmed', evidence: 'e1', observedAt: '2026-12-01T17:40:00Z' });
  assert.equal(data.lines.length, 4);
  // An amount its source cannot establish is marked, and such a credit's amount is withheld.
  const weak = offer('weak', 310000, 24800);
  weak.evidence.push({ ...evidence('code'), source: 'simplycodes' });
  (weak.path.lines as object[]).push({ kind: 'discount', cents: 1000, status: 'confirmed', evidence: 'code' }, { kind: 'credit', cents: 2000, status: 'confirmed', evidence: 'code' });
  assert.equal((await call('case_record_offer', { caseId, ...weak })).isError, false);
  const { lines } = (await call('case_checkout_brief', { caseId, pathId: 'weak' })).data;
  assert.deepEqual(lines.slice(4).map((l: { cents: number | null; status: string }) => [l.cents, l.status]), [[1000, 'unconfirmed'], [null, 'unconfirmed']]);
});

test('a comparison names the cheaper offer that could change the first choice, confirmed totals first', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const compared = async () => (await call('case_compare', { caseId })).data;
  assert.equal((await compared()).couldChange, null);
  const guess = offer('guess', 200000, 16000);
  (guess.path.lines as { status: string }[])[1].status = 'estimated';
  await call('case_record_offer', { caseId, ...guess });
  let result = await compared();
  assert.equal(result.first, 'best-buy');
  assert.deepEqual(result.couldChange, { path: 'guess', totalCents: 216000, confirmed: false, nextCheck: 'Confirm the estimates for tax at checkout.' });
  // A confirmed total that only needs a stock check comes before a cheaper guess.
  const waiting = offer('waiting', 250000, 20000);
  waiting.path.fulfilment = { method: 'pickup', stock: 'unknown' } as typeof waiting.path.fulfilment;
  await call('case_record_offer', { caseId, ...waiting });
  result = await compared();
  assert.deepEqual([result.couldChange.path, result.couldChange.confirmed], ['waiting', true]);
  // Among those, the cheapest.
  const cheaper = offer('cheaper', 240000, 19200);
  cheaper.path.fulfilment = waiting.path.fulfilment;
  await call('case_record_offer', { caseId, ...cheaper });
  assert.equal((await compared()).couldChange.path, 'cheaper');
});

test('the offer that could change the decision is one a check can clear, and is called confirmed only for a stock or credit check', async () => {
  const weak = { ...evidence('weak'), source: 'simplycodes' };
  const lines = (change: (l: any) => void) => (p: any) => p.lines.forEach(change);
  const rule = { rule: 'Example', evidence: 'e1', effectiveOn: '2026-12-01' };
  const cases: [string, (p: any) => void, boolean | null][] = [
    ['unknown stock', p => { p.fulfilment = { method: 'pickup', stock: 'unknown' }; }, true],
    ['sold out', p => { p.fulfilment.stock = 'sold_out'; }, null],
    ['last seen sold out', p => { p.fulfilment = { method: 'pickup', stock: 'sold_out', evidence: 'old' }; }, null],
    ['excluded', p => { p.eligibility = { state: 'excluded', ...rule }; }, null],
    ['a different item', p => { p.offered = { ...p.offered, mpn: 'OTHER-1' }; }, null],
    ['no part number', p => { p.offered = { variant: { condition: 'new' }, evidence: 'e1' }; }, false],
    ['awaiting approval', p => { p.eligibility = { state: 'pending', ...rule }; }, false],
    ['unknown eligibility', p => { p.eligibility = { state: 'unknown' }; }, false],
    ['an estimate', lines(l => { if (l.kind === 'tax') l.status = 'estimated'; }), false],
    ['an unsupported amount', lines(l => { if (l.kind === 'tax') l.evidence = 'weak'; }), false],
    ['a match to an estimated price', p => { Object.assign(p, { channel: 'price_match', matches: 'guess' }); for (const key of ['offered', 'eligibility', 'fulfilment']) p[key] = { ...p[key], evidence: 'match-page' }; for (const l of p.lines) l.evidence = 'match-page'; }, false],
    ['a missing line', p => { p.lines = p.lines.filter((l: any) => l.kind !== 'tax'); }, null],
    ['a match with no competitor', p => { p.channel = 'price_match'; p.matches = 'best-buy'; p.offered = { ...p.offered, gtin: '12345678' }; p.fulfilment.stock = 'orderable'; }, null],
    ['the same total', p => { p.fulfilment = { method: 'pickup', stock: 'unknown' }; p.lines = offer('x', 300000, 24000).path.lines; }, null],
  ];
  for (const [name, change, expected] of cases) {
    const { call, caseId } = await opened();
    await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
    const guess = offer('guess', 400000, 16000);
    (guess.path.lines as { status: string }[])[0].status = 'estimated';
    for (const key of ['offered', 'eligibility', 'fulfilment'] as const) (guess.path[key] as { evidence: string }).evidence = 'guess-page';
    for (const l of guess.path.lines) l.evidence = 'guess-page';
    await call('case_record_offer', { caseId, path: guess.path, evidence: [evidence('guess-page')] });
    const { path } = offer('cheap', 200000, 16000);
    change(path);
    const added = await call('case_record_offer', { caseId, path, evidence: [weak, evidence('match-page'), { ...evidence('old'), observedAt: '2026-11-20T10:00:00Z' }] });
    assert.equal(added.isError, false, `${name}: ${JSON.stringify(added.data)}`);
    const { first, couldChange } = (await call('case_compare', { caseId })).data;
    assert.equal(first, 'best-buy', name);
    assert.equal(couldChange === null ? null : couldChange.confirmed, expected, name);
  }
});

test('a cheaper quote is not put forward when the same stock was later seen sold out, however long ago', async () => {
  const { call, caseId } = await opened();
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const at = async (id: string, stock: string, cents: number, observedAt: string) => {
    const { path } = offer('cheap', cents, 16000);
    const renamed = JSON.parse(JSON.stringify(path).replaceAll('"e1"', `"${id}"`));
    const added = await call('case_record_offer', { caseId, path: { ...renamed, id, fulfilment: { ...renamed.fulfilment, stock } },
      evidence: [{ ...evidence(id, 'https://cheap.example/item'), observedAt }] });
    assert.equal(added.isError, false, JSON.stringify(added.data));
  };
  await at('morning', 'ready', 200000, '2026-11-20T08:00:00Z');
  const named = async () => (await call('case_compare', { caseId })).data.couldChange?.path ?? null;
  assert.equal(await named(), 'morning');
  await at('afternoon', 'sold_out', 210000, '2026-11-20T15:00:00Z');
  assert.equal(await named(), null);
  // A later check of the quote itself counts again.
  await at('evening', 'ready', 205000, '2026-11-20T18:00:00Z');
  assert.equal(await named(), 'evening');
  // A sellout the shopper already knows of counts here even when it is later than the decision time.
  await at('tomorrow', 'sold_out', 205000, '2026-12-02T09:00:00Z');
  assert.equal(await named(), null);
});
