import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DealsError } from '../src/contract.ts';
import type { Deals, Lookup, Outcome, ProviderLookup } from '../src/contract.ts';
import { exampleLookup, expectedCheckout, offerRef, revealUrl, storeUrl } from './fixtures/checkout.ts';
import { cards } from '../src/cards.ts';
import { readJson, secondCard, startApp } from './fixtures/http.ts';

const lookupPath = '/api/offers/check';
const outcomesPath = '/api/outcomes';
const lookupBody = { cardId: 'scarlett-2i2' };
const retailerLink = /<a\b[^>]*\bhref="https:\/\/www\.guitarcenter\.com\/Focusrite\/Scarlett-2i2-USB-C-Audio-Interface-Gen-4-1500000401653\.gc"[^>]*>\s*Visit retailer\s*<\/a>/;
const now = Date.parse('2026-12-02T18:00:00Z');
const liveCheckout: ProviderLookup = { ...expectedCheckout, merchant: 'guitarcenter.com' };

function recordingDeals(
  onReport: Deals['report'] = async () => {},
  result: ProviderLookup = liveCheckout,
) {
  const lookups: string[] = [];
  const writes: [string, string, Outcome][] = [];
  const deals: Deals = {
    async lookup(card) {
      lookups.push(card.merchant);
      return result;
    },
    async report(merchant, reference, outcome) {
      writes.push([merchant, reference, outcome]);
      await onReport(merchant, reference, outcome);
    },
  };
  return { deals, lookups, writes };
}

async function getLiveToken(app: Awaited<ReturnType<typeof startApp>>, cookie: string) {
  const lookup: Lookup = await readJson(await app.post(lookupPath, lookupBody, cookie), 200);
  const token = lookup.offers[0]?.feedbackToken;
  assert.equal(typeof token, 'string');
  assert(token && token !== offerRef, 'server must use an opaque reference for feedback');
  return token;
}

test('A3/A7 fixture mode retains ordered actions and dates while suppressing all feedback', async (t) => {
  const calls = recordingDeals(async () => {}, {
    ...expectedCheckout,
    mode: 'fixture',
    offers: [expectedCheckout.offers[0],
      { ...expectedCheckout.offers[1], testedAt: null, destination: storeUrl, linkKind: 'store_page' }],
  });
  const app = await startApp(t, { mode: 'fixture', deals: calls.deals, now: () => now });
  const { cookie, html } = await app.visit();
  assert.match(html, retailerLink);
  assert.match(html, /Example data/);
  assert.deepEqual(calls.lookups, []);

  const response = await readJson(await app.post(lookupPath, lookupBody, cookie), 200);
  assert.deepEqual(response, {
    ...exampleLookup,
    offers: [{ ...exampleLookup.offers[0], linkKind: 'reveal_code' },
      { ...exampleLookup.offers[1], linkKind: 'store_page' }],
    store: null,
  });
  assert.deepEqual(calls.lookups, ['guitarcenter.com']);

  const unissued = await app.post(outcomesPath, { feedbackToken: 'unissued', outcome: 'worked' }, cookie);
  await readJson(unissued, 404);
  assert.deepEqual(calls.writes, []);
});

test('A3 live offers retain order, original URLs and per-offer evidence', async (t) => {
  const calls = recordingDeals();
  const app = await startApp(t, { mode: 'live', deals: calls.deals, now: () => now });
  const { cookie, html } = await app.visit();
  assert.match(html, retailerLink);
  const response: Lookup = await readJson(await app.post(lookupPath, lookupBody, cookie), 200);
  const token = response.offers[0]?.feedbackToken;
  assert(token && token !== offerRef);
  assert.deepEqual(response, {
    mode: 'live',
    merchant: 'guitarcenter.com',
    state: 'offers',
    capsule: 'Illustrative store-level evidence.',
    channels: [],
    caveats: [],
    evidenceAt: '2026-11-30T18:00:00Z',
    freshness: 'measured',
    checkoutLink: revealUrl,
    offers: [
      { title: 'Example offer A', testStatus: 'green', testedAt: '2026-11-29T12:00:00Z', destination: revealUrl, linkKind: 'reveal_code', feedbackToken: token, percentOff: null, minimumSpendCents: null, endsOn: null },
      { title: 'Example offer B', testStatus: 'yellow', testedAt: '2026-11-28T09:00:00Z', destination: 'https://example.com/reveal?offer=b', linkKind: 'reveal_code', feedbackToken: null, percentOff: null, minimumSpendCents: null, endsOn: null },
    ],
    deals: [],
    store: null,
    checkedAt: '2026-12-02T18:00:00.000Z',
  });
  assert.deepEqual(calls.lookups, ['guitarcenter.com']);
  assert.deepEqual(calls.writes, []);
});

test('A4 evidence state, scope and freshness remain explicit across the HTTP boundary', async (t) => {
  const channels = ['desktop checkout'];
  const cases: Pick<ProviderLookup, 'state' | 'evidenceAt' | 'freshness' | 'channels' | 'capsule'>[] = [
    { state: 'empty', evidenceAt: '2026-11-30T18:00:00Z', freshness: 'measured', channels: [], capsule: 'No offers were returned.' },
    { state: 'scoped_negative', evidenceAt: '2026-11-30T18:00:00Z', freshness: 'stale', channels, capsule: 'No passing results in desktop checkout.' },
    { state: 'withheld', evidenceAt: null, freshness: 'unmeasured', channels: [], capsule: 'Evidence was withheld.' },
    { state: 'untested', evidenceAt: null, freshness: 'unmeasured', channels: [], capsule: 'No checkout test is available.' },
    { state: 'unresolved', evidenceAt: null, freshness: 'unmeasured', channels: [], capsule: null },
  ];

  for (const evidence of cases) {
    await t.test(evidence.state, async (t) => {
      const result: ProviderLookup = { ...liveCheckout, ...evidence, offers: [], checkoutLink: null };
      const calls = recordingDeals(async () => {}, result);
      const app = await startApp(t, { mode: 'live', deals: calls.deals, now: () => now });
      const { cookie, html } = await app.visit();
      assert.match(html, retailerLink);
      assert.deepEqual(await readJson(await app.post(lookupPath, lookupBody, cookie), 200), {
        ...evidence, mode: 'live', merchant: 'guitarcenter.com', caveats: [], offers: [], checkoutLink: null,
        deals: [], store: null, checkedAt: '2026-12-02T18:00:00.000Z',
      });
      assert.deepEqual(calls.lookups, ['guitarcenter.com']);
    });
  }
});

test('A5 access, rate, availability and timeout errors stay in live mode without retries', async (t) => {
  const cases = [
    { status: 403, code: 'access' },
    { status: 429, code: 'rate_limited', retryAfterSeconds: 17 },
    { status: 502, code: 'unavailable' },
    { status: 504, code: 'unavailable' },
  ] as const;

  for (const { status, code, ...retry } of cases) {
    await t.test(String(status), async (t) => {
      const lookups: string[] = [];
      const deals: Deals = {
        async lookup(card) {
          lookups.push(card.merchant);
          throw new DealsError(status, code, 'retryAfterSeconds' in retry ? retry.retryAfterSeconds : undefined);
        },
        async report() { assert.fail('checking an offer cannot report feedback'); },
      };
      const app = await startApp(t, { mode: 'live', deals });
      const { cookie } = await app.visit();
      assert.deepEqual(await readJson(await app.post(lookupPath, lookupBody, cookie), status), {
        mode: 'live', error: code, ...retry,
      });
      assert.match((await app.visit()).html, retailerLink);
      assert.deepEqual(lookups, ['guitarcenter.com']);
    });
  }
});

test('A7 an offer token is scoped to its reader and expires after 30 minutes', async (t) => {
  let time = now;
  const calls = recordingDeals();
  const app = await startApp(t, { mode: 'live', deals: calls.deals, now: () => time });
  const reader = await app.visit();
  const anotherReader = await app.visit();
  const feedbackToken = await getLiveToken(app, reader.cookie);
  const body = { feedbackToken, outcome: 'worked' };

  await readJson(await app.post(outcomesPath, body, anotherReader.cookie), 404);
  await readJson(await app.post(outcomesPath, body), 404);
  time += 30 * 60_000;
  await readJson(await app.post(outcomesPath, body, reader.cookie), 404);
  assert.deepEqual(calls.writes, []);
});

test('A7 feedback from a several-card catalog reports to the store of the card that was checked', async (t) => {
  const calls = recordingDeals(async () => {}, { ...liveCheckout, merchant: 'example.net' });
  const app = await startApp(t, { mode: 'live', deals: calls.deals, cards: [...cards, secondCard], now: () => now });
  const { cookie } = await app.visit();
  const lookup: Lookup = await readJson(await app.post(lookupPath, { cardId: secondCard.id }, cookie), 200);
  const feedbackToken = lookup.offers[0]?.feedbackToken;
  assert(feedbackToken);
  await readJson(await app.post(outcomesPath, { feedbackToken, outcome: 'worked' }, cookie), 200);
  assert.deepEqual(calls.lookups, ['example.net']);
  assert.deepEqual(calls.writes, [['example.net', offerRef, 'worked']]);
});

test('A8 an acknowledged report is the only write across concurrent attempts and receipt replay', { timeout: 5000 }, async (t) => {
  let time = now;
  const started = Promise.withResolvers<void>();
  const acknowledge = Promise.withResolvers<void>();
  const calls = recordingDeals(async () => {
    started.resolve();
    await acknowledge.promise;
  });
  const app = await startApp(t, { mode: 'live', deals: calls.deals, now: () => time });
  const { cookie } = await app.visit();
  const feedbackToken = await getLiveToken(app, cookie);
  const body = { feedbackToken, outcome: 'worked' };
  let returned = false;
  const first = app.post(outcomesPath, body, cookie).then((response) => {
    returned = true;
    return response;
  });

  try {
    await Promise.race([
      started.promise,
      first.then(() => assert.fail('feedback route returned before attempting the write')),
    ]);
    await readJson(await app.post(outcomesPath, body, cookie), 409);
    await readJson(await app.post(outcomesPath, { ...body, outcome: 'failed' }, cookie), 409);
    assert.equal(returned, false, 'receipt must wait for acknowledgment');
    assert.deepEqual(calls.writes, [['guitarcenter.com', offerRef, 'worked']]);
  } finally {
    acknowledge.resolve();
  }

  assert.deepEqual(await readJson(await first, 200), { status: 'recorded' });
  assert.deepEqual(await readJson(await app.post(outcomesPath, body, cookie), 200), { status: 'recorded' });
  await readJson(await app.post(outcomesPath, { ...body, outcome: 'failed' }, cookie), 409);
  time += 30 * 60_000;
  await readJson(await app.post(outcomesPath, body, cookie), 404);
  assert.deepEqual(calls.writes, [['guitarcenter.com', offerRef, 'worked']]);
});

test('A8 a timeout or ambiguous acknowledgment suppresses further writes for that token', async (t) => {
  for (const status of [502, 504]) {
    await t.test(String(status), async (t) => {
      const calls = recordingDeals(async () => { throw new DealsError(status, 'unavailable'); });
      const app = await startApp(t, { mode: 'live', deals: calls.deals, now: () => now });
      const { cookie } = await app.visit();
      const feedbackToken = await getLiveToken(app, cookie);
      const body = { feedbackToken, outcome: 'not_applicable' };

      assert.deepEqual(await readJson(await app.post(outcomesPath, body, cookie), 502), { status: 'unknown' });
      assert.deepEqual(await readJson(await app.post(outcomesPath, body, cookie), 502), { status: 'unknown' });
      await readJson(await app.post(outcomesPath, { feedbackToken, outcome: 'worked' }, cookie), 409);
      assert.deepEqual(calls.writes, [['guitarcenter.com', offerRef, 'not_applicable']]);
    });
  }
});

test('A8 a definitive access refusal returns 403 without a receipt', async (t) => {
  const calls = recordingDeals(async () => { throw new DealsError(403, 'access'); });
  const app = await startApp(t, { mode: 'live', deals: calls.deals });
  const { cookie } = await app.visit();
  const feedbackToken = await getLiveToken(app, cookie);
  const response = await readJson(await app.post(outcomesPath, { feedbackToken, outcome: 'failed' }, cookie), 403);
  assert.notEqual(response.status, 'recorded');
  assert.deepEqual(calls.writes, [['guitarcenter.com', offerRef, 'failed']]);
});
