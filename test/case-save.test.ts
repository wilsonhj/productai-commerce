// Saving a purchase case to the cases directory, and reading it back as a file and as a case page.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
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
  assert.equal(saved.evidence['claim:1.1'].text, 'verified (For the base model only.; reuse until Jan 6, 2027): Example claim. Finding: Rated at 22 hours of video playback.');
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
  const dir = casesDir(t);
  const shown: Record<string, string> = {};
  for (const verification of ['baseline_unverified', null, 'forged_verified'] as const) {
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
  assert.deepEqual(readdirSync(dir), [`${caseId}.json`], 'no temporary file is left behind');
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
    assert.equal(saved.priorStock?.length, 1);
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
