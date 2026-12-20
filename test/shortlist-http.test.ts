import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { startApp } from './fixtures/http.ts';

const route = '/api/shortlist/quotes';
const time = '2026-12-18T12:00:00Z';
const now = () => Date.parse(time);
const quote = {
  id: 'q1', candidateId: 'm5-24', partNumber: 'EX-M5P-24-1TB', condition: 'new',
  storeId: 'store-a', method: 'delivery', currency: 'USD',
  item: 120000, tax: 5000, shipping: 0, duty: 0, fee: 0, accessories: [], discount: 0,
  appraisal: 10000, bonus: 0, redeem: 'same_transaction', stackingConfirmed: true,
  stock: 'ready', observedAt: time, stockAt: time, expiresAt: null, confirmedAt: time,
};
const body = { exampleId: 'macbooks', currency: 'USD', quotes: [quote] };

test('a shortlist quote uses the local case engine without a cookie, a provider or persisted results', async t => {
  const { post } = await startApp(t, {
    mode: 'fixture', now,
    deals: { async lookup() { throw new Error('unexpected lookup'); }, async report() { throw new Error('unexpected report'); } },
  });
  const response = await post(route, body);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  const { cases } = await response.json();
  assert.equal(cases[0].caseId, 'example-m5-24-new');
  assert.equal(cases[0].quotes[0].totalCents, 125000);
  assert.equal(cases[0].quotes[0].outOfPocketCents, 115000);
  const emptied = await post(route, { ...body, quotes: [{ ...quote, confirmedAt: null }] });
  assert.equal((await emptied.json()).cases[0].first, null);
});

test('only local, same-origin JSON can request a shortlist quote, with a separate 32 KiB limit', async t => {
  const { post, request, origin } = await startApp(t, { mode: 'fixture', deals: fixtureDeals, now });
  assert.equal((await request(route)).status, 405);
  assert.equal((await request(route, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await request(route, { method: 'POST', headers: { origin }, body: '{}' })).status, 415);
  for (const [padding, expected] of [[5000, 200], [32769, 413]] as const) {
    const response = await request(route, {
      method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: ' '.repeat(padding) + JSON.stringify(body),
    });
    assert.equal(response.status, expected);
  }
  const invalid = await post(route, { ...body, notes: 'discard' });
  assert.equal(invalid.status, 400);
  assert.doesNotMatch(await invalid.text(), /discard/);
  const other = await startApp(t, { mode: 'live', deals: fixtureDeals, now });
  assert.equal((await other.post(route, body)).status, 404);
});
