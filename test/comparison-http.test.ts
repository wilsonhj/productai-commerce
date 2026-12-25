import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { cards } from '../src/cards.ts';
import { createComparisonAdvisor } from '../src/comparison-ai.ts';
import { comparisonSettings } from '../src/comparison-settings.ts';
import type { ComparisonOption, ComparisonRequest, ComparisonResult } from '../src/contract.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { readJson, startApp } from './fixtures/http.ts';

const cardId = cards[0].id;
const request = { cardId, prompt: 'Something quiet for a flat', zip: '90401' };
const empty = (mode: 'fixture' | 'live'): ComparisonResult => ({
  mode, options: [], evidence: [], notice: 'Example data.',
  interpretation: { requiredConditions: [], excludedConditions: [], conflictingConditions: [], budgetCents: null },
});

test('research starts only from a same-origin POST for a catalog card, and the log names no input', async t => {
  const log: string[] = [];
  t.mock.method(console, 'info', (line: string) => { log.push(line); });
  const received: [string, ComparisonRequest][] = [];
  const app = await startApp(t, { mode: 'fixture', deals: fixtureDeals, comparison: {
    mode: 'fixture', lookup: async (card, input) => { received.push([card.id, input]); return empty('fixture'); },
  } });
  const route = '/api/comparison';
  const send = (headers: Record<string, string>) => app.request(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(request),
  });

  assert.match(await (await app.request(`/cards/${cardId}/compare`)).text(), /id="automatic-comparison"/);
  const opened = await app.request(route);
  assert.equal(opened.headers.get('allow'), 'POST');
  await readJson(opened, 405);
  await readJson(await send({}), 403);
  await readJson(await send({ Origin: 'https://example.net' }), 403);
  const otherHost = await app.raw(route, { method: 'POST', body: JSON.stringify(request),
    headers: { Host: 'cards.example.com', Origin: 'http://cards.example.com', 'Content-Type': 'application/json' } });
  assert.equal(otherHost.status, 403);
  for (const changed of [
    { url: 'https://example.com/item' }, { zip: '9040' }, { zip: '90401-1234' }, { zip: 90401 }, { zip: '' }, { prompt: '  ' }, { prompt: 7 }, { cardId: 7 },
  ]) {
    assert.deepEqual(await readJson(await app.post(route, { ...request, ...changed }), 400), { mode: 'fixture', error: 'invalid_request' });
  }
  await readJson(await app.post(route, { cardId }), 400);
  await readJson(await app.post(route, { ...request, cardId: 'no-such-card' }), 404);
  assert.deepEqual(received, []);

  assert.deepEqual(await readJson(await app.post(route, { ...request, prompt: ` ${request.prompt} ` }), 200), empty('fixture'));
  await readJson(await app.post(route, { cardId, prompt: request.prompt }), 200);
  assert.deepEqual(received, [
    [cardId, { prompt: request.prompt, zip: request.zip }], [cardId, { prompt: request.prompt }],
  ]);
  const { operation, state, status } = JSON.parse(log.at(-1)!);
  assert.deepEqual({ operation, state, status }, { operation: 'comparison', state: 'ok', status: 200 });
  for (const secret of [request.prompt, request.zip, cardId]) assert.ok(!log.join('\n').includes(secret), secret);
});

test('settings turn research on only for a matching local server, and the advisor only for live research', () => {
  assert.equal(comparisonSettings({}, 'fixture', true)?.mode, 'fixture');
  assert.equal(comparisonSettings({ COMPARISON_MODE: '', COMPARISON_AI: '' }, 'fixture', true)?.mode, 'fixture');
  for (const [env, mode, local] of [
    [{}, 'live', true], [{}, 'fixture', false], [{ COMPARISON_MODE: 'off' }, 'fixture', true],
  ] as const) assert.equal(comparisonSettings(env, mode, local), undefined);

  const key = { PERPLEXITY_API_KEY: 'test-only' };
  for (const [env, mode, local, message] of [
    [{ COMPARISON_MODE: 'demo' }, 'fixture', true, /COMPARISON_MODE must be off, fixture or live/],
    [{ COMPARISON_AI: 'yes' }, 'fixture', true, /COMPARISON_AI must be off or claude/],
    [{ COMPARISON_AI: 'claude' }, 'fixture', true, /COMPARISON_AI requires COMPARISON_MODE=live/],
    [{ COMPARISON_MODE: 'fixture' }, 'fixture', false, /requires loopback/],
    [{ COMPARISON_MODE: 'fixture' }, 'live', true, /COMPARISON_MODE matching DEALS_MODE/],
    [{ ...key, COMPARISON_MODE: 'live' }, 'live', false, /requires loopback/],
    [{ ...key, COMPARISON_MODE: 'live' }, 'fixture', true, /COMPARISON_MODE matching DEALS_MODE/],
  ] as const) assert.throws(() => comparisonSettings(env, mode, local), message);
  assert.throws(() => comparisonSettings({ COMPARISON_MODE: 'live' }, 'live', true), /PERPLEXITY_API_KEY/);

  assert.equal(comparisonSettings({ ...key, COMPARISON_MODE: 'live' }, 'live', true)?.recommend, undefined);
  assert.equal(typeof comparisonSettings({ ...key, COMPARISON_MODE: 'live', COMPARISON_AI: 'claude' }, 'live', true)?.recommend, 'function');
});

test('a provider failure or an answer in the wrong mode gives one plain error, and the next run can start', async t => {
  const lookups = [
    async () => { throw new Error('test-only key refused'); },
    async () => empty('fixture'),
    async () => empty('live'),
  ];
  const app = await startApp(t, { mode: 'live', deals: fixtureDeals, comparison: {
    mode: 'live', lookup: () => lookups.shift()!(),
  } });
  for (const cause of ['failure', 'wrong mode']) {
    assert.deepEqual(await readJson(await app.post('/api/comparison', request), 502), { mode: 'live', error: 'unavailable' }, cause);
  }
  await readJson(await app.post('/api/comparison', request), 200);
});

test('live research runs one at a time, 20 per start, and keeps its results when the advisor fails', async t => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const decision = { model: 'Example model', summary: 'Example summary.', picks: [] };
  let runs = 0;
  const app = await startApp(t, { mode: 'live', deals: fixtureDeals, comparison: {
    mode: 'live',
    lookup: async () => { runs += 1; started.resolve(); await release.promise; return empty('live'); },
    recommend: async () => {
      if (runs === 1) throw new Error('advisor offline');
      return decision;
    },
  } });
  const first = app.post('/api/comparison', request);
  await started.promise;
  // A run in progress clears on its own; the used-up allowance below lasts until restart. The reader words them differently.
  assert.deepEqual(await readJson(await app.post('/api/comparison', request), 429), { mode: 'live', error: 'busy' });
  release.resolve();
  assert.deepEqual(await readJson(await first, 200), empty('live'));
  for (let n = 2; n <= 20; n++) {
    assert.deepEqual(await readJson(await app.post('/api/comparison', request), 200), { ...empty('live'), decision });
  }
  assert.deepEqual(await readJson(await app.post('/api/comparison', request), 429), { mode: 'live', error: 'allowance_used' });
  assert.equal(runs, 20);
});

test('research is refused when it is off, for a non-JSON or oversized body, and on any public profile', async t => {
  let calls = 0;
  const comparison = { mode: 'fixture' as const, lookup: async () => { calls += 1; return empty('fixture'); } };

  const off = await startApp(t, { mode: 'fixture', deals: fixtureDeals });
  await readJson(await off.post('/api/comparison', request), 404);
  assert.doesNotMatch(await (await off.request(`/cards/${cardId}/compare`)).text(), /Research buying options/i);

  const on = await startApp(t, { mode: 'fixture', deals: fixtureDeals, comparison });
  const send = (contentType: string, body: string) => on.request('/api/comparison', {
    method: 'POST', headers: { Origin: on.origin, 'Content-Type': contentType }, body,
  });
  await readJson(await send('text/plain', JSON.stringify(request)), 415);
  await readJson(await send('application/json', JSON.stringify({ ...request, prompt: 'x'.repeat(5000) })), 413);
  await readJson(await on.post('/api/comparison', { ...request, prompt: 'x'.repeat(601) }), 400);
  assert.equal(calls, 0);

  // Research spends the operator's own search allowance, so it may not be combined with any profile others can reach.
  const base = { mode: 'fixture' as const, deals: fixtureDeals, comparison };
  const hosted = { host: 'cards.example.com', token: 'a'.repeat(32) };
  assert.throws(() => createApp({ ...base, hosted }), /Buying-options research/);
  assert.throws(() => createApp({ ...base, mode: 'live' }), /Buying-options research/);
  assert.throws(() => createApp({ ...base, comparison: { ...comparison, recommend: async () => undefined } }), /Buying-options research/);
});

test('the advisor sees limited fields, and only supplied listings with known reasons come back, in fixed words', async () => {
  const option = (id: string, changes: Partial<ComparisonOption>): ComparisonOption => ({
    id, title: `Listing ${id}`, merchant: 'Shop', priceCents: 14900, currency: 'USD', url: `https://shop.example/${id}`,
    relation: 'alternative', condition: 'unspecified', observedAt: '2026-01-01T00:00:00.000Z', ...changes,
  });
  const live: ComparisonResult = { ...empty('live'),
    options: [option('same', { relation: 'matching_title' }), option('other', { condition: 'used' })] };
  const prompts: string[] = [];
  const advise = (reply: unknown, result = live) =>
    createComparisonAdvisor(async prompt => { prompts.push(prompt); return reply; })(cards[0], request, result);
  const picked = async (picks: unknown[]) => (await advise({ picks }))?.picks.map(pick => pick.id);

  const decision = await advise({ summary: 'Buy today!', picks: [
    { id: 'same', reason: 'matching_title', note: 'Free gift' }, { id: 'other', reason: 'condition' },
  ] });
  assert.equal(decision?.model, 'Claude Sonnet');
  assert.deepEqual(decision?.picks.map(pick => pick.id), ['same', 'other']);
  assert.ok(decision?.picks.every(pick => /\s/.test(pick.reason)), 'a reason is a sentence, not a code');
  assert.doesNotMatch(JSON.stringify(decision), /Buy today|Free gift/);
  assert.ok(!prompts[0].includes('shop.example'));
  const sent = JSON.parse(prompts[0].slice(prompts[0].indexOf('\n') + 1));
  assert.equal(sent.priorities, request.prompt);
  assert.deepEqual(Object.keys(sent.options[0]).sort(), ['condition', 'id', 'merchant', 'priceCents', 'relation', 'title']);

  // An ignored pick does not use up its listing, and a listing is picked once.
  assert.deepEqual(await picked([
    { id: 'same', reason: 'constructor' }, { id: 'same', reason: 'compare_price' }, { id: 'same', reason: 'matching_title' },
  ]), ['same']);
  assert.equal(await picked([
    { id: 'other', reason: 'matching_title' }, { id: 'same', reason: 'alternative' }, { id: 'same', reason: 'condition' },
  ]), undefined);
  assert.equal(await picked([
    { id: 'unlisted', reason: 'compare_price' }, null, { id: 'same' }, { id: 'same', reason: 'compare_price' },
  ]), undefined, 'only the first three picks count');
  for (const reply of [undefined, null, 'same', [], {}, { picks: 'same' }]) assert.equal(await advise(reply), undefined);

  prompts.length = 0;
  const valid = { picks: [{ id: 'same', reason: 'compare_price' }] };
  assert.equal(await advise(valid, { ...live, mode: 'fixture' }), undefined);
  assert.equal(await advise(valid, { ...live, options: [] }), undefined);
  assert.deepEqual(prompts, []);
});

test('only an explicit same-origin local request checks the catalog sellers, never a client URL', async t => {
  const calls: string[] = [];
  const app = await startApp(t, {
    mode: 'live', deals: fixtureDeals, cards, comparison: {
      mode: 'live', lookup: async () => empty('live'),
      snapshots: async id => { calls.push(id); return []; },
    },
  });
  assert.match(await (await app.request('/cards/sony-a7-v/compare')).text(), /Check retailer pages/);
  assert.match(await (await app.request('/cards/nord-electro-7-hp/compare')).text(), /Check retailer pages/);
  await readJson(await app.post('/api/retailers/check', { cardId, url: 'https://example.com' }), 400);
  await readJson(await app.post('/api/retailers/check', { cardId: 'missing' }), 404);
  await readJson(await app.request('/api/retailers/check', { method: 'POST',
    headers: { Origin: 'https://example.net', 'Content-Type': 'application/json' }, body: JSON.stringify({ cardId }) }), 403);
  assert.deepEqual(calls, []);
  const result = await readJson(await app.post('/api/retailers/check', { cardId }), 200);
  assert.deepEqual(result, { mode: 'live', retailers: [] });
  assert.deepEqual(calls, [cardId]);
  const fixture = await startApp(t, { mode: 'fixture', deals: fixtureDeals });
  await readJson(await fixture.post('/api/retailers/check', { cardId }), 404);
});

test('retailer checks have their own single-flight limit and a finite per-start allowance', async t => {
  const gate = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  let calls = 0;
  const app = await startApp(t, {
    mode: 'live', deals: fixtureDeals, cards, comparison: {
      mode: 'live', lookup: async () => empty('live'),
      snapshots: async () => { calls++; first.resolve(); await gate.promise; return []; },
    },
  });
  const check = () => app.post('/api/retailers/check', { cardId });
  const pending = check();
  await first.promise;
  try {
    assert.equal((await readJson(await check(), 429)).error, 'busy');
  } finally {
    gate.resolve();
  }
  await readJson(await pending, 200);
  for (let n = 1; n < 20; n++) await readJson(await check(), 200);
  assert.equal((await readJson(await check(), 429)).error, 'allowance_used');
  assert.equal(calls, 20);
  await readJson(await app.post('/api/comparison', request), 200);
});
