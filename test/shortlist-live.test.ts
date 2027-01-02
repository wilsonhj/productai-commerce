import assert from 'node:assert/strict';
import test from 'node:test';
import { startApp } from './fixtures/http.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { cards } from '../src/cards.ts';
import { liveCatalog } from '../src/shortlist/catalog.ts';

test('live shortlist identities use real catalog cards, with separate open-box research and no example IDs', () => {
  const decisions = liveCatalog.map(entry => entry.create());
  const candidates = decisions.flatMap(d => d.candidates);
  const ids = cards.map(c => c.id).sort();
  assert.deepEqual(candidates.filter(c => c.condition === 'new').map(c => c.id).sort(), ids);
  assert.deepEqual(candidates.filter(c => c.condition === 'open-box').map(c => c.hardwareGroupId).sort(), ids);
  assert.doesNotMatch(JSON.stringify(decisions), /example-|EX-M5|EX-FX5/);
  for (const decision of decisions) {
    for (const candidate of decision.candidates) {
      assert.ok(cards.some(c => c.id === candidate.hardwareGroupId));
      const statement = candidate.observations.find(o => o.requirementId === 'claim');
      assert.equal(statement?.status, 'unverified');
      assert.match(statement!.evidence!.url!, /^https:/);
    }
  }
});


const scope = {
  cardId: 'sony-a7-v', version: 4, market: 'US', intent: 'shipping', condition: 'new', providers: ['search'],
};
const research = { mode: 'live' as const, provider: 'perplexity' as const, lookup: async () => { throw new Error('wrong adapter'); } };

test('live picks need a same-origin preview and can only use it once in the same reader session', async t => {
  const calls: string[] = [];
  const { request, post } = await startApp(t, {
    cards, mode: 'live', comparison: research, deals: fixtureDeals,
    shortlistResearch: { apiKey: 'example-only', fetch: async url => { calls.push(String(url)); return Response.json({ results: [] }); } },
  });
  const page = await request('/shortlist');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  assert.match(html, /Camera bodies/);
  assert.doesNotMatch(html, /Example data|EX-M5|example-only|FX5|MacBook/);
  const cookie = page.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('/shortlist/examples.js')).status, 404);
  assert.equal((await post('/api/shortlist/preview', scope)).status, 403);
  const preview = await post('/api/shortlist/preview', scope, cookie);
  assert.equal(preview.status, 200);
  const { approval, requests } = await preview.json();
  assert.equal(requests.length, 1);
  assert.deepEqual(calls, []);
  const input = { ...scope, approval };
  const other = (await request('/shortlist')).headers.get('set-cookie')!.split(';')[0];
  assert.equal((await post('/api/shortlist/check', input, other)).status, 409);
  assert.equal((await request('/api/shortlist/check', { method: 'POST', headers: { cookie } })).status, 403);
  assert.deepEqual(calls, []);
  const result = await post('/api/shortlist/check', input, cookie);
  assert.equal(result.status, 200);
  assert.doesNotMatch(await result.text(), /approval|example-only/);
  assert.equal((await post('/api/shortlist/check', input, cookie)).status, 409);
  assert.deepEqual(calls, [requests[0].url]);
  const next = await (await post('/api/shortlist/preview', scope, cookie)).json();
  assert.equal((await post('/api/shortlist/cancel', { approval: next.approval }, cookie)).status, 204);
  assert.equal((await post('/api/shortlist/check', { ...scope, approval: next.approval }, cookie)).status, 409);
  assert.equal((await post('/api/shortlist/quotes', { exampleId: 'cameras', quotes: [], currency: 'USD' }, cookie)).status, 400);
  assert.equal(calls.length, 1);
});

test('offline examples and a live server without explicit local research have no preview or dispatch path', async t => {
  for (const mode of ['fixture', 'live'] as const) {
    const { request, post } = await startApp(t, { mode, deals: fixtureDeals, cards });
    assert.equal((await request('/reader/shortlist-live.js')).status, 404);
    for (const path of ['preview', 'check', 'cancel']) assert.equal((await post('/api/shortlist/' + path, scope)).status, 404);
  }
});

test('check previews disclose the exact destination and fields and avoid leaking the one-use approval', async () => {
  const { renderPreview, renderEvidence } = await import('../src/reader/shortlist-live.js');
  const page = renderPreview({
    approval: 'never-print-this', expiresAt: '2026-12-19T12:00:00Z', manual: [],
    requests: [{ provider: 'search', scope: 'policy', method: 'POST', url: 'https://example.com/search', fields: { query: 'pickup near 01234' } }],
  });
  assert.match(page, /example\.com\/search/);
  assert.match(page, /pickup near 01234/);
  assert.doesNotMatch(page, /never-print-this/);
  const block = renderEvidence({
    provider: 'claim', scope: 'claim', status: 'graded', retrievedAt: '2026-12-18T01:00:00Z',
    claim: { claims: [{ state: 'conditional', text: '<b>Claim</b>', qualifier: 'Body only', condition: 'USB power', reuseUntil: '2020-01-01T00:00:00Z' }] },
  });
  assert.match(block, /Body only/);
  assert.match(block, /USB power/);
  assert.match(block, /expired/i);
  assert.doesNotMatch(block, /<b>Claim/);
});

test('partial outages keep the new sellout and label only the failed source stale across revisits', async () => {
  const { updateEvidence, renderHistory } = await import('../src/reader/shortlist-live.js');
  const retrievedAt = new Date().toISOString();
  const row = (url: string, stock: string) => ({
    url, provider: 'retailers', scope: 'online', status: 'ok', retrievedAt, sku: 'sku',
    listing: { url, checkedAt: retrievedAt, observedAt: retrievedAt, stock },
  });
  const a = 'https://example.com/product';
  const b = 'https://example.org/product';
  const first = updateEvidence([], [row(a, 'in_stock'), row(b, 'in_stock')]);
  const next = updateEvidence(first, [row(a, 'out_of_stock'), { ...row(b, 'unknown'), listing: undefined, status: 'unavailable' }]);
  const html = renderHistory(next);
  assert.match(html, /Listed sold out online/);
  assert.match(html, /stale/i);
  assert.doesNotMatch(html, /Listed in stock online/);
  assert.doesNotMatch(renderHistory(next, Date.now() + 86_400_001), /Listed sold out online/);
});

test('an expired claim stays visible for context without an active grade', async () => {
  const { renderEvidence } = await import('../src/reader/shortlist-live.js');
  const claim = { claims: [{ text: 'Specific statement', state: 'verified', reuseUntil: '2026-12-19T14:10:00Z' }] };
  const result = { claim, provider: 'claim', scope: 'claim', status: 'graded', retrievedAt: '2026-12-19T13:00:00Z' };
  const after = renderEvidence(result, Date.parse('2026-12-19T15:00:00Z'));
  assert.match(after, /Expired/);
  assert.doesNotMatch(after, />verified</);
});

test('online sellout wins a timestamp tie in either order, including after a failed refresh', async () => {
  const { updateEvidence, renderHistory } = await import('../src/reader/shortlist-live.js');
  const retrievedAt = '2026-12-19T14:00:00Z';
  const now = Date.parse(retrievedAt);
  const base = { url: 'https://example.com/product', provider: 'retailers', scope: 'online', retrievedAt, sku: 'sku' };
  const sold = { ...base, status: 'ok', listing: { stock: 'out_of_stock', observedAt: retrievedAt } };
  const ready = { ...base, status: 'ok', listing: { stock: 'in_stock', observedAt: '2026-12-19T09:00:00-05:00' } };
  const outage = { ...base, status: 'timeout' };
  for (const rows of [[sold, ready], [ready, sold], [sold, outage, ready]]) {
    const tied = updateEvidence([], rows);
    assert.match(renderHistory(tied, now), /sold out/);
    assert.doesNotMatch(renderHistory(tied, now), /Listed in stock online/);
    assert.match(renderHistory(updateEvidence(tied, [outage]), now), /Stale · formerly sold out/);
    const newer = { ...ready, listing: { ...ready.listing, observedAt: new Date(now + 1).toISOString() } };
    assert.match(renderHistory(updateEvidence(tied, [newer]), now + 1), /Listed in stock online/);
  }
});

test('a guide links to the seller check for its own model only where live checks run', async t => {
  const live = await startApp(t, {
    cards, mode: 'live', comparison: research, deals: fixtureDeals,
    shortlistResearch: { apiKey: 'example-only', fetch: async () => { throw new Error('opening a page sent a request'); } },
  });
  const offered = new Set(liveCatalog.flatMap(group => group.create().candidates.map(c => c.hardwareGroupId)));
  for (const card of cards) {
    const guide = await (await live.request('/cards/' + card.id)).text();
    assert.ok(guide.includes(`href="/shortlist?model=${card.id}#shortlist-research"`), card.id);
    assert.match(guide, /approve each request/);
    assert.ok(offered.has(card.id), card.id + ' has no seller check');
    assert.equal((await live.request('/shortlist?model=' + card.id)).status, 200);
  }
  for (const options of [{ mode: 'fixture' as const }, { mode: 'live' as const }, { mode: 'live' as const, comparison: research }]) {
    const { request } = await startApp(t, { cards, deals: fixtureDeals, ...options });
    const guide = await (await request('/cards/sony-a7-v')).text();
    assert.doesNotMatch(guide, /\/shortlist/);
    assert.match(guide, /Compare buying options/);
  }
});

test('a guide link selects only reviewed models and the choices the seller check offers', async () => {
  const { readHandoff } = await import('../src/reader/shortlist-live.js');
  const groups = liveCatalog.map(({ id, create }) => ({ id, decision: create() }));
  const read = (query: string) => readHandoff(query, groups);
  assert.equal(read(''), null);
  assert.equal(read('?market=GB'), null);
  assert.deepEqual(read('?model=canon-r6-iii'),
    { groupId: 'camera-bodies', cardId: 'canon-r6-iii', condition: 'new', market: 'US', intent: 'shipping', adjusted: false });
  assert.deepEqual(read('?model=nord-electro-7-hp&condition=open-box&market=GB&fulfillment=pickup'),
    { groupId: 'keyboards', cardId: 'nord-electro-7-hp', condition: 'open-box', market: 'GB', intent: 'pickup', adjusted: false });
  // A choice this page cannot check is never passed off as the one the link asked for.
  for (const query of ['condition=used', 'market=JP', 'fulfillment=locker', 'market=', 'condition=new&condition=open-box']) {
    const result = read('?model=sony-a7-v&' + query)!;
    assert.deepEqual([result.condition, result.market, result.intent, result.adjusted], ['new', 'US', 'shipping', true], query);
  }
  for (const model of ['', 'sony-a7-v-open-box', 'SONY-A7-V', 'constructor', '__proto__', '<b>x</b>', 'sony-a7-v&model=canon-r6-iii']) {
    assert.deepEqual(read('?model=' + model), { unknown: true }, model);
  }
  // Nothing else in the address is read.
  assert.deepEqual(Object.keys(read('?model=sony-a7-v&zip=92705&q=private')!).sort(),
    ['adjusted', 'cardId', 'condition', 'groupId', 'intent', 'market']);
});
