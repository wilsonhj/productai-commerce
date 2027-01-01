// Saving a purchase case to the cases directory, and reading it back as a file and as a case page.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { caseStore } from '../src/cases.ts';
import { compareCase } from '../src/engine/case.ts';
import { parseCase } from '../src/engine/load.ts';
import { createCaseServer } from '../src/engine/server.ts';
import { renderCase, renderCounter } from '../src/reader/case.ts';
import { checkId, checkoutStub, codesFound, connect, context, evidence, gradedClaim, item, offer, opened, shelfAnswer, truthStub, withCheckout, withTruth } from './fixtures/case-server.ts';
import { startApp } from './fixtures/http.ts';

function casesDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'saved-cases-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a saved checkout lookup keeps the provider evidence date beside the lookup time', async t => {
  const dir = casesDir(t);
  const { call, caseId } = await withCheckout(checkoutStub(), { casesDir: dir });
  assert.equal((await call('case_check_codes', { caseId, pathId: 'best-buy' })).isError, false);
  await call('case_save', { caseId });
  const saved = Object.values(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).evidence).find(e => e.source === 'simplycodes')!;
  assert.equal(saved.observedAt, '2026-12-14T02:00:00.000Z');
  assert.match(saved.text, /SimplyCodes evidence dated Dec 13, 2026\.$/);
});
test('the saved page lists dated store offers in provider order without private fields or cart savings', async t => {
  const dir = casesDir(t);
  const { call, caseId } = await withCheckout(checkoutStub(), { casesDir: dir });
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  await call('case_save', { caseId });
  const file = readFileSync(join(dir, `${caseId}.json`), 'utf8');
  const page = renderCase(caseId, parseCase(file));
  assert.match(page, /Offer 1 at best-buy.example.*10% off.*Last test worked.*Dec 12, 2026.*Offer 2 at best-buy.example.*Mixed or uncertain.*Test date unavailable/s);
  assert.doesNotMatch(file, /Example offer [AB]|synthetic-ref|reveal|codeRef|checkoutLink/);
  assert.match(page, /Buy from best-buy for \$3,240\.00/);
});

test('a long negative keeps every channel, the scope limit and provider date on the page', async t => {
  const dir = casesDir(t);
  const channels = Array.from({ length: 10 }, (_, i) => 'checkout_verification_channel_number_' + i);
  const stub = checkoutStub(() => codesFound({ state: 'scoped_negative', channels, offers: [], checkoutLink: null }));
  const { call, caseId } = await withCheckout(stub, { casesDir: dir });
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal((await call('case_save', { caseId })).isError, false);
  const page = renderCase(caseId, parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')));
  for (const channel of channels) assert.ok(page.includes(channel));
  assert.match(page, /That does not mean no code exists/);
  assert.match(page, /SimplyCodes evidence dated Dec 13, 2026/);
  assert.match(page, /Dec 14, 2026/);
});

test('a saved regional negative keeps its warning and plain channel names on the page and in a reopened brief', async t => {
  const dir = casesDir(t);
  const channels = ['scssl_catalog', ...Array.from({ length: 9 }, (_, i) => String(i).repeat(40))];
  const stub = checkoutStub(() => codesFound({ state: 'scoped_negative', offers: [], checkoutLink: null, channels, caveats: ['regional_storefront'] }));
  const { call, caseId } = await withCheckout(stub, { casesDir: dir });
  await call('case_check_codes', { caseId, pathId: 'best-buy' });
  assert.equal((await call('case_save', { caseId })).isError, false);
  const reopened = parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
  assert.equal(reopened.platform?.lookups?.['best-buy.example']?.regional, true);
  const page = renderCase(caseId, reopened);
  assert.match(page, /regional page, so check that a code applies/);
  assert.match(page, /Channels checked: the SimplyCodes catalog/);
  assert.doesNotMatch(page, /scssl_catalog/);
});

test('stale and incomplete channel evidence cannot support a saved negative', async t => {
  for (const extra of [{ freshness: 'stale' as const }, { channels: Array.from({ length: 11 }, (_, i) => 'channel-' + i) }]) {
    const dir = casesDir(t);
    const stub = checkoutStub(() => codesFound({ state: 'scoped_negative', offers: [], store: null, checkoutLink: null, ...extra }));
    const { call, caseId } = await withCheckout(stub, { casesDir: dir });
    await call('case_check_codes', { caseId, pathId: 'best-buy' });
    await call('case_save', { caseId });
    const page = renderCase(caseId, parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')));
    assert.match(page, /no claim either way/);
    assert.doesNotMatch(page, /No offers in|Channels checked/);
  }
});

test('a saved claim grade keeps its qualifier and finding', async t => {
  const dir = casesDir(t);
  const claim = { ...gradedClaim, state: 'verified' as const, condition: null, qualifier: 'For the base model only.', plainTruth: 'Rated at 22 hours of video playback.' };
  const stub = truthStub({ check: () => ({ status: 'graded', checkId, claims: [claim] }) });
  const { call, caseId } = await withTruth(stub, {}, { casesDir: dir });
  await call('case_check_claim', { caseId, claim: 'Example claim.' });
  assert.equal((await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' })).data.status, 'graded');
  await call('case_save', { caseId });
  const saved = parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
  assert.equal(saved.evidence['claim:1.1'].text, 'verified (reuse until Jan 6, 2027; For the base model only.): Example claim. Finding: Rated at 22 hours of video playback.');
  assert.equal(saved.evidence['claim:1.1:change'].text, 'What would change this grade: A primary record.');
  const page = renderCase(caseId, saved);
  assert.match(page, /reuse until Jan 6, 2027/);
  assert.match(page, /What would change this grade: A primary record\./);
});
test('a saved case is a valid case file with its store checks and no code references, and the case page shows it', async t => {
  const dir = casesDir(t);
  const stores = { checkStore: async () => ({ verdict: 'VERIFIED_OK' as const, workingCount: 2, lastTestedAt: '2026-12-05T00:00:00Z', stale: false }) };
  const session = await connect(stores, undefined, undefined, { checkout: checkoutStub().checkout, casesDir: dir });
  const caseId = (await session.call('case_open', { item, context })).data.caseId;
  await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  await session.call('case_check_stores', { caseId, pathIds: ['best-buy'] });
  await session.call('case_check_codes', { caseId, pathId: 'best-buy' });
  const { data, isError } = await session.call('case_save', { caseId });
  assert.equal(isError, false);
  assert.deepEqual(data, { caseId, file: `${caseId}.json`, page: `/cases/${caseId}` });
  const text = readFileSync(join(dir, `${caseId}.json`), 'utf8');
  assert.doesNotMatch(text, /synthetic-ref-a|codeRef|code_ref/);
  assert.doesNotMatch(text, /reveal\?/);
  const saved = parseCase(text);
  // The code check ran after the store check, so its newer store record is the one kept.
  assert.deepEqual(saved.platform?.stores?.['best-buy.example'], { check: { verdict: 'VERIFIED_OK', workingCount: 2, lastTestedAt: '2026-12-12T12:00:00Z', stale: false }, checkedAt: '2026-12-14T02:00:00.000Z' });
  const app = await startApp(t, { mode: 'fixture', deals: { async lookup() { throw new Error('no provider call'); }, async report() { throw new Error('no provider call'); } }, cases: { dir } });
  const page = await (await app.request(`/cases/${caseId}`)).text();
  assert.match(page, /SimplyCodes: 2 working codes/);
  // Saving again replaces the file with the case as it now stands.
  await session.call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  await session.call('case_save', { caseId });
  assert.equal(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).paths.length, 2);
});

test('saved category guidance keeps whether its pack was verified, and the case page shows it', async t => {
  const shown: Record<string, string> = {};
  for (const verification of ['baseline_unverified', null, 'forged_verified'] as const) {
    const dir = casesDir(t);
    const stub = truthStub({ shelf: () => shelfAnswer({ verification }) });
    const { call, caseId } = await withTruth(stub, {}, { casesDir: dir });
    assert.equal((await call('case_ground_shelf', { caseId })).data.status, 'ok');
    await call('case_save', { caseId });
    const saved = parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
    shown[String(verification)] = Object.values(saved.evidence).find(e => e.source === 'truth_graph')!.text;
    assert.match(renderCase(caseId, saved), new RegExp(shown[String(verification)].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.equal(shown.baseline_unverified, 'Unverified category guidance: Example law about sustained power.');
  assert.equal(shown.null, 'Category guidance, verification not stated: Example law about sustained power.');
  assert.equal(shown.forged_verified, 'Example law about sustained power.');
});

test('overlapping saves of one case both succeed and leave the later case in a valid file', async t => {
  const dir = casesDir(t);
  const session = await connect(undefined, undefined, undefined, { casesDir: dir });
  const caseId = (await session.call('case_open', { item, context })).data.caseId;
  await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const results = await Promise.all([
    session.call('case_save', { caseId }),
    session.call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) }),
    session.call('case_save', { caseId }),
  ]);
  for (const result of [results[0], results[2]]) assert.equal(result.isError, false, JSON.stringify(result.data));
  assert.equal(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).paths.length, 2);
  assert.deepEqual(readdirSync(dir).filter(name => name !== '.cases.lock'), [`${caseId}.json`], 'no temporary file is left behind');
});

test('saving needs a cases directory, and a case id that is not a plain file name is refused', async t => {
  const plain = await opened();
  assert.equal((await plain.call('case_save', { caseId: plain.caseId })).data.error, 'not_configured');
  const server = createCaseServer({ newId: () => '../escape', casesDir: casesDir(t) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const caseId = ((await client.callTool({ name: 'case_open', arguments: { item, context } })).structuredContent as any).caseId;
  assert.equal(((await client.callTool({ name: 'case_save', arguments: { caseId } })).structuredContent as any).error, 'invalid_input');
});

test('saving an offer cleans private URL parts in the evidence note and link together', async t => {
  const dir = casesDir(t);
  const session = await connect(undefined, undefined, undefined, { casesDir: dir });
  const caseId = (await session.call('case_open', { item, context })).data.caseId;
  const listing = offer('best-buy', 300000, 24000);
  const listingUrl = new URL('https://seller.example/item');
  listingUrl.searchParams.set('sample', 'private-value');
  listing.evidence[0].url = listingUrl.href;
  listing.evidence[0].text = 'See ' + listingUrl.href;
  await session.call('case_record_offer', { caseId, ...listing });
  await session.call('case_save', { caseId });
  assert.equal(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).evidence.e1.text, 'See https://seller.example/item');
});

test('replacing an inventory check cannot restore a different quote or its match sheet', async t => {
  const dir = casesDir(t);
  const { client, call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  t.after(() => client.close());
  for (const stock of ['sold_out', 'orderable']) for (const status of ['confirmed', 'estimated']) {
    const { data: { caseId } } = await call('case_open', { item, context });
    const record = async (row: ReturnType<typeof offer>) => {
      assert.equal((await call('case_record_offer', { caseId, ...row })).isError, false);
    };
    const check = async (id: string, state: string, time: string) => {
      const source = state + '-' + time;
      const row = offer('shop', id === 'shop' ? 20000 : 21000, 1000, {
        id, fulfilment: { method: 'pickup', stock: state, evidence: source },
      });
      row.evidence = [{ ...evidence(source), observedAt: '2026-12-01T' + time + ':00Z' }];
      await record(row);
    };
    await record(offer('shop', 20000, 1000));
    const match = offer('match', 19000, 1000, { channel: 'price_match', matches: 'shop' });
    match.path.lines[0].status = status;
    await record(match);
    const brief = () => call('case_checkout_brief', { caseId, pathId: 'match' });
    assert.equal((await brief()).isError, false);
    await check('inventory', stock, '18:00');
    await check('inventory', stock, '17:50');
    await check('inventory', 'ready', '19:00');
    const { data } = await call('case_compare', { caseId });
    assert.deepEqual(data.ranked.map((a: any) => a.path), stock === 'sold_out' ? ['inventory'] : ['shop', 'inventory']);
    assert.deepEqual(data.provisional, []);
    assert.equal(data.savingCents, stock === 'sold_out' ? null : 1000);
    assert.equal((await brief()).data.error, 'not_available');
    assert.equal((await call('case_save', { caseId })).isError, false);
    const saved = parseCase(readFileSync(join(dir, caseId + '.json'), 'utf8'));
    // Both retired checks stay: the decision time can move to between them.
    assert.equal(saved.priorStock?.length, 2);
    const result = compareCase(saved);
    assert.deepEqual(result, data);
    const shop = [...result.ranked, ...result.unranked].find(a => a.path === 'shop');
    assert.deepEqual(shop?.stockUpdate, { stock, evidence: stock + '-18:00' });
    assert.equal(renderCounter(caseId, saved, 'match'), undefined);
    assert.ok(!renderCase(caseId, saved).includes('/counter/match"'));

    for (const time of ['17:50', '18:00', '18:01']) {
      await check('shop', 'ready', time);
      assert.equal((await brief()).isError, time !== '18:01');
    }
  }
});

test('a claim grade without a reuse date or a way to change it says neither', async t => {
  const dir = casesDir(t);
  const claim = { ...gradedClaim, whatWouldChange: null, condition: null, reuseUntil: 'not a date' };
  const { call, caseId } = await withTruth(truthStub({ check: () => ({ status: 'graded', checkId, claims: [claim] }) }), {}, { casesDir: dir });
  await call('case_check_claim', { caseId, claim: 'Example claim.' });
  await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' });
  await call('case_save', { caseId });
  const { evidence: kept } = parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
  assert.deepEqual(Object.keys(kept), ['claim:1.1']);
  assert.equal(kept['claim:1.1'].text, 'checked_not_settled: Example claim. Finding: Not settled.');
});

test('a case saved in one session is listed, loaded and edited in another without an outside call', async t => {
  const dir = casesDir(t);
  const first = await withCheckout(checkoutStub(), { casesDir: dir });
  await first.call('case_save', { caseId: first.caseId });
  const stub = checkoutStub();
  const second = await connect(undefined, undefined, undefined, { casesDir: dir, checkout: stub.checkout, now: () => new Date('2026-12-01T20:00:00Z') });
  const listed = (await second.call('case_load', {})).data;
  assert.deepEqual(listed.cases, [{ caseId: first.caseId, item: 'MacBook Pro 16-inch', purchaseOn: '2026-12-01', paths: 1 }]);
  const { data, isError } = await second.call('case_load', { caseId: first.caseId });
  assert.equal(isError, false, JSON.stringify(data));
  assert.equal(data.paths[0].lines[0].cents, 300000);
  assert.equal(data.comparison.first, 'best-buy');
  assert.deepEqual(data.evidence.map((e: { id: string }) => e.id), ['e1']);
  assert.equal(stub.lookups.length, 0);
  // The recorded evidence can be cited again, and the next save keeps both offers.
  const cheaper = offer('micro-center', 280000, 25200);
  assert.equal((await second.call('case_record_offer', { caseId: first.caseId, ...cheaper, evidence: [] })).isError, false);
  assert.equal((await second.call('case_compare', { caseId: first.caseId })).data.first, 'micro-center');
  await second.call('case_save', { caseId: first.caseId });
  assert.equal(parseCase(readFileSync(join(dir, `${first.caseId}.json`), 'utf8')).paths.length, 2);
});

test('loading never replaces unsaved changes in an open case', async t => {
  const session = await withCheckout(checkoutStub(), { casesDir: casesDir(t) });
  const { call, caseId } = session;
  await call('case_save', { caseId });
  await call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  const { data } = await call('case_load', { caseId });
  assert.equal(data.alreadyOpen, true);
  assert.equal(data.paths.length, 2);
});

test('checks on a loaded case never reuse the evidence ids of an earlier session', async t => {
  const dir = casesDir(t);
  const policy = { find: async (host: string) => [{ url: `https://${host}/policy`, title: 'Policy', text: `Rule ${Math.random()}` }] };
  const offers = { find: async () => [{ title: `Listing ${Math.random()}`, seller: 'Example', domain: null, url: 'https://seller.example/item', priceCents: null, condition: 'unspecified' }] } as any;
  const run = async (now: string, load?: string) => {
    const session = await connect(undefined, policy as any, undefined, { casesDir: dir, now: () => new Date(now), offers, checkout: checkoutStub().checkout,
      ...truthStub({ check: () => ({ status: 'graded', checkId, claims: [{ ...gradedClaim, text: now }] }) }) });
    let caseId = load as string;
    if (load) assert.equal((await session.call('case_load', { caseId })).isError, false);
    else {
      caseId = (await session.call('case_open', { item, context })).data.caseId;
      await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
    }
    for (const [tool, args] of [['case_check_codes', { pathId: 'best-buy' }], ['case_find_policy', { pathId: 'best-buy', topic: 'returns' }], ['case_find_offers', {}],
      ['case_check_claim', { claim: 'Example claim.' }], ['case_check_claim', { claim: 'Example claim.', approved: 'Example claim.' }]] as const) {
      const { isError, data } = await session.call(tool, { caseId, ...args });
      assert.equal(isError, false, `${tool}: ${JSON.stringify(data)}`);
    }
    await session.call('case_save', { caseId });
    return caseId;
  };
  const caseId = await run('2026-12-01T18:00:00Z');
  await run('2026-12-01T19:00:00Z', caseId);
  const ids = Object.keys(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).evidence);
  for (const id of ['codes:best-buy.example:1', 'codes:best-buy.example:2', 'policy:best-buy.example:returns:1.1', 'policy:best-buy.example:returns:2.1',
    'lead:1.1', 'lead:2.1', 'claim:1.1', 'claim:2.1']) assert.ok(ids.includes(id), `${id} in ${ids}`);
});

test('loading withholds the postal code and refuses its notice as an offer detail', async t => {
  const dir = casesDir(t);
  const first = await connect(undefined, undefined, undefined, { casesDir: dir });
  const destination = { country: 'US', region: 'CA', postalCode: '92705' };
  const { caseId } = (await first.call('case_open', { item, context: { ...context, destination } })).data;
  const quote = offer('best-buy', 300000, 24000);
  (quote.path.fulfilment as Record<string, unknown>).place = 'Santa Ana 92705';
  await first.call('case_record_offer', { caseId, ...quote });
  await first.call('case_save', { caseId });
  const second = await connect(undefined, undefined, undefined, { casesDir: dir });
  const { data } = await second.call('case_load', { caseId });
  assert.doesNotMatch(JSON.stringify(data), /92705/);
  assert.match(data.paths[0].fulfilment.place, /^Withheld/);
  const copied = await second.call('case_record_offer', { caseId, path: data.paths[0], evidence: [] });
  assert.equal(copied.data.error, 'invalid_input');
  const rule = { state: 'eligible', rule: data.paths[0].fulfilment.place, evidence: 'e1', effectiveOn: '2026-12-01' };
  assert.equal((await second.call('case_check_eligibility', { caseId, pathId: 'best-buy', eligibility: rule, evidence: [] })).data.error, 'invalid_input');
  // The case keeps its postal code, so later requests are still checked for it.
  await second.call('case_save', { caseId });
  assert.equal(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).context.destination.postalCode, '92705');
});

test('loading needs a cases directory and a readable case, and says when the purchase date is over', async t => {
  const plain = await opened();
  assert.equal((await plain.call('case_load', {})).data.error, 'not_configured');
  const dir = casesDir(t);
  const session = await withCheckout(checkoutStub(), { casesDir: dir });
  await session.call('case_save', { caseId: session.caseId });
  writeFileSync(join(dir, 'broken.json'), '{"secret-note":');
  const later = await connect(undefined, undefined, undefined, { casesDir: dir });
  for (const caseId of ['nowhere', '../escape']) assert.equal((await later.call('case_load', { caseId })).data.error, 'not_found', caseId);
  const broken = await later.call('case_load', { caseId: 'broken' });
  assert.equal(broken.data.error, 'invalid_case');
  assert.doesNotMatch(JSON.stringify(broken.data), /secret-note/);
  assert.deepEqual((await later.call('case_load', {})).data.cases.find((c: { caseId: string }) => c.caseId === 'broken'), { caseId: 'broken', error: 'Invalid JSON' });
  assert.match((await later.call('case_load', { caseId: session.caseId })).data.note, /purchase date has passed/);
});

test('a reopened case never gives the postal code, in any recorded field or in its brief', async t => {
  const dir = casesDir(t);
  const code = '92705';
  const c = {
    id: 'private', item: { ...item, name: `Laptop ${code}` }, context: { ...context, destination: { country: 'US', region: `CA ${code}`, postalCode: code } },
    paths: [offer('best-buy', 300000, 24000).path, offer('shop', 310000, 24800).path] as any[],
    evidence: { e1: { ...evidence('e1', `https://best-buy.example/927/x/%2e%2e/05`), text: 'See best-buy.example/927/x/../05' }, 'match-page': { ...evidence('match-page'), text: `Rule for ${code}` } },
    platform: { stores: { [`s${code}.example`]: { check: null, checkedAt: '2026-12-01T18:00:00Z' } } },
  };
  for (const e of Object.values(c.evidence)) e.source = 'shopper';
  Object.assign(c.paths[0], { seller: `Comp ${code}`, domain: `s-${code}.example`, fulfilment: { method: 'pickup', place: `Santa Ana ${code}`, window: `By Friday to ${code}`, stock: 'ready', evidence: 'e1' } });
  Object.assign(c.paths[1], { channel: 'price_match', matches: 'best-buy', offered: { ...c.paths[1].offered, evidence: 'match-page' }, eligibility: { ...c.paths[1].eligibility, rule: `Stores near ${code}` } });
  writeFileSync(join(dir, 'private.json'), JSON.stringify(c));
  const { call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  const brief = async () => call('case_checkout_brief', { caseId: 'private', pathId: 'shop' });
  for (const result of [await call('case_load', {}), await call('case_load', { caseId: 'private' }), await call('case_compare', { caseId: 'private' }), await brief()]) {
    assert.equal(result.isError, false, JSON.stringify(result.data));
    assert.doesNotMatch(JSON.stringify(result.data), /92705|927\/x/);
  }
  assert.match((await brief()).data.priceMatch.place, /^Withheld/);
});

test('an offer or source id that repeats the postal code is refused, on recording and on loading', async t => {
  const dir = casesDir(t);
  const { call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  const destination = { country: 'US', postalCode: '92705' };
  const { caseId } = (await call('case_open', { item, context: { ...context, destination } })).data;
  const named = offer('best-buy', 300000, 24000);
  for (const bad of [{ path: { ...named.path, id: 'pickup-92705' }, evidence: named.evidence }, { path: named.path, evidence: [...named.evidence, evidence('cart-92705')] }]) {
    const { data } = await call('case_record_offer', { caseId, ...bad });
    assert.equal(data.error, 'invalid_input');
    assert.doesNotMatch(data.message, /92705/);
  }
  // A date in an id is not the code, even when a short code looks like its year.
  const dated = (await call('case_open', { item, context: { ...context, destination: { country: 'AU', postalCode: '2026' } } })).data.caseId;
  assert.equal((await call('case_record_offer', { caseId: dated, ...named, path: { ...named.path, id: 'quote-2026-12-01' } })).isError, false);
  await call('case_record_offer', { caseId, ...named });
  await call('case_save', { caseId });
  const saved = JSON.parse(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
  saved.paths[0].id = 'pickup-92705';
  writeFileSync(join(dir, 'older.json'), JSON.stringify(saved));
  const older = await call('case_load', { caseId: 'older' });
  assert.equal(older.data.error, 'not_available');
  assert.doesNotMatch(JSON.stringify(older.data), /92705/);
});

test('a reopened case can move its decision time, so a recheck counts on the same purchase date', async t => {
  const dir = casesDir(t);
  const first = await withCheckout(checkoutStub(), { casesDir: dir });
  await first.call('case_save', { caseId: first.caseId });
  const { caseId } = first;
  // Still the evening of Dec 1 in California, after the case's default decision time in UTC.
  const later = await connect(undefined, undefined, undefined, { casesDir: dir, now: () => new Date('2026-12-02T02:00:00Z') });
  const loaded = (await later.call('case_load', { caseId })).data;
  assert.match(loaded.note, /later than this case's decision time/);
  assert.doesNotMatch(loaded.note, /has passed/);
  const recheck = offer('best-buy', 290000, 23200);
  const fresh = { ...evidence('recheck'), observedAt: '2026-12-02T01:55:00Z' };
  const path = JSON.parse(JSON.stringify(recheck.path).replaceAll('"e1"', '"recheck"'));
  await later.call('case_record_offer', { caseId, path, evidence: [fresh] });
  assert.equal((await later.call('case_compare', { caseId })).data.first, null);
  assert.match((await later.call('case_compare', { caseId })).data.unranked[0].nextCheck, /Move the decision time to now/);
  const moved = (await later.call('case_load', { caseId, asOf: '2026-12-01T18:00:00-08:00' })).data;
  assert.equal(moved.comparison.first, 'best-buy');
  assert.equal(moved.comparison.ranked[0].totalCents, 313200);
  assert.doesNotMatch(moved.note, /later than/);
  assert.equal((await later.call('case_load', { caseId, asOf: '2026-12-02T18:00:00-08:00' })).data.error, 'invalid_case');
});

test('a save never silently replaces what another session saved', async t => {
  const dir = casesDir(t);
  const a = await withCheckout(checkoutStub(), { casesDir: dir });
  const { caseId } = a;
  await a.call('case_save', { caseId });
  const b = await connect(undefined, undefined, undefined, { casesDir: dir });
  await b.call('case_load', { caseId });
  await b.call('case_record_offer', { caseId, ...offer('micro-center', 280000, 25200) });
  assert.equal((await b.call('case_save', { caseId })).isError, false);
  const paths = () => parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).paths.map(p => p.id);
  assert.match((await a.call('case_load', { caseId })).data.note, /saved copy has changed/);
  const refused = await a.call('case_save', { caseId });
  assert.equal(refused.data.error, 'conflict');
  assert.deepEqual(paths(), ['best-buy', 'micro-center']);
  // The session can take the saved copy and carry on from it, or replace it when told to.
  assert.equal((await a.call('case_load', { caseId, discardChanges: true })).data.paths.length, 2);
  assert.equal((await a.call('case_save', { caseId })).isError, false);
  await b.call('case_record_offer', { caseId, ...offer('apple', 290000, 25200) });
  await b.call('case_save', { caseId });
  assert.equal((await a.call('case_save', { caseId, replace: true })).isError, false);
  assert.deepEqual(paths(), ['best-buy', 'micro-center']);
});

test('a loaded file keeps its name as the id and its example label', async t => {
  const dir = casesDir(t);
  const example = JSON.parse(readFileSync(new URL('./fixtures/cases/espresso-example.json', import.meta.url), 'utf8'));
  writeFileSync(join(dir, 'renamed.json'), JSON.stringify(example));
  const { call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  assert.equal((await call('case_load', {})).data.cases[0].example, true);
  assert.equal((await call('case_load', { caseId: 'renamed' })).data.example, true);
  assert.equal((await call('case_compare', { caseId: 'renamed' })).data.example, true);
  assert.equal((await call('case_checkout_brief', { caseId: 'renamed', pathId: 'kitchen-a' })).data.example, true);
  await call('case_save', { caseId: 'renamed' });
  assert.equal(parseCase(readFileSync(join(dir, 'renamed.json'), 'utf8')).id, 'renamed');
});

test('a long claim keeps its reuse date', async t => {
  const dir = casesDir(t);
  const claim = { ...gradedClaim, condition: 'x'.repeat(600) };
  const { call, caseId } = await withTruth(truthStub({ check: () => ({ status: 'graded', checkId, claims: [claim] }) }), {}, { casesDir: dir });
  await call('case_check_claim', { caseId, claim: 'Example claim.' });
  await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' });
  await call('case_save', { caseId });
  assert.match(parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).evidence['claim:1.1'].text, /reuse until Jan 6, 2027/);
});

test('a broken saved file is named as unreadable, never as another session, and is replaced only on request', async t => {
  const dir = casesDir(t);
  const { call, caseId } = await withCheckout(checkoutStub(), { casesDir: dir });
  writeFileSync(join(dir, `${caseId}.json`), '{');
  const refused = (await call('case_save', { caseId })).data;
  assert.equal(refused.error, 'conflict');
  assert.match(refused.message, /cannot be read/);
  assert.doesNotMatch(refused.message, /session/);
  const { note } = (await call('case_load', { caseId })).data;
  assert.match(note, /cannot be read/);
  assert.doesNotMatch(note, /another session/);
  assert.equal((await call('case_load', { caseId, discardChanges: true })).data.error, 'invalid_case');
  assert.equal((await call('case_compare', { caseId })).data.first, 'best-buy');
  assert.equal((await call('case_save', { caseId, replace: true })).isError, false);
});

test('a claim check pending while another session saves a graded claim still records its answer', async t => {
  const dir = casesDir(t);
  const graded = (text: string) => ({ status: 'graded' as const, checkId, claims: [{ ...gradedClaim, text }] });
  const a = await withTruth(truthStub({ check: input => ('checkId' in input ? graded('From A.') : { status: 'pending', checkId, retryAfterMs: 0 }) }), {}, { casesDir: dir });
  const { caseId } = a;
  await a.call('case_save', { caseId });
  const ask = async (session: typeof a | Awaited<ReturnType<typeof connect>>) => {
    await session.call('case_check_claim', { caseId, claim: 'Example claim.' });
    return (await session.call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' })).data.status;
  };
  assert.equal(await ask(a), 'pending');
  const b = await connect(undefined, undefined, undefined, { casesDir: dir, truth: truthStub({ check: () => graded('From B.') }).truth });
  await b.call('case_load', { caseId });
  assert.equal(await ask(b), 'graded');
  await b.call('case_save', { caseId });
  await a.call('case_load', { caseId, discardChanges: true });
  const answer = await a.call('case_check_claim', { caseId, checkId });
  assert.equal(answer.data.status, 'graded', JSON.stringify(answer.data));
  assert.equal(answer.data.claims[0].evidence, 'claim:2.1');
});

test('a save that fails is not remembered as the saved copy', async t => {
  const dir = casesDir(t);
  const store = caseStore(dir);
  const record = JSON.parse(readFileSync(new URL('./fixtures/cases/espresso-example.json', import.meta.url), 'utf8'));
  await store.write('c', record);
  // A directory in the file's place lets the save get as far as its final rename.
  rmSync(join(dir, 'c.json'));
  mkdirSync(join(dir, 'c.json'));
  await assert.rejects(store.write('c', { ...record, example: false }, true));
  rmSync(join(dir, 'c.json'), { recursive: true });
  writeFileSync(join(dir, 'c.json'), JSON.stringify(record));
  await store.write('c', { ...record, example: false });
});

test('competing saves of one case never both succeed, and a save waits for a live lock but not a dead one', async t => {
  const dir = casesDir(t);
  const record = JSON.parse(readFileSync(new URL('./fixtures/cases/espresso-example.json', import.meta.url), 'utf8'));
  const [a, b] = [caseStore(dir), caseStore(dir)];
  for (let round = 0; round < 40; round++) {
    const id = `c${round}`;
    await a.write(id, record);
    b.take((await b.read(id))!);
    const named = (name: string) => ({ ...record, item: { ...record.item, name } });
    const results = await Promise.allSettled([a.write(id, named('A')), b.write(id, named('B'))]);
    assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
    const saved = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')).item.name;
    assert.equal(saved, results[0].status === 'fulfilled' ? 'A' : 'B');
  }
  // A save waits while another process holds the lock, however long ago it took it, and goes on once that process dies.
  const holder = spawn(process.execPath, ['-e', `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec('BEGIN EXCLUSIVE'); console.log('held'); setInterval(() => {}, 1000);`, join(dir, '.cases.lock')], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => holder.kill('SIGKILL'));
  await once(holder.stdout, 'data');
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, '.cases.lock'), old, old);
  let saved = false;
  const waiting = caseStore(dir).write('c0', record, true).then(() => { saved = true; });
  await wait(300);
  assert.equal(saved, false);
  holder.kill('SIGKILL');
  await waiting;
});

test('a sellout recorded before the decision time moves still holds the older quote after a restock replaces it', async t => {
  const dir = casesDir(t);
  const first = await withCheckout(checkoutStub(), { casesDir: dir });
  await first.call('case_save', { caseId: first.caseId });
  const { caseId } = first;
  for (const early of [false, true]) {
    const { call } = await connect(undefined, undefined, undefined, { casesDir: dir, now: () => new Date('2026-12-02T04:00:00Z') });
    await call('case_load', { caseId });
    const quote = (await call('case_load', { caseId })).data.paths[0];
    const second = async (stock: string, id: string, observedAt: string) => {
      const path = JSON.parse(JSON.stringify(offer('second', 320000, 24000).path).replaceAll('"e1"', `"${id}"`));
      const { data, isError } = await call('case_record_offer', { caseId, path: { ...path, seller: quote.seller, domain: quote.domain, offered: { ...quote.offered, evidence: id },
        fulfilment: { ...quote.fulfilment, stock, evidence: id } }, evidence: [{ ...evidence(id, `https://${quote.domain}/second`), observedAt }] });
      assert.equal(isError, false, JSON.stringify(data));
    };
    if (early) await second('sold_out', 'early', '2026-12-01T20:00:00Z');
    await second('sold_out', 'gone', '2026-12-02T02:30:00Z');
    await second('ready', 'back', '2026-12-02T03:00:00Z');
    const held = (c: { unranked: { path: string; reason: string }[] }) => c.unranked.find(a => a.path === 'best-buy')?.reason;
    // Until the time moves, the earlier sellout still holds the quote.
    if (early) assert.equal(held((await call('case_compare', { caseId })).data as any), 'sold_out');
    const { comparison } = (await call('case_load', { caseId, asOf: '2026-12-01T19:00:00-08:00' })).data;
    if (early) {
      // The earlier sellout still counts at a time between the two.
      assert.equal(held((await call('case_load', { caseId, asOf: '2026-12-01T12:30:00-08:00' })).data.comparison), 'sold_out');
      await second('sold_out', 'again', '2026-12-02T03:10:00Z');
      await second('sold_out', 'again', '2026-12-02T03:10:00Z');
      await second('sold_out', 'last', '2026-12-02T03:50:00Z');
      await second('ready', 'restock', '2026-12-02T03:55:00Z');
      await call('case_save', { caseId });
      const kept = parseCase(readFileSync(join(dir, `${caseId}.json`), 'utf8')).priorStock!;
      assert.deepEqual(kept.map(p => p.fulfilment.evidence), ['early', 'gone', 'again', 'last']);
      const middle = (await call('case_load', { caseId, asOf: '2026-12-01T19:30:00-08:00' })).data.comparison;
      assert.deepEqual(middle.unranked.find((a: { path: string }) => a.path === 'best-buy').stockUpdate, { stock: 'sold_out', evidence: 'again' });
    }
    assert.equal(comparison.first, 'second');
    assert.equal(held(comparison), 'sold_out');
    assert.equal(comparison.couldChange, null);
  }
});

test('a reopened case withholds the postal code from the category, an observed currency and a savings channel', async t => {
  const dir = casesDir(t);
  const code = '92705';
  const c = { id: 'private', item: { ...item, shelf: { slug: `laptops-${code}`, status: 'unresolved' } },
    context: { ...context, destination: { country: 'US', postalCode: code } }, paths: [offer('best-buy', 300000, 24000).path, { ...offer('plain', 300000, 24000).path, domain: 'best-buy.example' }] as any[], evidence: { e1: evidence('e1') } };
  c.paths[0].lines[0].observed = { cents: 1, currency: code, rate: 1, rateEvidence: 'e1' };
  Object.assign(c, { platform: { lookups: { 'best-buy.example': { state: 'scoped_negative', offers: 0, channels: ['catalog', `store-${code}`], checkedAt: '2026-12-01T18:00:00Z', evidence: 'e1', freshness: 'measured' } } } });
  writeFileSync(join(dir, 'private.json'), JSON.stringify(c));
  const { call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  const result = await call('case_load', { caseId: 'private' });
  assert.equal(result.isError, false, JSON.stringify(result.data));
  assert.doesNotMatch(JSON.stringify(result.data), /92705/);
  assert.equal(result.data.platform.lookups['best-buy.example'].channels[0], 'catalog');
  const brief = await call('case_checkout_brief', { caseId: 'private', pathId: 'plain' });
  assert.equal(brief.isError, false, JSON.stringify(brief.data));
  assert.doesNotMatch(JSON.stringify(brief.data), /92705/);
});

test('a source id cannot borrow a server prefix to carry the postal code', async t => {
  const dir = casesDir(t);
  const { call } = await connect(undefined, undefined, undefined, { casesDir: dir });
  const destination = { country: 'US', postalCode: '92705' };
  const { caseId } = (await call('case_open', { item, context: { ...context, destination } })).data;
  const named = offer('best-buy', 300000, 24000);
  for (const prefix of ['claim', 'law', 'gate', 'codes', 'lead', 'policy']) {
    const { data } = await call('case_record_offer', { caseId, path: named.path, evidence: [...named.evidence, evidence(`${prefix}:mine`)] });
    assert.equal(data.error, 'invalid_input', prefix);
  }
  // An offer id shaped like one of this server's source ids is still the shopper's own.
  const short = (await call('case_open', { item, context: { ...context, destination: { country: 'AU', postalCode: '2026' } } })).data.caseId;
  for (const id of ['claim:2026.1', 'lead:2026.1', 'codes:shop:2026', 'policy:shop:returns:2026.1']) {
    assert.equal((await call('case_record_offer', { caseId: short, ...named, path: { ...named.path, id } })).data.error, 'invalid_input', id);
  }
  await call('case_record_offer', { caseId, ...named });
  await call('case_save', { caseId });
  const saved = JSON.parse(readFileSync(join(dir, `${caseId}.json`), 'utf8'));
  for (const id of ['claim:92705', 'lead:92705.1', 'policy:92705.example:returns:1.1', 'codes:s-92705.example:1', 'law:92705:x']) {
    writeFileSync(join(dir, 'older.json'), JSON.stringify({ ...saved, evidence: { ...saved.evidence, [id]: evidence(id) } }));
    assert.equal((await call('case_load', { caseId: 'older' })).data.error, 'not_available', id);
  }
  // The numbers this server and its provider give are not the code.
  const kept = { 'lead:2.1': evidence('lead:2.1'), 'law:pack-92705:x': { ...evidence('law:pack-92705:x'), source: 'truth_graph', url: null } };
  writeFileSync(join(dir, 'newer.json'), JSON.stringify({ ...saved, evidence: { ...saved.evidence, ...kept } }));
  assert.equal((await call('case_load', { caseId: 'newer' })).isError, false);
});

test('a code, policy or offer search pending while another session saves still records its answer', async t => {
  const dir = casesDir(t);
  const url = 'https://best-buy.example/returns';
  const searches = (name: string, before: () => Promise<void> = async () => {}) => ({
    casesDir: dir,
    checkout: { ...checkoutStub().checkout, lookupMerchant: async () => { await before(); return codesFound(); } },
    policy: { find: async () => { await before(); return [{ url, title: name, text: `Rule from ${name}.` }]; } },
    offers: { find: async () => { await before(); return [{ title: `Listing from ${name}`, seller: 'Shop', url: 'https://shop.example/p', priceCents: 1000 }]; } },
  }) as unknown as Parameters<typeof connect>[3] & { policy: Parameters<typeof connect>[1] };
  const calls: [string, Record<string, string>, RegExp][] = [
    ['case_check_codes', { pathId: 'best-buy' }, /^codes:/], ['case_find_policy', { pathId: 'best-buy', topic: 'price_match' }, /^policy:/], ['case_find_offers', {}, /^lead:/],
  ];
  for (const [tool, args, ids] of calls) {
    let interrupt = async () => {};
    const aOptions = searches('A', () => interrupt()), bOptions = searches('B');
    const a = await connect(undefined, aOptions.policy, undefined, aOptions), b = await connect(undefined, bOptions.policy, undefined, bOptions);
    const caseId = `pending-${tool.slice(5).replace('_', '-')}`;
    const { path, evidence: sources } = offer('best-buy', 300000, 24000);
    writeFileSync(join(dir, `${caseId}.json`), JSON.stringify({ id: caseId, item, context, paths: [path], evidence: { e1: sources[0] } }));
    await a.call('case_load', { caseId });
    interrupt = async () => {
      await b.call('case_load', { caseId });
      const other = await b.call(tool, { caseId, ...args });
      assert.equal(other.isError, false, JSON.stringify(other.data));
      await b.call('case_save', { caseId });
      await a.call('case_load', { caseId, discardChanges: true });
    };
    const answer = await a.call(tool, { caseId, ...args });
    assert.equal(answer.isError, false, `${tool}: ${JSON.stringify(answer.data)}`);
    const kept = (await a.call('case_load', { caseId })).data.evidence.filter((e: { id: string }) => ids.test(e.id));
    // Each answer keeps its own number, whatever the number of entries it wrote.
    assert.deepEqual([...new Set(kept.map((e: { id: string }) => /^(?:codes:[^:]+|policy:[^:]+:[^:]+|lead):(\d+)/.exec(e.id)![1]))], ['1', '2'], tool);
  }
});
