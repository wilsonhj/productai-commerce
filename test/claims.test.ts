import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { cards } from '../src/cards.ts';
import { createClaimCheck } from '../src/claims.ts';
import { createLiveTruth, mapCheck, TruthError, type ClaimAnswer } from '../src/engine/truth.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { readJson, secondCard as card, startApp } from './fixtures/http.ts';

const checkId = 'chk_' + 'a'.repeat(32);
const pending = { status: 'pending', checkId, retryAfterMs: 2300 } as const;
const finding = {
  text: 'Example statement.', state: 'checked_not_settled', condition: 'On AC power.', qualifier: 'Typical use.',
  plainTruth: 'No conclusive result.', whatWouldChange: 'Independent measurements.', reuseUntil: '2030-01-01T00:00:00Z',
} as const;
const graded: ClaimAnswer = { status: 'graded', checkId, claims: [{ index: 0, reason: 'private', ...finding }] };
const path = '/api/claims/check';
const request = { cardId: card.id };
const statement = `${card.claim} ${card.sourceUrl}`;

test('claim checks require explicit, same-origin catalog requests and never disclose check IDs', async t => {
  const calls: unknown[] = [];
  const logs = t.mock.method(console, 'info', () => {});
  let time = 0;
  const app = await startApp(t, {
    mode: 'live', cards: [card], deals: fixtureDeals, now: () => time,
    claims: { check: async input => { calls.push(input); return calls.length === 1 ? pending : graded; } },
  });
  const page = await app.visit();
  assert.match(page.html, /Check product claim/);
  await readJson(await app.request(path), 405);
  await readJson(await app.request(path, { method: 'POST', headers: { Origin: 'https://example.net' } }), 403);
  await readJson(await app.post(path, { ...request, claim: 'arbitrary' }), 400);
  await readJson(await app.post(path, { ...request, checkId }), 400);
  await readJson(await app.post(path, { cardId: 'unknown' }), 404);
  assert.deepEqual(calls, []);
  const first = await app.post(path, request);
  assert.equal(first.headers.get('retry-after'), '3');
  assert.deepEqual(await readJson(first, 202), { mode: 'live', status: 'pending', retryAfterSeconds: 3 });
  time = 2299;
  assert.deepEqual(await readJson(await app.post(path, request), 202), { mode: 'live', status: 'pending', retryAfterSeconds: 1 });
  assert.deepEqual(calls, [{ claim: statement }]);
  time++;
  assert.deepEqual(await readJson(await app.post(path, request), 200), { mode: 'live', status: 'graded', claims: [finding] });
  assert.deepEqual(calls, [{ claim: statement }, { checkId }]);
  const log = logs.mock.calls.flatMap(call => call.arguments).join('');
  assert.match(log, /"operation":"claim"/);
  assert.doesNotMatch(log, /chk_|illustrative|private|Example statement/);
});

test('the reader shows the exact statement and catalog link before the click sends them', async t => {
  t.mock.method(console, 'info', () => {});
  const calls: { claim?: string }[] = [];
  const app = await startApp(t, {
    mode: 'live', cards: [card], deals: fixtureDeals,
    claims: { check: async input => { calls.push(input as { claim: string }); return graded; } },
  });
  const { html } = await app.visit();
  const shown = html.match(/id="claim-sent">([\s\S]*?)<\/p>/)?.[1].replace(/<[^>]+>/g, '');
  await readJson(await app.post(path, { ...request, sourceUrl: 'https://example.net/other' }), 400);
  await readJson(await app.post(path, request), 200);
  assert.deepEqual(calls, [{ claim: statement }]);
  assert.equal(shown, statement);
});

test('every catalog link sent with a claim is a public https page without a query or credentials', () => {
  for (const { sourceUrl } of cards) {
    const url = new URL(sourceUrl);
    assert.deepEqual([url.protocol, url.username, url.password, url.search, url.hash], ['https:', '', '', '', ''], sourceUrl);
  }
});

test('claim checks are absent without a source and rejected on fixture or public profiles', async t => {
  t.mock.method(console, 'info', () => {});
  const options = { deals: fixtureDeals, claims: { check: async () => graded } };
  const hosted = { host: 'app.example.com', token: 'a'.repeat(32) };
  assert.throws(() => createApp({ ...options, mode: 'fixture' }), /local live/);
  assert.throws(() => createApp({ ...options, mode: 'live', hosted }), /local live/);
  assert.throws(() => createApp({ ...options, mode: 'live', hosted,
    pilot: { operatorToken: 'b'.repeat(32), grantLimit: 1, feedbackEnabled: false } }), /local live/);
  const app = await startApp(t, { mode: 'live', deals: fixtureDeals });
  assert.doesNotMatch((await app.visit()).html, /Check product claim/);
  await readJson(await app.post(path, request), 404);
});

// Past its reuse date, so every click is a new dispatch rather than a reuse.
const expiredAnswer: ClaimAnswer = { status: 'graded', checkId, claims: [
  { index: 0, reason: null, ...finding, reuseUntil: '2000-01-01T00:00:00Z' },
] };

test('a graded answer is reused until the earliest reuse date the provider gave', async () => {
  let time = Date.parse('2026-01-01T00:00:00Z');
  let calls = 0;
  const check = createClaimCheck({ check: async () => { calls++; return { status: 'graded', checkId, claims: [
    { index: 0, reason: null, ...finding },
    { index: 1, reason: null, ...finding, reuseUntil: '2026-02-01T00:00:00Z' },
  ] }; } }, () => time);
  const first = await check(card);
  assert.ok(!('reused' in first));
  time += 1000;
  for (let n = 0; n < 20; n++) {
    assert.deepEqual(await check(card), { ...first, reused: true, checkedAt: '2026-01-01T00:00:00.000Z' });
  }
  assert.equal(calls, 1);
  // A changed statement or link is a different request, so it is asked again.
  assert.ok(!('reused' in await check({ ...card, sourceUrl: 'https://example.com/other' })));
  assert.equal(calls, 2);
  time = Date.parse('2026-02-01T00:00:00Z');
  assert.ok(!('reused' in await check(card)));
  assert.equal(calls, 3);
});

test('a reused answer spends no allowance and stays available after it is used up', async () => {
  let calls = 0;
  const check = createClaimCheck({ check: async () => ++calls === 1 ? graded : expiredAnswer });
  await check(card);
  await check(card);
  const other = { ...card, id: 'other', claim: 'Different.' };
  for (let n = 1; n < 10; n++) assert.equal((await check(other)).status, 'graded');
  assert.deepEqual(await check(other), { error: 'allowance_used' });
  assert.equal((await check(card)).reused, true);
  assert.equal(calls, 10);
});

test('answers without a full, current reuse date are asked again', async () => {
  const claims = [{ index: 0, reason: null, ...finding }];
  const answers: ClaimAnswer[] = [
    expiredAnswer,
    { status: 'graded', checkId, claims, reuseUntil: '2000-01-01T00:00:00Z' },
    { status: 'graded', checkId, claims, reuseUntil: 'soon' },
    { status: 'graded', checkId, claims, unresolved: 1 },
    { status: 'not_covered', reason: null },
  ];
  for (const answer of answers) {
    let calls = 0;
    const check = createClaimCheck({ check: async () => { calls++; return answer; } });
    await check(card);
    await check(card);
    assert.equal(calls, 2, JSON.stringify(answer));
  }
  const payload = { contract: 'axioms/1', status: 'graded', claims: [], unresolved: [{ index: 1 }], reuse_until: '2027-01-01T00:00:00Z' };
  assert.deepEqual(mapCheck(payload, false), { status: 'graded', checkId: null, claims: [], reuseUntil: '2027-01-01T00:00:00Z', unresolved: 1 });
});

test('the shopper is told how many statements Axioms left ungraded, without the provider text for them', async () => {
  const check = createClaimCheck({ check: async () => mapCheck({ contract: 'axioms/1', status: 'graded', check_id: checkId,
    claims: [{ index: 0, text: 'Example statement.', state: 'verified', reuse_until: '2030-01-01T00:00:00Z' }],
    unresolved: [1, 2].map(index => ({ index, text: 'PRIVATE ungraded text', status: 'check_failed', retry_after_ms: 1000 })),
  }, false) });
  const result = await check(card);
  assert.equal(result.unresolved, 2);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|check_failed/);
  const { renderClaimFindings } = await import('../src/reader/client.js');
  const { renderEvidence } = await import('../src/reader/shortlist-live.js');
  const line = /Axioms could not grade 2 more statements from this claim, so they are not listed\. This says nothing for or against them\./;
  assert.match(renderClaimFindings(result.claims, result.unresolved), line);
  assert.match(renderEvidence({ provider: 'claim', scope: 'claim', url: 'https://mcp.axioms.ai/mcp', status: 'graded',
    retrievedAt: '2026-12-01T00:00:00Z', claim: result }), line);
  assert.match(renderClaimFindings(result.claims, 1), /could not grade 1 more statement from this claim, so it is not listed\. This says nothing for or against it\./);
  assert.doesNotMatch(renderClaimFindings(result.claims), /could not grade/);
});

test('claim allowance counts actual dispatches, including follow-ups, and prevents concurrent calls', async () => {
  const first = Promise.withResolvers<ClaimAnswer>();
  let calls = 0;
  const check = createClaimCheck({ check: async () => ++calls === 1 ? first.promise : expiredAnswer });
  const active = check(card);
  assert.deepEqual(await check(card), { error: 'busy' });
  first.resolve(expiredAnswer);
  await active;
  for (let n = 1; n < 10; n++) assert.equal((await check(card)).status, 'graded');
  assert.deepEqual(await check(card), { error: 'allowance_used' });
  assert.equal(calls, 10);
});

test('pending checks stay bound to a card and wait for an explicit follow-up', async () => {
  let time = 0;
  const inputs: unknown[] = [];
  const check = createClaimCheck({ check: async input => {
    inputs.push(input);
    if (inputs.length === 1) return pending;
    if (inputs.length === 2) return { status: 'refused', reason: 'private' };
    return { ...graded, checkId: 'chk_' + 'b'.repeat(32) };
  } }, () => time);
  assert.deepEqual(await check(card), { status: 'pending', retryAfterSeconds: 3 });
  assert.deepEqual(await check({ ...card, id: 'other', claim: 'Different.' }), { status: 'refused' });
  time += 2299;
  assert.deepEqual(await check(card), { status: 'pending', retryAfterSeconds: 1 });
  time++;
  assert.deepEqual(await check(card), { error: 'unavailable' });
  assert.deepEqual(inputs, [{ claim: statement }, { claim: `Different. ${card.sourceUrl}` }, { checkId }]);
});

test('claim checks suppress provider diagnostics, block repeated capped calls and reject malformed grades', async () => {
  let calls = 0;
  let time = 0;
  const check = createClaimCheck({ check: async () => {
    calls++;
    if (calls === 1) throw new TruthError('rate_limited', new Date(60_000).toISOString());
    if (calls === 2) throw new TruthError('access');
    if (calls === 3) throw new Error('private');
    return mapCheck({ contract: 'axioms/1', status: 'graded', claims: [{ state: 'invented' }] }, false);
  } }, () => time);
  assert.deepEqual(await check(card), { error: 'rate_limited', retryAfterSeconds: 60 });
  time = 59000;
  assert.deepEqual(await check(card), { error: 'rate_limited', retryAfterSeconds: 1 });
  assert.equal(calls, 1);
  time += 1000;
  assert.deepEqual(await check(card), { error: 'access' });
  assert.deepEqual(await check(card), { error: 'unavailable' });
  assert.deepEqual(await check(card), { error: 'unavailable' });
  for (const status of ['not_covered', 'check_failed', 'budget_deferred', 'refused'] as const) {
    const refused = createClaimCheck({ check: async () => ({ status, reason: 'private' }) });
    assert.deepEqual(await refused(card), { status });
  }
});

test('a statement skipped for want of the product record is marked so, without the provider reason', async () => {
  const reason = 'record not fetched: pass product_url';
  const skipped = { ...finding, state: 'not_covered', reason } as const;
  const check = createClaimCheck({ check: async () => ({ status: 'graded', checkId, claims: [
    { ...skipped, index: 0 },
    { ...skipped, index: 1, reason: 'no law bears on it' },
    { ...skipped, index: 2, state: 'checked_not_settled' },
  ] }) });
  const result = await check(card);
  assert.deepEqual(result.claims?.map(claim => claim.needs), ['product_record', undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(result), /product_url|record not fetched|law bears/);
  const whole = createClaimCheck({ check: async () => ({ status: 'not_covered', reason }) });
  assert.deepEqual(await whole(card), { status: 'not_covered', needs: 'product_record' });
  const refused = createClaimCheck({ check: async () => ({ status: 'refused', reason }) });
  assert.deepEqual(await refused(card), { status: 'refused' });
});

test('Axioms transport sends only the claim and later its ID to the fixed tool', async t => {
  const calls: unknown[] = [];
  const source = createLiveTruth('example-only', { fetch: async (url, init = {}) => {
    assert.equal(String(url), 'https://mcp.axioms.ai/mcp');
    assert.equal(init.redirect, 'error');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { method, params, id } = JSON.parse(String(init.body));
    const respond = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return respond({
      protocolVersion: '2025-06-18', serverInfo: { name: 'example', version: '1' }, capabilities: { tools: {} },
    });
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    calls.push(params);
    return respond({ content: [], structuredContent: {
      contract: 'axioms/1', status: 'pending', check_id: checkId, claims: [], retry_after_ms: 2300,
    } });
  } });
  t.after(() => source.close());
  assert.deepEqual(calls, []);
  assert.deepEqual(await source.check({ claim: card.claim }), pending);
  assert.deepEqual(await source.check({ checkId }), pending);
  assert.deepEqual(calls, [
    { name: 'axioms_check', arguments: { claim: card.claim } },
    { name: 'axioms_check', arguments: { check_id: checkId } },
  ]);
});
