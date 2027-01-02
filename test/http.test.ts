import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Deals } from '../src/contract.ts';
import { expectedCheckout } from './fixtures/checkout.ts';
import { createApp } from '../src/app.ts';
import { cards } from '../src/cards.ts';
import { readJson, secondCard, startApp } from './fixtures/http.ts';

const cardId = 'scarlett-2i2';
const offersPath = '/api/offers/check';
const outcomesPath = '/api/outcomes';

function recordCalls() {
  const lookups: string[] = [];
  let writes = 0;
  const deals: Deals = {
    async lookup(card) {
      lookups.push(card.merchant);
      return { ...expectedCheckout, mode: 'fixture' };
    },
    async report() { writes++; },
  };
  return { deals, lookups, writes: () => writes };
}

test('A1 reader and health routes preserve GET, HEAD, 404 and 405 without a lookup', async (t) => {
  const calls = recordCalls();
  const { request, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const { html } = await visit();
  assert.match(html, /Scarlett 2i2/);
  assert.match(html, /Visit retailer/);
  assert.match(html, /Check store savings/);
  assert.match(html, /Example data/);

  const health = await request('/health');
  assert.equal(health.status, 200);
  assert.match(health.headers.get('content-type') ?? '', /^application\/json\b/i);
  assert.deepEqual(await health.json(), { status: 'ok' });

  for (const [path, type] of [['/', /^text\/html\b/i], ['/health', /^application\/json\b/i]] as const) {
    const head = await request(path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.match(head.headers.get('content-type') ?? '', type);
    assert.equal(await head.text(), '');
  }

  const missing = await request('/missing');
  assert.equal(missing.status, 404);
  await missing.text();
  const unsupported = await request('/health', { method: 'PUT' });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get('allow'), 'GET, HEAD');
  await unsupported.text();
  assert.deepEqual(calls.lookups, []);
  assert.equal(calls.writes(), 0);
});

test('A6 both JSON routes reject invalid requests before reaching the adapter', async (t) => {
  const calls = recordCalls();
  const { origin, request, post } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const invalid = { mode: 'fixture', error: 'invalid_request' };
  assert.deepEqual(await readJson(await post(offersPath, { cardId: 'missing' }), 404), invalid);
  assert.deepEqual(await readJson(await post(offersPath, { cardId, merchant: 'example.net' }), 400), invalid);
  assert.deepEqual(await readJson(await post(offersPath, { cardId: 123 }), 400), invalid);
  assert.deepEqual(await readJson(await post(outcomesPath, { feedbackToken: 'unissued', outcome: 'unknown' }), 400), invalid);
  assert.deepEqual(await readJson(await post(outcomesPath, { feedbackToken: 'unissued', outcome: 'worked', codeRef: 'extra' }), 400), invalid);

  for (const path of [offersPath, outcomesPath]) {
    const text = await request(path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain' }, body: '{}',
    });
    assert.deepEqual(await readJson(text, 415), invalid);

    const malformed = await request(path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{',
    });
    assert.deepEqual(await readJson(malformed, 400), invalid);

    const tooLarge = await request(path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: ' '.repeat(4095) + '{}',
    });
    assert.deepEqual(await readJson(tooLarge, 413), invalid);
  }

  assert.deepEqual(calls.lookups, []);
  assert.equal(calls.writes(), 0);
});

test('a valid JSON request at the 4 KiB limit reaches the configured merchant once', async (t) => {
  const calls = recordCalls();
  const { origin, request, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const { cookie } = await visit();
  const response = await request(offersPath, {
    method: 'POST',
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId }).padEnd(4096, ' '),
  });
  await readJson(response, 200);
  assert.deepEqual(calls.lookups, ['guitarcenter.com']);
  assert.equal(calls.writes(), 0);
});

test('A6 a browser on another origin cannot check offers or send feedback', async (t) => {
  const calls = recordCalls();
  const { request, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const { cookie } = await visit();
  const headers = { Origin: 'https://example.com', 'Content-Type': 'application/json', Cookie: cookie };
  for (const [path, body] of [[offersPath, { cardId }], [outcomesPath, { feedbackToken: 'unissued', outcome: 'worked' }]] as const) {
    const response = await request(path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.deepEqual(await readJson(response, 403), { mode: 'fixture', error: 'invalid_request' });
  }
  assert.deepEqual(calls.lookups, []);
  assert.equal(calls.writes(), 0);
});

test('B5 a single-card catalog shows that card at / and at its own address', async (t) => {
  const calls = recordCalls();
  const { request, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const { html } = await visit();
  assert.match(html, /data-card-id="scarlett-2i2"/);
  const direct = await request('/cards/scarlett-2i2');
  assert.equal(direct.status, 200);
  assert.match(direct.headers.get('content-type') ?? '', /^text\/html\b/i);
  assert.equal(direct.headers.get('cache-control'), 'no-store');
  assert.match(direct.headers.get('set-cookie') ?? '', /^reader=[^;]+; Path=\/; HttpOnly; SameSite=Strict$/);
  assert.match(await direct.text(), /data-card-id="scarlett-2i2"/);
  assert.deepEqual(calls.lookups, []);
});

test('B5 a catalog of several cards lists them at / and serves each by id', async (t) => {
  const calls = recordCalls();
  const { request, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals, cards: [...cards, secondCard] });
  const { html } = await visit();
  assert.match(html, /<a href="\/cards\/scarlett-2i2">[^<]*Scarlett 2i2/);
  assert.match(html, /<a href="\/cards\/example-speaker">Example Speaker<\/a>/);
  assert.doesNotMatch(html, /data-card-id/);

  const speaker = await request('/cards/example-speaker');
  assert.equal(speaker.status, 200);
  const page = await speaker.text();
  assert.match(page, /data-card-id="example-speaker"/);
  assert.match(page, /href="https:\/\/example\.net\/speaker"/);
  assert.doesNotMatch(page, /Scarlett/);
  assert.match(await (await request('/cards/scarlett-2i2')).text(), /data-card-id="scarlett-2i2"/);

  const head = await request('/cards/example-speaker', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  for (const path of ['/cards/missing', '/cards/', '/cards', '/cards/example-speaker/extra', '/cards/%E0%A4%A', '/cards/__proto__']) {
    const missing = await request(path);
    assert.equal(missing.status, 404, path);
    await missing.text();
  }
  const unsupported = await request('/cards/example-speaker', { method: 'POST' });
  assert.equal(unsupported.status, 405);
  await unsupported.text();
  assert.deepEqual(calls.lookups, []);
});

test('B5 a check names its card and reaches only that card\'s store', async (t) => {
  const calls = recordCalls();
  const { post, visit } = await startApp(t, { mode: 'fixture', deals: calls.deals, cards: [...cards, secondCard] });
  const { cookie } = await visit();
  await readJson(await post(offersPath, { cardId: 'example-speaker' }, cookie), 200);
  await readJson(await post(offersPath, { cardId }, cookie), 200);
  assert.deepEqual(await readJson(await post(offersPath, { cardId: 'missing' }, cookie), 404), { mode: 'fixture', error: 'invalid_request' });
  assert.deepEqual(calls.lookups, ['example.net', 'guitarcenter.com']);
});

test('B5 a catalog with a repeated card id refuses to start', () => {
  const calls = recordCalls();
  assert.throws(
    () => createApp({ mode: 'fixture', deals: calls.deals, cards: [...cards, { ...secondCard, id: cardId }] }),
    /scarlett-2i2/,
  );
});

const shortlistPaths = ['/shortlist', '/reader/shortlist.js', '/reader/shortlist.css',
  '/reader/shortlist-quotes.js', '/reader/shortlist-quotes.css', '/shortlist/model.js', '/shortlist/link.js', '/shortlist/examples.js'];

test('the local fixture index opens a read-only shortlist without a provider or a new session', async t => {
  const calls = recordCalls();
  const { request, visit } = await startApp(t, { cards, mode: 'fixture', deals: calls.deals });
  assert.match((await visit()).html, /href="\/shortlist"/);
  for (const path of shortlistPaths) {
    const type = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : 'text/html';
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('content-type'), type + '; charset=utf-8');
    const body = await response.text();
    assert.ok(body, path);
    if (path === '/shortlist') {
      assert.match(body, /Example data/);
      assert.match(response.headers.get('content-security-policy') ?? '', /connect-src 'self'/);
    }
    const head = await request(path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal((await request(path, { method: 'POST' })).status, 405);
  }
  assert.deepEqual(calls.lookups, []);
  assert.equal(calls.writes(), 0);
});

test('live readers never advertise or serve the example shortlist or its modules', async t => {
  const { request, visit } = await startApp(t, { cards, mode: 'live', deals: recordCalls().deals });
  assert.doesNotMatch((await visit()).html, /href="\/shortlist"/);
  for (const path of shortlistPaths) assert.equal((await request(path)).status, 404, path);
});

test('a mistyped page address gets a page with a way home, and every other request the plain 404', async (t) => {
  const calls = recordCalls();
  const { request } = await startApp(t, { mode: 'fixture', deals: calls.deals });
  const browser = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

  const page = await request('/cards/typed%3Cby-hand%3E?note=private', { headers: browser });
  assert.equal(page.status, 404);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  const body = await page.text();
  assert.match(body, /<a class="wordmark" href="\/">/);
  assert.match(body, /<h1>Page not found<\/h1>/);
  assert.match(body, /<a class="index-link" href="\/">/);
  assert.doesNotMatch(body, /typed|by-hand|private/);

  for (const [path, headers] of [
    ['/missing', {}], ['/missing', { Accept: '*/*' }], ['/api/missing', browser], ['/reader/missing.js', browser],
  ] as const) {
    const plain = await request(path, { headers });
    assert.equal(plain.status, 404, path);
    assert.equal(await plain.text(), 'Not found', path);
  }
  assert.deepEqual(calls.lookups, []);
});
