import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { startApp } from './fixtures/http.ts';
import { liveCatalog } from '../src/shortlist/catalog.ts';
import { createShortlistChecks } from '../src/shortlist/checks.ts';
import { assessQuotes } from '../src/shortlist/quotes.ts';
import { createStockHistory } from '../src/shortlist/stock.ts';

const now = Date.parse('2026-12-19T12:00:00Z');
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const quote = {
  id: 'q1', candidateId: 'sony-a7-v', storeId: 'procam-com', method: 'delivery',
  partNumber: 'ILCE7M5/B', condition: 'new', currency: 'USD',
  item: 100000, tax: 10000, shipping: 0, duty: 0, fee: 0, accessories: [], discount: 0,
  appraisal: 0, bonus: 0, redeem: 'later', stackingConfirmed: false,
  observedAt: at(-120), expiresAt: null, stock: 'ready', stockAt: at(-60), confirmedAt: at(-50),
};

const scope = { cardId: quote.candidateId, version: 1, market: 'US', condition: 'new', intent: 'shipping', providers: ['retailers'] };
type Stock = 'InStock' | 'OutOfStock' | 'unavailable';

function retailer(availability: Stock, host = 'procam.com'): typeof fetch {
  return async url => {
    if (new URL(String(url)).hostname !== host || availability === 'unavailable') return new Response('', { status: 503 });
    const product = {
      '@type': 'Product', sku: host === 'procam.com' ? 'ILCE7M5/B' : '32317',
      offers: { '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: 'https://schema.org/' + availability },
    };
    return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
      { headers: { 'Content-Type': 'text/html' } });
  };
}

function setup() {
  const history = createStockHistory();
  function compare(changes = {}, session = 'reader') {
    const input = { exampleId: 'camera-bodies', currency: 'USD', quotes: [{ ...quote, ...changes }] };
    return assessQuotes(input, now, liveCatalog, history.forReader(session)).cases[0].quotes[0];
  }
  async function check(minutes: number, availability: Stock, host?: string) {
    const checks = createShortlistChecks({
      now: () => Date.parse(at(minutes)),
      fetch: retailer(availability, host),
    });
    const preview = checks.preview('reader', scope);
    assert.ok(!('error' in preview) && preview.approval);
    const answer = await checks.execute('reader', { ...scope, approval: preview.approval });
    assert.ok(!('error' in answer));
    assert.equal(answer.results.some(result => result.status === 'ok'), availability !== 'unavailable');
    history.record('reader', answer.cardId, answer.results);
  }
  return { compare, check };
}

test('a sellout affects only this reader’s matching new delivery quote', async () => {
  const { check, compare } = setup();
  assert.equal(compare().ranked, true);
  await check(-30, 'OutOfStock');
  const held = compare();
  assert.equal(held.totalCents, null);
  assert.match(held.holds.join(' '), /sold out/i);
  assert.ok(held.holds.join(' ').includes(at(-30)));
  assert.equal(compare({}, 'another-reader').ranked, true);
  assert.equal(compare({ method: 'pickup' }).ranked, true);
  assert.equal(compare({ storeId: 'glazerscamera-com' }).ranked, true);
  assert.equal(compare({ candidateId: 'canon-r6-iii', partNumber: '7084C002' }).ranked, true);
  const openBox = compare({ candidateId: 'sony-a7-v-open-box', condition: 'open-box' });
  assert.doesNotMatch(openBox.holds.join(' '), /sold out/i);
  await check(-20, 'OutOfStock', 'www.glazerscamera.com');
  assert.equal(compare({ storeId: 'glazerscamera-com' }).ranked, false);
});

test('a later restock or failed read never revives an old quote or refreshes the shopper’s evidence', async () => {
  const { check, compare } = setup();
  const original = compare();
  await check(-20, 'InStock');
  await check(-19, 'unavailable');
  const retry = compare();
  assert.equal(retry.stockAgeMs, original.stockAgeMs);
  assert.equal(retry.validUntil, original.validUntil);
  assert.equal(retry.totalCents, original.totalCents);
  assert.equal(compare({ stockAt: at(-1441) }).ranked, false);
  await check(-18, 'OutOfStock');
  await check(-17, 'unavailable');
  assert.equal(compare().ranked, false);
  await check(-16, 'InStock');
  assert.equal(compare().ranked, false);
  assert.equal(compare({ confirmedAt: at(-1) }).ranked, false);
  assert.equal(compare({ stockAt: at(-2) }).ranked, false);
  assert.equal(compare({ stockAt: at(-2), confirmedAt: at(-1) }).ranked, true);
});

test('older stock cannot override a newer observation and a sellout wins ties', async () => {
  const { check, compare } = setup();
  await check(-1441, 'OutOfStock');
  await check(-61, 'OutOfStock');
  assert.equal(compare().ranked, true);
  await check(-60, 'OutOfStock');
  await check(-90, 'OutOfStock');
  assert.equal(compare().ranked, false);
});

test('the quote endpoint checks the reader’s latest sellout without sending the quote to a retailer', async t => {
  const logs: string[] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => { logs.push(JSON.stringify(args)); });
  const calls: unknown[] = [];
  const { post, visit } = await startApp(t, {
    cards, mode: 'live', now: () => now, deals: fixtureDeals,
    comparison: { mode: 'live', provider: 'perplexity', lookup: async () => { throw new Error('Unexpected research'); } },
    shortlistResearch: {
      fetch: async (url, init) => {
        calls.push([init?.method, init?.body]);
        return retailer('OutOfStock')(url, init);
      },
    },
  });
  const first = await visit();
  const other = await visit();
  const route = '/api/shortlist/quotes';
  const body = { exampleId: 'camera-bodies', currency: 'USD', quotes: [quote] };
  assert.equal((await post(route, body)).status, 403);
  async function result(cookie: string) {
    const response = await post(route, body, cookie);
    assert.equal(response.status, 200);
    return (await response.json()).cases[0].quotes[0];
  }
  assert.equal((await result(first.cookie)).ranked, true);
  const { approval } = await (await post('/api/shortlist/preview', scope, first.cookie)).json();
  assert.deepEqual(calls, []);
  const checked = await post('/api/shortlist/check', { ...scope, approval }, first.cookie);
  assert.equal(checked.status, 200);
  assert.equal((await result(first.cookie)).ranked, false);
  assert.equal((await result(other.cookie)).ranked, true);
  assert.deepEqual(calls, [['GET', undefined], ['GET', undefined]]);
  assert.ok(logs.some(line => line.includes('shortlist_quotes')));
  assert.ok(logs.some(line => line.includes('shortlist_check')));
  for (const value of [first.cookie.split('=')[1], other.cookie.split('=')[1], approval, quote.partNumber,
    quote.storeId, quote.candidateId, quote.observedAt, String(quote.item)]) {
    assert.ok(!logs.some(line => line.includes(value)), 'Private shortlist data in the operation log');
  }
});

test('losing the check response cannot rank a matching delivery quote while stock is pending', async t => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  t.mock.method(console, 'info', (line: string) => {
    if (JSON.parse(line).operation === 'shortlist_check') finished.resolve();
  });
  const { post, request, origin, visit } = await startApp(t, {
    cards, mode: 'live', now: () => now, deals: fixtureDeals,
    comparison: { mode: 'live', provider: 'perplexity', lookup: async () => { throw new Error('Unexpected research'); } },
    shortlistResearch: {
      fetch: async (url, init) => {
        started.resolve();
        await release.promise;
        return retailer('OutOfStock')(url, init);
      },
    },
  });
  const { cookie } = await visit();
  const other = await visit();
  async function compare(reader: string, changes = {}) {
    const body = { exampleId: 'camera-bodies', currency: 'USD', quotes: [{ ...quote, ...changes }] };
    const response = await post('/api/shortlist/quotes', body, reader);
    assert.equal(response.status, 200);
    return (await response.json()).cases[0];
  }
  const { approval } = await (await post('/api/shortlist/preview', scope, cookie)).json();
  assert.equal((await compare(cookie)).first, quote.id);
  const controller = new AbortController();
  const checking = request('/api/shortlist/check', {
    method: 'POST', headers: { origin, cookie, 'Content-Type': 'application/json' },
    signal: controller.signal, body: JSON.stringify({ ...scope, approval }),
  });
  await started.promise;
  controller.abort();
  await assert.rejects(checking, { name: 'AbortError' });
  try {
    const pending = await compare(cookie);
    assert.equal(pending.first, null);
    assert.equal(pending.quotes[0].totalCents, null);
    assert.match(pending.quotes[0].holds.join(' '), /in progress/i);
    assert.equal((await compare(other.cookie)).first, quote.id);
    assert.equal((await compare(cookie, { method: 'pickup' })).first, quote.id);
    assert.equal((await compare(cookie, { storeId: 'local-shop' })).first, quote.id);
    assert.equal((await compare(cookie, { candidateId: 'canon-r6-iii', partNumber: '7084C002' })).first, quote.id);
  } finally {
    release.resolve();
    await finished.promise;
  }
  const sold = await compare(cookie);
  assert.equal(sold.first, null);
  assert.match(sold.quotes[0].holds.join(' '), /sold out/i);
  // The second reviewed seller was unavailable. Its written evidence still stands.
  assert.equal((await compare(cookie, { storeId: 'glazerscamera-com' })).first, quote.id);
});

test('a retailer timeout releases pending checks without erasing an earlier sellout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let send = retailer('OutOfStock');
  const checks = createShortlistChecks({ now: () => now, fetch: (...args) => send(...args), timeoutMs: 100 });
  const stock = checks.stockForReader('reader');
  function check() {
    const preview = checks.preview('reader', scope);
    assert.ok(!('error' in preview));
    return checks.execute('reader', { ...scope, approval: preview.approval });
  }
  await check();
  assert.equal(stock(quote.candidateId, quote.storeId), now);
  send = () => new Promise<Response>(() => {});
  const retry = check();
  assert.equal(stock(quote.candidateId, quote.storeId), 'pending');
  assert.equal(stock(quote.candidateId, 'glazerscamera-com'), 'pending');
  t.mock.timers.tick(100);
  const result = await retry;
  assert.ok(!('error' in result));
  assert.deepEqual(result.results.map(row => row.status), ['timeout', 'timeout']);
  assert.equal(stock(quote.candidateId, quote.storeId), now);
  assert.equal(stock(quote.candidateId, 'glazerscamera-com'), undefined);
});

test('an older cached sellout cannot override newer written stock', async () => {
  const history = createStockHistory();
  const checks = createShortlistChecks({
    now: () => now,
    fetch: async (url, init) => {
      const response = await retailer('OutOfStock')(url, init);
      response.headers.set('age', '10800');
      response.headers.set('date', new Date(at(-180)).toUTCString());
      return response;
    },
  });
  const preview = checks.preview('reader', scope);
  assert.ok(!('error' in preview));
  const answer = await checks.execute('reader', { ...scope, approval: preview.approval });
  assert.ok(!('error' in answer));
  history.record('reader', answer.cardId, answer.results);
  assert.equal(history.forReader('reader')(quote.candidateId, quote.storeId), Date.parse(at(-180)));
  const request = { exampleId: 'camera-bodies', currency: 'USD', quotes: [quote] };
  assert.equal(assessQuotes(request, now, liveCatalog, history.forReader('reader')).cases[0].first, 'q1');
});

test('only an unrestricted seller observation can hold the corresponding delivery quote', async () => {
  const offers = { '@type': 'Offer', priceCurrency: 'USD', price: 180, availability: 'https://schema.org/OutOfStock' };
  const sony = { '@type': 'Product', sku: 'ILCE7M5/B', name: 'Sony a7 V', mpn: '027242934061', offers };
  const pickup = { ...sony, offers: { ...offers, availableDeliveryMethod: 'https://schema.org/OnSitePickup' } };
  const glazers = { ...sony, sku: '32317', name: 'Sony Alpha a7 V', mpn: '27242934061' };
  const canon = {
    '@type': 'Product', sku: '7084C002', name: 'Canon EOS R6 Mark III Body',
    offers: { ...offers, sku: '7084C002', name: 'Default Title', gtin12: '013803385540' },
  };
  for (const [host, product, sellout] of [
    ['www.glazerscamera.com', glazers, true],
    ['www.pictureline.com', canon, true],
    ['procam.com', [sony, { '@type': 'WebPage', mainEntity: pickup }], false],
    ['procam.com', { '@included': [sony, pickup] }, false],
    ['procam.com', { '@graph': [
      { ...sony, offers: { ...offers, shippingDetails: { '@id': '#terms' } } },
      { '@id': '#terms', '@type': 'OfferShippingDetails', doesNotShip: true },
    ] }, false],
  ] as const) {
    const cardId = product === canon ? 'canon-r6-iii' : quote.candidateId;
    const input = { ...scope, cardId };
    const checks = createShortlistChecks({
      now: () => now,
      fetch: async url => new URL(String(url)).hostname === host
        ? new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
          { headers: { 'Content-Type': 'text/html' } })
        : new Response('', { status: 503 }),
    });
    const preview = checks.preview('reader', input);
    assert.ok(!('error' in preview) && preview.approval);
    const answer = await checks.execute('reader', { ...input, approval: preview.approval });
    assert.ok(!('error' in answer));
    const history = createStockHistory();
    history.record('reader', cardId, answer.results);
    const item = { ...quote, candidateId: cardId, partNumber: product === canon ? canon.sku : quote.partNumber,
      storeId: host.replace(/^www\./, '').replaceAll('.', '-') };
    const decision = assessQuotes({ exampleId: 'camera-bodies', currency: 'USD', quotes: [item] },
      now, liveCatalog, history.forReader('reader'));
    const result = decision.cases[0].quotes[0];
    assert.equal(result.ranked, !sellout, host);
    if (sellout) assert.match(result.holds.join(' '), /sold out/i);
  }
});
