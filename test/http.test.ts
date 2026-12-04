import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Deals } from '../src/contract.ts';
import { expectedCheckout } from './fixtures/checkout.ts';
import { readJson, startApp } from './fixtures/http.ts';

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
