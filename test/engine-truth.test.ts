import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLiveTruth, mapCheck, mapShelf, TruthError } from '../src/engine/truth.ts';

// Shapes follow the provider's published output schema and a response captured on 2026-12-07.
// Law text here is invented.
const law = { id: 'LAP.L1.1.2', text: 'Example law about sustained power.', tier: 'forged', layer: 'L1' };
function okPack(extra: Record<string, unknown> = {}) {
  return {
    contract: 'axioms/1', status: 'ok',
    pack: { pack_id: 'pack_v1_laptops_0001', category: 'laptops', generated_at: '2026-12-03T00:00:00.000Z', corpus_epoch: '2026-12-03',
      laws: [law], gates: [{ id: 'LAP.G1', text: 'Example gate.', tier: 'probable' }], use: 'Instructions for an assistant.', token_estimate: 900 },
    resolved: { by: 'slug', input: 'laptops' },
    provenance: { ring: 1, generation: 'pre_v4', verification_status: 'baseline_unverified' },
    consultation_focus: { context_terms: ['battery'], matched_terms: ['battery'], unaddressed_terms: ['open-box'], laws: ['LAP.L1.1.2'], gates: [],
      live_lookup: true, live_kinds: ['prices and deals'] },
    ...extra,
  };
}
const failsAs = (code: string) => (error: unknown) => error instanceof TruthError && error.code === code;

test('a shelf answer keeps the laws, gates, resolution and provenance, and drops the assistant instructions', () => {
  assert.deepEqual(mapShelf(okPack(), false), {
    status: 'ok', category: 'laptops', resolvedBy: 'slug', packId: 'pack_v1_laptops_0001', corpusEpoch: '2026-12-03',
    verification: 'baseline_unverified', laws: [law], gates: [{ id: 'LAP.G1', text: 'Example gate.', tier: 'probable' }],
    unaddressedTerms: ['open-box'], liveKinds: ['prices and deals'],
  });
});

test('a shelf answer without a resolution or provenance says so instead of assuming an exact match', () => {
  const { resolved, provenance, consultation_focus, ...bare } = okPack();
  const mapped = mapShelf(bare, false);
  assert.equal(mapped.status, 'ok');
  assert.deepEqual([mapped.status === 'ok' && mapped.resolvedBy, mapped.status === 'ok' && mapped.verification], [null, null]);
});

test('an uncovered shelf returns its reason and only slug-shaped nearby shelves', () => {
  const mapped = mapShelf({ contract: 'axioms/1', status: 'not_covered', reason: 'shelf_not_served', nearest_deep_shelves: ['laptops', 'Not A Slug!', 'tv-displays'] }, false);
  assert.deepEqual(mapped, { status: 'not_covered', reason: 'shelf_not_served', nearestShelves: ['laptops', 'tv-displays'] });
});

test('a malformed shelf answer is no answer', () => {
  const broken: unknown[] = [
    null, 'text', { status: 'ok' }, okPack({ contract: 'axioms/2' }), okPack({ status: 'maybe' }),
    okPack({ pack: { ...okPack().pack, laws: [{ ...law, tier: 'certain' }] } }),
    okPack({ pack: { ...okPack().pack, laws: [{ ...law, text: 7 }] } }),
    okPack({ pack: { ...okPack().pack, category: 'Not A Slug' } }),
    okPack({ pack: { ...okPack().pack, pack_id: undefined } }),
    okPack({ resolved: { by: 'guess', input: 'laptops' } }),
  ];
  for (const payload of broken) assert.throws(() => mapShelf(payload, false), failsAs('unavailable'), JSON.stringify(payload)?.slice(0, 80));
  assert.throws(() => mapShelf(okPack(), true), failsAs('unavailable'));
});

test('a daily cap is a rate limit with its reset time', () => {
  assert.throws(() => mapShelf({ contract: 'axioms/1', status: 'refused', error: 'rate_capped', limit: 'unique_laws_daily', resets_at: '2026-12-16T00:00:00Z' }, false),
    (error: unknown) => error instanceof TruthError && error.code === 'rate_limited' && error.resetsAt === '2026-12-16T00:00:00Z');
});

const graded = {
  contract: 'axioms/1', status: 'graded', check_id: 'chk_' + 'a'.repeat(32), source: 'fresh',
  claims: [{ index: 0, text: 'Example claim.', state: 'checked_not_settled', plain_truth: 'Not settled.', tier: null, what_would_change: 'A primary record.',
    qualifier: 'In typical use.', condition: 'Only at full brightness.', reason: null, recheck_by: '2027-01-06', reuse_until: '2027-01-06T00:00:00.000Z', graded_at: '2026-12-07T20:45:01.696Z' }],
};

test('a pending check keeps its id and wait; a graded one keeps each claim state and what would change it', () => {
  assert.deepEqual(mapCheck({ contract: 'axioms/1', status: 'pending', check_id: graded.check_id, source: 'fresh', claims: [], retry_after_ms: 3000 }, false),
    { status: 'pending', checkId: graded.check_id, retryAfterMs: 3000 });
  assert.deepEqual(mapCheck(graded, false), { status: 'graded', checkId: graded.check_id, claims: [
    { index: 0, text: 'Example claim.', state: 'checked_not_settled', plainTruth: 'Not settled.', whatWouldChange: 'A primary record.', condition: 'Only at full brightness.', qualifier: 'In typical use.', reason: null, reuseUntil: '2027-01-06T00:00:00.000Z' }] });
  assert.deepEqual(mapCheck({ contract: 'axioms/1', status: 'budget_deferred', check_id: null, source: 'fresh', claims: [], reason: 'later' }, false),
    { status: 'budget_deferred', reason: 'later' });
});

test('a malformed check answer is no answer', () => {
  const broken: unknown[] = [
    { ...graded, claims: [{ ...graded.claims[0], state: 'true' }] }, { ...graded, claims: 'none' }, { ...graded, status: 'done' },
    { contract: 'axioms/1', status: 'pending', check_id: 'not-an-id', source: 'fresh', claims: [] },
    { ...graded, claims: [{ ...graded.claims[0], reuse_until: 'soon' }] },
  ];
  for (const payload of broken) assert.throws(() => mapCheck(payload, false), failsAs('unavailable'), JSON.stringify(payload).slice(0, 80));
});

type ToolCall = { name: string; arguments: Record<string, unknown> };
function transportStub(reply: (call: ToolCall) => unknown | Response) {
  const calls: ToolCall[] = [];
  const methods: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    assert.equal(String(url), 'https://mcp.axioms.ai/mcp');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('authorization'), 'Bearer example-only');
    assert.equal(init.redirect, 'error');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    if (init.method === 'DELETE') { methods.push('DELETE'); return new Response(null, { status: 204 }); }
    const request = JSON.parse(String(init.body));
    methods.push(request.method);
    const send = (result: unknown, session = false) => new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }),
      { headers: { 'content-type': 'application/json', ...(session ? { 'mcp-session-id': 'example-session' } : {}) } });
    if (request.method === 'initialize') return send({ protocolVersion: '2025-06-18', serverInfo: { name: 'example', version: '1' }, capabilities: { tools: {} } }, true);
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202 });
    calls.push(request.params);
    const answer = reply(request.params);
    return answer instanceof Response ? answer : send({ structuredContent: answer, content: [] });
  };
  return { fetch, calls, methods };
}

test('the live source sends only the slug and question to consult, only the slug to ground, and reuses one session', async () => {
  const stub = transportStub(() => okPack());
  const truth = createLiveTruth('example-only', { fetch: stub.fetch });
  assert.equal((await truth.consult('laptops', 'MacBook Pro. Weighing: battery.')).status, 'ok');
  assert.equal((await truth.ground('laptops')).status, 'ok');
  assert.deepEqual(stub.calls, [
    { name: 'axioms_consult', arguments: { category: 'laptops', question: 'MacBook Pro. Weighing: battery.' } },
    { name: 'axioms_ground', arguments: { category: 'laptops' } },
  ]);
  assert.equal(stub.methods.filter(m => m === 'initialize').length, 1);
  await truth.close();
  assert.ok(stub.methods.includes('DELETE'));
});

test('the live source starts a check with the claim and polls it by id alone', async () => {
  const stub = transportStub(call => ('check_id' in call.arguments ? graded
    : { contract: 'axioms/1', status: 'pending', check_id: graded.check_id, source: 'fresh', claims: [], retry_after_ms: 3000 }));
  const truth = createLiveTruth('example-only', { fetch: stub.fetch });
  assert.equal((await truth.check({ claim: 'Example claim.', category: 'laptops' })).status, 'pending');
  assert.equal((await truth.check({ checkId: graded.check_id })).status, 'graded');
  assert.deepEqual(stub.calls.map(c => c.arguments), [{ claim: 'Example claim.', category: 'laptops' }, { check_id: graded.check_id }]);
  await truth.close();
});

test('the live source reports refused access, a rate limit and a broken answer as such, and needs a key', async () => {
  for (const [status, code] of [[401, 'access'], [403, 'access'], [429, 'rate_limited'], [500, 'unavailable']] as const) {
    const truth = createLiveTruth('example-only', { fetch: transportStub(() => new Response(null, { status })).fetch });
    await assert.rejects(truth.ground('laptops'), failsAs(code), String(status));
    await truth.close();
  }
  const malformed = createLiveTruth('example-only', { fetch: transportStub(() => ({ status: 'ok' })).fetch });
  await assert.rejects(malformed.ground('laptops'), failsAs('unavailable'));
  await malformed.close();
  await assert.rejects(createLiveTruth(undefined).ground('laptops'), failsAs('access'));
});

test('after a failed request the next call opens a fresh session', async () => {
  let fail = true;
  const stub = transportStub(() => (fail ? new Response(null, { status: 500 }) : okPack()));
  const truth = createLiveTruth('example-only', { fetch: stub.fetch });
  await assert.rejects(truth.ground('laptops'), failsAs('unavailable'));
  fail = false;
  assert.equal((await truth.ground('laptops')).status, 'ok');
  assert.equal(stub.methods.filter(m => m === 'initialize').length, 2);
  await truth.close();
});
