import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { DealsError } from '../src/contract.ts';
import type { Card, ProviderLookup } from '../src/contract.ts';
import { createLiveDeals } from '../src/deals/live.ts';
import { checkoutEnvelope, expectedCheckout, offerRef, storeUrl } from './fixtures/checkout.ts';

const card: Card = {
  id: 'example', productName: 'Example product', claim: 'Example editorial claim.',
  sourceUrl: 'https://example.com/source', retailerUrl: 'https://example.com/product', merchant: 'example.com',
};
const lookupTool = 'axioms_resolve_checkout';
const reportTool = 'report_code_outcome';
const endpoint = 'https://mcp.axioms.ai/mcp/deals';

function checkout() {
  return structuredClone(checkoutEnvelope);
}

type ToolCall = { name: string; arguments: Record<string, unknown> };
type ToolResponse = { result: unknown; sse?: boolean } | { error: { code: number; message: string; data?: unknown } };

function transportStub(
  reply: (call: ToolCall, signal: AbortSignal | null | undefined) => ToolResponse | Response | Promise<Response>,
  advertised = [lookupTool, reportTool],
) {
  const methods: string[] = [];
  const calls: ToolCall[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    assert.equal(String(url), endpoint);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer example-only');
    assert.equal(init?.redirect, 'error');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    if (init.method === 'DELETE') {
      assert.equal(headers.get('mcp-session-id'), 'example-session');
      methods.push('DELETE');
      return new Response(null, { status: 204 });
    }
    const request = JSON.parse(String(init.body));
    methods.push(request.method);
    const send = (body: ToolResponse, opts?: { session?: boolean }) => {
      const reply = 'result' in body ? { result: body.result } : body;
      const res = JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply });
      const headers = new Headers({ 'content-type': 'application/json' });
      if (opts?.session) headers.set('mcp-session-id', 'example-session');
      if ('sse' in body && body.sse) {
        headers.set('content-type', 'text/event-stream');
        return new Response(`event: message\ndata: ${res}\n\n`, { headers });
      }
      return new Response(res, { headers });
    };
    if (request.method === 'initialize') {
      return send({ result: { protocolVersion: '2025-06-18', serverInfo: { name: 'example', version: '1' },
        capabilities: { tools: {} } } }, { session: true });
    }
    assert.equal(headers.get('mcp-session-id'), 'example-session');
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (request.method === 'tools/list') {
      return send({ result: { tools: advertised.map(name => ({ name, inputSchema: { type: 'object' },
        outputSchema: { type: 'object' } })) } });
    }
    assert.equal(request.method, 'tools/call');
    calls.push(request.params);
    const response = await reply(request.params, init?.signal);
    return response instanceof Response ? response : send(response);
  };
  return { fetch, calls, methods };
}

function structured(payload: Record<string, unknown>, isError = false): ToolResponse {
  return { result: { structuredContent: payload, content: [], isError } };
}

function failure(status: number, code: DealsError['code'], retryAfterSeconds?: number) {
  return (error: unknown) => error instanceof DealsError && error.status === status && error.code === code
    && error.retryAfterSeconds === retryAfterSeconds && error.message === code;
}

test('queries the discovered checkout tool once, retaining the full URL, order and per-row evidence', async () => {
  const stub = transportStub(() => structured(checkout()));
  const deals = createLiveDeals('example-only', { fetch: stub.fetch });
  assert.deepEqual(stub.methods, []);
  assert.deepEqual(await deals.lookup(card), expectedCheckout);
  assert.deepEqual(stub.calls, [{ name: lookupTool, arguments: { merchant: 'example.com', limit: 3 } }]);
  assert.deepEqual(stub.methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  await deals.close?.();
  assert.equal(stub.methods.at(-1), 'DELETE');
});

test('decodes one JSON text result received over SSE and omits disallowed actions', async () => {
  const body = checkout();
  body.checkout_link = 'https:///example-user@example.com/checkout';
  body.simplycodes.offers[0].reveal_url = 'https://example.com.other.example/checkout';
  Object.assign(body.simplycodes.offers[1], { title: null, last_verified_at: undefined, reveal_url: undefined });
  body.simplycodes.capsule = '<em>Example store-level evidence.</em>';
  body.simplycodes.meta.freshness = 'stale';
  Object.assign(body.simplycodes.meta, { verified_at: undefined });
  const stub = transportStub(() => ({ result: { content: [{ type: 'text', text: JSON.stringify(body) }] }, sse: true }));
  const deals = createLiveDeals('example-only', { fetch: stub.fetch });
  const result = await deals.lookup(card);
  assert.equal(result.checkoutLink, null);
  assert.deepEqual(result.offers, [
    { ...expectedCheckout.offers[0], destination: null },
    { title: 'Store offer', testStatus: 'yellow', testedAt: null, destination: storeUrl, codeRef: null },
  ]);
  assert.equal(result.capsule, '<em>Example store-level evidence.</em>');
  assert.equal(result.freshness, 'stale');
  assert.equal(result.evidenceAt, null);
  await deals.close?.();
});

test('requires access and both discovered tools before attempting checkout', async () => {
  const stub = transportStub(() => structured(checkout()), [lookupTool]);
  await assert.rejects(createLiveDeals(undefined, { fetch: stub.fetch }).lookup(card), failure(403, 'access'));
  assert.deepEqual(stub.methods, []);
  await assert.rejects(createLiveDeals('example-only', { fetch: stub.fetch }).lookup(card), failure(403, 'access'));
  assert.deepEqual(stub.calls, []);
  assert.deepEqual(stub.methods, ['initialize', 'notifications/initialized', 'tools/list', 'DELETE']);
});

test('bounds cleanup on a failed discovery and keeps the original error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stub = transportStub(() => structured(checkout()), [lookupTool]);
  let deleteSignal: AbortSignal | null | undefined;
  let transportSignal: AbortSignal | null | undefined;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await stub.fetch(url, init);
    if (init?.method === 'GET') transportSignal = init.signal;
    if (init?.method !== 'DELETE') return response;
    deleteSignal = init.signal;
    return new Promise<Response>(() => {});
  };
  const deals = createLiveDeals('example-only', { fetch, timeoutMs: 100 });
  const lookup = assert.rejects(deals.lookup(card), failure(403, 'access'));
  void lookup.catch(() => {});
  await setImmediate();
  assert.ok(deleteSignal, 'discovery failure must attempt session termination');
  t.mock.timers.tick(100);
  await lookup;
  assert.equal(deleteSignal.aborted, false);
  t.mock.timers.tick(900);
  await setImmediate();
  assert.equal(deleteSignal.aborted, true);
  assert.equal(transportSignal?.aborted, true);
  assert.deepEqual(stub.calls, []);
  await deals.close?.();
});

test('recognizes distinct evidence verdicts and rejects an unscoped or contradictory negative', async () => {
  const cases: [string, string[], boolean, string][] = [
    ['VERIFIED_OK', [], false, 'empty'], ['CONFIDENT_NO', ['web'], false, 'scoped_negative'],
    ['UNTESTED', [], false, 'untested'], ['WITHHELD', [], false, 'withheld'],
    ['CONFIDENT_NO', [], false, 'unavailable'], ['CONFIDENT_NO', ['web'], true, 'unavailable'],
    ['FUTURE_VERDICT', ['web'], false, 'unavailable'],
  ];
  for (const [verdict, channels, hasOffers, expected] of cases) {
    const body = checkout();
    Object.assign(body.simplycodes, { verdict, channels_observed: channels, offers: hasOffers ? body.simplycodes.offers : [] });
    const stub = transportStub(() => structured(body));
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    if (expected === 'unavailable') {
      await assert.rejects(deals.lookup(card), failure(502, 'unavailable'), verdict);
    } else {
      const result = await deals.lookup(card);
      assert.equal(result.state, expected, verdict);
      assert.equal(result.checkoutLink, null, verdict);
      assert.deepEqual(result.offers, [], verdict);
      assert.deepEqual(result.channels, channels, verdict);
    }
    await deals.close?.();
  }
});

test('exposes only sanitized access and rate-limit errors with no automatic tool retries', async () => {
  const cases: [ToolResponse | Response, number, DealsError['code'], number?][] = [
    [new Response(null, { status: 401 }), 403, 'access'],
    [structured({ reason: 'access_pending', apply_url: 'https://example.com/unused' }, true), 403, 'access'],
    [structured({ contract: 'axioms/1', status: 'refused', simplycodes: { reason: 'access_pending' } }, true), 403, 'access'],
    [structured({ ...checkout(), status: 'refused', simplycodes: null, reason: 'access_pending' }), 403, 'access'],
    [structured({ error: 'rate_limited', retry_after_seconds: 13 }, true), 429, 'rate_limited', 13],
    [new Response('sensitive context', { status: 429, headers: { 'Retry-After': '41' } }), 429, 'rate_limited', 41],
    [{ error: { code: -32001, message: 'developer_access_required' } }, 403, 'access'],
    [{ error: { code: -32603, message: 'sensitive context' } }, 502, 'unavailable'],
    [structured(checkout(), true), 502, 'unavailable'],
  ];
  for (const [response, status, code, delay] of cases) {
    const stub = transportStub(() => response);
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    await assert.rejects(deals.lookup(card), failure(status, code, delay));
    assert.equal(stub.calls.length, 1);
    await deals.close?.();
  }
});

test('resolves a merchant miss without actions and fails closed for unknown or malformed results', async () => {
  const unresolved = [
    structured({ ...checkout(), status: 'unresolved', simplycodes: null, checkout_link: null }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: { status: 'refused', reason: 'merchant_not_found' } }),
    structured({ ...checkout(), status: 'refused', simplycodes: { reason: 'merchant_not_found' }, checkout_link: null }),
    structured({ reason: 'merchant_not_found' }, true),
    { error: { code: -32603, message: 'merchant_not_found' } },
  ];
  const invalid = [
    structured({ ...checkout(), contract: 'axioms/2' }),
    structured({ contract: 'axioms/1', status: 'unresolved', simplycodes: null, checkout_link: null }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: null, reason: 'retrieval_failure' }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: null, reason: 'future_refusal' }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: null, code: 123 }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: { error: { reason: 'future_refusal' } } }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: { error: { message: 'Unknown refusal' } } }),
    structured({ ...checkout(), status: 'unresolved', simplycodes: { status: 'refused' } }),
    structured({ ...checkout(), simplycodes: { ...checkout().simplycodes, merchant: { domain: 'other.example' } } }),
    structured({ ...checkout(), simplycodes: { ...checkout().simplycodes, offers: [{}] } }),
    { result: { content: [{ type: 'text', text: 'not JSON' }] } },
    { result: { content: [{ type: 'text', text: JSON.stringify(checkout()) }, { type: 'text', text: 'extra' }] } },
  ];
  for (const reply of [...unresolved, ...invalid]) {
    const stub = transportStub(() => reply);
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    if (unresolved.includes(reply)) {
      assert.deepEqual(await deals.lookup(card), {
        mode: 'live', merchant: 'example.com', state: 'unresolved', capsule: null, channels: [], caveats: [],
        evidenceAt: null, freshness: 'unmeasured', checkoutLink: null, offers: [],
      });
    } else {
      await assert.rejects(deals.lookup(card), failure(502, 'unavailable'));
    }
    await deals.close?.();
  }
});

test('accepts only the reviewed spellings of the merchant domain', async () => {
  const accepted = ['example.com', ' http://www.example.com/ ', 'HTTPS://WWW.EXAMPLE.COM', 'Www.Example.Com/'];
  const invalid = [
    'other.example', 'example.com.other.example', 'example.com:443', 'https://example.com/path',
    'https://example.com/?checkout=1', 'https://example.com/#top', 'https://user@example.com',
    'ftp://www.example.com', 'example.com.', 'www.www.example.com', 'example.com//',
    'example.com\\evil.example', 'ｅxample.com', 'example。com', 'ex%61mple.com',
  ];
  for (const domain of [...accepted, ...invalid]) {
    const body = checkout();
    body.simplycodes.merchant.domain = domain;
    const stub = transportStub(() => structured(body));
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    try {
      if (accepted.includes(domain)) assert.deepEqual(await deals.lookup(card), expectedCheckout, domain);
      else await assert.rejects(deals.lookup(card), failure(502, 'unavailable'), domain);
      assert.equal(stub.calls[0].arguments.merchant, card.merchant);
    } finally {
      await deals.close?.();
    }
  }
});

test('rejects incomplete checkout envelopes and malformed required evidence', async () => {
  const { simplycodes } = checkout();
  const variants = [
    { ...checkout(), checkout_link: undefined },
    { ...checkout(), checkout_link: false },
    { ...checkout(), price: undefined },
    { ...checkout(), price: 25 },
    { ...checkout(), price_status: 'estimated' },
    { ...checkout(), status: 'unknown' },
    { ...checkout(), simplycodes: { ...simplycodes, capsule: null } },
    { ...checkout(), simplycodes: { ...simplycodes, tier: undefined } },
    { ...checkout(), simplycodes: { ...simplycodes, serving_mode: 'unknown' } },
    { ...checkout(), simplycodes: { ...simplycodes, merchant: { ...simplycodes.merchant, name: undefined } } },
    { ...checkout(), simplycodes: { ...simplycodes, meta: { ...simplycodes.meta, generated_at: undefined } } },
  ];
  for (const [index, body] of variants.entries()) {
    const stub = transportStub(() => structured(body));
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    await assert.rejects(deals.lookup(card), failure(502, 'unavailable'), `malformed response ${index}`);
    await deals.close?.();
  }
});

const recorded = {
  recorded: true, merchant: 'example.com', code_ref: offerRef, outcome: 'worked', issue: null,
  received_at: '2026-12-01T01:00:00Z', standing_note: 'Example receipt.',
};

test('binds feedback to the supplied merchant and reference and verifies the outcome acknowledgment', async () => {
  const stub = transportStub(({ name, arguments: args }) => name === lookupTool
    ? structured(checkout()) : structured({ ...recorded, merchant: args.merchant, code_ref: args.code_ref }));
  const deals = createLiveDeals('example-only', { fetch: stub.fetch });
  const [offer] = (await deals.lookup(card)).offers;
  const { codeRef } = offer;
  assert.ok(codeRef);
  await deals.report(card.merchant, codeRef, 'worked');
  await assert.rejects(deals.report(card.merchant, codeRef, 'failed'), failure(502, 'unavailable'));
  assert.deepEqual(stub.calls.slice(1), [
    { name: reportTool, arguments: { merchant: 'example.com', code_ref: offerRef, outcome: 'worked' } },
    { name: reportTool, arguments: { merchant: 'example.com', code_ref: offerRef, outcome: 'failed' } },
  ]);
  assert.equal(stub.methods.filter(method => method === 'tools/list').length, 1);
  await deals.close?.();
});

test('rejects incomplete or mismatched report acknowledgments', async () => {
  const variants = [
    { ...recorded, recorded: false },
    { ...recorded, merchant: undefined },
    { ...recorded, merchant: 'other.example' },
    { ...recorded, code_ref: 'another-example-reference' },
    { ...recorded, issue: undefined },
    { ...recorded, received_at: 'recently' },
    { ...recorded, standing_note: undefined },
  ];
  for (const [index, receipt] of variants.entries()) {
    const stub = transportStub(() => structured(receipt));
    const deals = createLiveDeals('example-only', { fetch: stub.fetch });
    await assert.rejects(deals.report(card.merchant, offerRef, 'worked'), failure(502, 'unavailable'),
      `malformed acknowledgment ${index}`);
    await deals.close?.();
  }
});

test('times out an operation with a single deadline and aborts its HTTP request', async () => {
  let providerAborted = false;
  const stub = transportStub((_, signal) => new Promise<Response>((_, reject) => {
    signal?.addEventListener('abort', () => {
      providerAborted = true;
      reject(signal.reason);
    }, { once: true });
  }));
  const deals = createLiveDeals('example-only', { fetch: stub.fetch, timeoutMs: 100 });
  await assert.rejects(deals.lookup(card), failure(504, 'unavailable'));
  assert.equal(providerAborted, true);
  assert.equal(stub.calls.length, 1);
  await deals.close?.();
});

test('a timed-out caller leaves shared discovery and the standing stream available to another caller', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stub = transportStub(() => structured(checkout()));
  const { promise: discovering, resolve: recordDiscovery } = Promise.withResolvers<AbortSignal>();
  const { promise: discoveryReady, resolve: releaseDiscovery } = Promise.withResolvers<void>();
  const { promise: listening, resolve: recordStream } = Promise.withResolvers<AbortSignal>();
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method === 'GET') {
      const signal = init.signal;
      assert.ok(signal);
      recordStream(signal);
      const stream = new ReadableStream({ start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      } });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    }
    if (init?.method === 'POST' && JSON.parse(String(init.body)).method === 'tools/list') {
      const signal = init.signal;
      assert.ok(signal);
      recordDiscovery(signal);
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        void discoveryReady.then(resolve);
      });
    }
    return stub.fetch(url, init);
  };
  const deals = createLiveDeals('example-only', { fetch, timeoutMs: 100 });
  const first = assert.rejects(deals.lookup(card), failure(504, 'unavailable'));
  const [discoverySignal, streamSignal] = await Promise.all([discovering, listening]);
  t.mock.timers.tick(50);
  const second = deals.lookup(card);
  // Observe the rejection early so the regression cannot produce an unhandled rejection.
  void second.catch(() => {});
  try {
    t.mock.timers.tick(50);
    await first;
    assert.equal(discoverySignal.aborted, false);
    assert.equal(streamSignal.aborted, false);
    releaseDiscovery();
    assert.deepEqual(await second, expectedCheckout);
    assert.equal(stub.methods.filter(method => method === 'initialize').length, 1);
    assert.equal(stub.calls.length, 1);
  } finally {
    releaseDiscovery();
    await deals.close?.();
  }
  assert.equal(streamSignal.aborted, true);
});

test('a new caller opens a fresh session while an abandoned discovery is cleaning up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stub = transportStub(() => structured(checkout()));
  const { promise: discovering, resolve: recordDiscovery } = Promise.withResolvers<void>();
  const { promise: cleanedUp, resolve: recordCleanup } = Promise.withResolvers<void>();
  let discoveries = 0;
  let next: Promise<ProviderLookup> | undefined;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST' && JSON.parse(String(init.body)).method === 'tools/list' && ++discoveries === 1) {
      const signal = init.signal;
      assert.ok(signal);
      recordDiscovery();
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => {
          next = deals.lookup(card);
          void next.catch(() => {});
          reject(signal.reason);
        }, { once: true });
      });
    }
    const response = await stub.fetch(url, init);
    if (init?.method === 'DELETE') recordCleanup();
    return response;
  };
  const deals = createLiveDeals('example-only', { fetch, timeoutMs: 100 });
  const first = assert.rejects(deals.lookup(card), failure(504, 'unavailable'));
  await discovering;
  t.mock.timers.tick(100);
  await first;
  assert.ok(next);
  assert.deepEqual(await next, expectedCheckout);
  await cleanedUp;
  assert.deepEqual(await deals.lookup(card), expectedCheckout);
  assert.equal(stub.methods.filter(method => method === 'initialize').length, 2);
  await deals.close?.();
});
