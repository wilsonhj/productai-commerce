import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Deals, Lookup, ProviderLookup } from '../src/contract.ts';
import { cards } from '../src/cards.ts';
import { cachedDeals } from '../src/deals/cache.ts';
import { Metrics } from '../src/metrics.ts';
import { expectedCheckout } from './fixtures/checkout.ts';
import { readJson, scarlett, secondCard, startApp } from './fixtures/http.ts';

const eventsPath = '/api/events';
const lookupPath = '/api/offers/check';
const now = Date.parse('2026-12-05T09:00:00Z');
const catalog = [...cards, secondCard];
const liveCheckout: ProviderLookup = { ...expectedCheckout, merchant: 'guitarcenter.com' };
const quietDeals: Deals = {
  async lookup() { return { ...expectedCheckout, mode: 'fixture' }; },
  async report() {},
};

async function metricsOf(app: Awaited<ReturnType<typeof startApp>>) {
  return readJson(await app.request('/api/metrics'), 200);
}

test('B4 metrics start empty with the start time and are never cached', async (t) => {
  const app = await startApp(t, { mode: 'fixture', deals: quietDeals, now: () => now });
  assert.deepEqual(await metricsOf(app), { since: '2026-12-05T09:00:00.000Z', cards: {} });
  const put = await app.request('/api/metrics', { method: 'PUT' });
  assert.equal(put.status, 405);
  assert.equal(put.headers.get('allow'), 'GET, HEAD');
  await put.text();
});

test('B4 a click event is counted per card and answered with an empty 204', async (t) => {
  const app = await startApp(t, { mode: 'fixture', deals: quietDeals, cards: catalog, now: () => now });
  for (const [cardId, event] of [
    [scarlett, 'retailer_click'], [scarlett, 'retailer_click'], [scarlett, 'offer_click'],
    [secondCard.id, 'deal_click'], [secondCard.id, 'checkout_click'],
  ]) {
    const response = await app.post(eventsPath, { cardId, event });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('set-cookie'), null, 'counting a click must not start a session');
    assert.equal(await response.text(), '');
  }
  assert.deepEqual((await metricsOf(app)).cards, {
    [scarlett]: { retailer_click: 2, offer_click: 1 },
    [secondCard.id]: { deal_click: 1, checkout_click: 1 },
  });
});

test('B4 the events route rejects anything but a known click on a known card', async (t) => {
  const app = await startApp(t, { mode: 'fixture', deals: quietDeals, now: () => now });
  const invalid = { mode: 'fixture', error: 'invalid_request' };
  const event = 'retailer_click';
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: scarlett, event: 'page_view' }), 400), invalid);
  // Server-side events cannot be claimed by a browser.
  for (const reserved of ['check', 'cache_reuse', 'feedback']) {
    assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: scarlett, event: reserved }), 400), invalid);
  }
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: 'missing', event }), 404), invalid);
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: '__proto__', event }), 404), invalid);
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: scarlett, event, visitor: 'abc' }), 400), invalid);
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: scarlett }), 400), invalid);
  assert.deepEqual(await readJson(await app.post(eventsPath, { cardId: 7, event }), 400), invalid);

  const body = JSON.stringify({ cardId: scarlett, event });
  const text = await app.request(eventsPath, { method: 'POST', headers: { Origin: app.origin, 'Content-Type': 'text/plain' }, body });
  assert.deepEqual(await readJson(text, 415), invalid);
  const noOrigin = await app.request(eventsPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.deepEqual(await readJson(noOrigin, 403), invalid);
  const otherOrigin = await app.request(eventsPath, { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body });
  assert.deepEqual(await readJson(otherOrigin, 403), invalid);
  const tooLarge = await app.request(eventsPath, { method: 'POST', headers: { Origin: app.origin, 'Content-Type': 'application/json' }, body: body.padEnd(4097, ' ') });
  assert.deepEqual(await readJson(tooLarge, 413), invalid);
  const get = await app.request(eventsPath);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  await get.text();

  assert.deepEqual((await metricsOf(app)).cards, {});
});

test('B4 every accepted check is counted, including one the provider fails', async (t) => {
  let fail = false;
  const deals: Deals = {
    async lookup() {
      if (fail) throw new Error('provider down');
      return liveCheckout;
    },
    async report() {},
  };
  const app = await startApp(t, { mode: 'live', deals, cards: catalog, now: () => now });
  const { cookie } = await app.visit();
  await readJson(await app.post(lookupPath, { cardId: scarlett }, cookie), 200);
  fail = true;
  await readJson(await app.post(lookupPath, { cardId: scarlett }, cookie), 502);
  await readJson(await app.post(lookupPath, { cardId: 'missing' }, cookie), 404);
  await readJson(await app.post(lookupPath, { cardId: scarlett, extra: 1 }, cookie), 400);
  assert.deepEqual((await metricsOf(app)).cards, { [scarlett]: { check: 2 } });
});

test('B4 feedback is counted once per recorded outcome, not per attempt or replay', async (t) => {
  let accept = true;
  const deals: Deals = {
    async lookup() { return liveCheckout; },
    async report() { if (!accept) throw new Error('no acknowledgment'); },
  };
  const app = await startApp(t, { mode: 'live', deals, now: () => now });
  const { cookie } = await app.visit();
  async function token() {
    const lookup: Lookup = await readJson(await app.post(lookupPath, { cardId: scarlett }, cookie), 200);
    return lookup.offers[0].feedbackToken;
  }
  const recorded = { feedbackToken: await token(), outcome: 'worked' };
  await readJson(await app.post('/api/outcomes', recorded, cookie), 200);
  await readJson(await app.post('/api/outcomes', recorded, cookie), 200);
  await readJson(await app.post('/api/outcomes', { ...recorded, outcome: 'failed' }, cookie), 409);
  accept = false;
  await readJson(await app.post('/api/outcomes', { feedbackToken: await token(), outcome: 'failed' }, cookie), 502);
  await readJson(await app.post('/api/outcomes', { feedbackToken: 'unissued', outcome: 'worked' }, cookie), 404);
  assert.deepEqual((await metricsOf(app)).cards, { [scarlett]: { check: 2, feedback: 1 } });
});

test('B4 a reuse from the answer cache counts against the card that asked, even when two cards share a store', async (t) => {
  const metrics = new Metrics(() => now);
  // Both shipped cards sell at one store through one retailer host, so they share one cached answer.
  const [twoInputs, solo] = cards;
  assert.equal(twoInputs.merchant, solo.merchant);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const providerCalls: string[] = [];
  const provider: Deals = {
    async lookup(card) {
      providerCalls.push(card.id);
      started.resolve();
      await release.promise;
      return liveCheckout;
    },
    async report() {},
  };
  const cached = cachedDeals(provider, {
    seconds: 900, now: () => now, onReuse: (cardId) => metrics.count(cardId, 'cache_reuse'),
  });
  // Lets the test hold the provider call until every overlapping check has reached the cache.
  let entered = 0;
  const allEntered = Promise.withResolvers<void>();
  const deals: Deals = {
    lookup(card) {
      if (++entered === 4) allEntered.resolve();
      return cached.lookup(card);
    },
    report: cached.report,
  };
  const app = await startApp(t, { mode: 'live', deals, cards, metrics, now: () => now });
  const { cookie } = await app.visit();
  const first = app.post(lookupPath, { cardId: twoInputs.id }, cookie);
  await started.promise;
  const joining = [solo.id, twoInputs.id, solo.id].map((cardId) => app.post(lookupPath, { cardId }, cookie));
  await allEntered.promise;
  release.resolve();
  for (const response of await Promise.all([first, ...joining])) await readJson(response, 200);
  // A stored answer, asked for by the card that did not start the call.
  await readJson(await app.post(lookupPath, { cardId: solo.id }, cookie), 200);

  assert.deepEqual(providerCalls, [twoInputs.id]);
  assert.deepEqual((await metricsOf(app)).cards, {
    [twoInputs.id]: { check: 2, cache_reuse: 1 },
    [solo.id]: { check: 3, cache_reuse: 3 },
  });
  assert.deepEqual(metrics.snapshot(), await metricsOf(app));
});

test('B4 nothing that identifies a shopper reaches the metrics or the log', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'info', (line: string) => { lines.push(line); });
  const deals: Deals = { async lookup() { return liveCheckout; }, async report() {} };
  const app = await startApp(t, { mode: 'live', deals, now: () => now });
  const { cookie } = await app.visit();
  const headers = {
    Origin: app.origin, Cookie: cookie, 'Content-Type': 'application/json',
    'User-Agent': 'IdentifyingBrowser/9.9', 'X-Forwarded-For': '203.0.113.77',
  };
  const lookup: Lookup = await readJson(await app.request(lookupPath, { method: 'POST', headers, body: JSON.stringify({ cardId: scarlett }) }), 200);
  const feedbackToken = lookup.offers[0].feedbackToken;
  assert(feedbackToken);
  await readJson(await app.request('/api/outcomes', { method: 'POST', headers, body: JSON.stringify({ feedbackToken, outcome: 'worked' }) }), 200);
  const click = await app.request(eventsPath, { method: 'POST', headers, body: JSON.stringify({ cardId: scarlett, event: 'offer_click' }) });
  assert.equal(click.status, 204);
  const metrics = await readJson(await app.request('/api/metrics', { headers }), 200);

  assert.deepEqual(metrics, {
    since: '2026-12-05T09:00:00.000Z',
    cards: { [scarlett]: { check: 1, feedback: 1, offer_click: 1 } },
  });
  const session = cookie.split('=')[1];
  const recorded = JSON.stringify(metrics) + lines.join('\n');
  for (const secret of [session, feedbackToken, 'IdentifyingBrowser', '203.0.113.77', '127.0.0.1']) {
    assert(!recorded.includes(secret), `${secret} must not be stored or logged`);
  }
  assert.deepEqual(lines.map((line) => {
    const { durationMs, ...entry } = JSON.parse(line);
    assert.equal(typeof durationMs, 'number');
    return entry;
  }), [
    { operation: 'lookup', state: 'offers', status: 200 },
    { operation: 'feedback', state: 'recorded', status: 200 },
    { operation: 'event', state: 'counted', status: 204 },
    { operation: 'metrics', state: 'ok', status: 200 },
  ]);
});
