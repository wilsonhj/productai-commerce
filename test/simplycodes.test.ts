import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimplyCodesClient, parseRpcBody } from '../src/simplycodes/mcp-client.ts';
import { normalizeMerchantCodes } from '../src/simplycodes/offers.ts';
import { SavingsService, normalizeMerchantQuery } from '../src/simplycodes/service.ts';
import { liveAnswer, startFakeMcp } from './fake-mcp.ts';

const client = (url: string) => new SimplyCodesClient({ apiKey: 'ax_test_fake', endpoint: url, timeoutMs: 2000 });

test('live lookup handshakes, reuses the session, and keeps provider order and URLs verbatim', async () => {
  const fake = await startFakeMcp(() => ({ structuredContent: liveAnswer() }));
  try {
    const service = new SavingsService(client(fake.url));
    assert.equal(service.mode, 'live');
    const res = await service.lookup('store.example');
    assert.ok(res.ok);
    assert.deepEqual(res.result.offers.map((o) => o.codeRef), ['ref_b', 'ref_a']);
    assert.equal(res.result.offers[0].revealUrl, 'https://simplycodes.com/r/b?aff=1&utm=z');
    assert.deepEqual(fake.calls.map((c) => c.method), ['initialize', 'notifications/initialized', 'tools/call']);
    assert.equal(fake.calls[2].session, 'sess-1');
    assert.deepEqual(fake.calls[2].args, { merchant: 'store.example', limit: 10 });
  } finally {
    await fake.close();
  }
});

test('an expired upstream session is re-initialized once', async () => {
  const fake = await startFakeMcp(() => ({ structuredContent: liveAnswer() }));
  try {
    const c = client(fake.url);
    assert.ok((await c.listTools()).ok);
    fake.expireSession();
    const res = await c.callTool('get_merchant_codes', { merchant: 'store.example' });
    assert.ok(res.ok);
    assert.equal(fake.calls.filter((x) => x.method === 'initialize').length, 2);
  } finally {
    await fake.close();
  }
});

test('tool-level refusals on HTTP 200 become typed failures, not empty results', async () => {
  const fake = await startFakeMcp(() => ({
    isError: true,
    content: [{ type: 'text', text: 'Waiting on SimplyCodes approval.' }],
    structuredContent: { error: 'access_pending', apply_url: 'https://simplycodes.com/apply' },
  }));
  try {
    const res = await new SavingsService(client(fake.url)).lookup('store.example');
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.kind, 'access_pending');
      assert.equal(res.error.applyUrl, 'https://simplycodes.com/apply');
    }
  } finally {
    await fake.close();
  }
});

test('HTTP 429 carries Retry-After; a bad key is unauthorized', async () => {
  const fake = await startFakeMcp(() => ({ httpStatus: 429, headers: { 'Retry-After': '17' } }));
  try {
    const limited = await client(fake.url).callTool('get_merchant_codes', { merchant: 'x.example' });
    assert.equal(limited.ok, false);
    if (!limited.ok) {
      assert.equal(limited.kind, 'rate_limited');
      assert.equal(limited.retryAfterSeconds, 17);
    }
    const bad = await new SimplyCodesClient({ apiKey: 'ax_test_wrong', endpoint: fake.url }).callTool('get_merchant_codes', {});
    assert.equal(!bad.ok && bad.kind, 'unauthorized');
  } finally {
    await fake.close();
  }
});

test('no key means replay mode and a live call reports unconfigured without touching the network', async () => {
  const c = new SimplyCodesClient({ apiKey: '', fetchImpl: () => { throw new Error('network used'); } });
  assert.equal(new SavingsService(c).mode, 'replay');
  const res = await c.callTool('get_merchant_codes', { merchant: 'x' });
  assert.equal(!res.ok && res.kind, 'unconfigured');
});

test('SSE parsing skips keep-alives and picks the matching id', () => {
  const body = ': ping\n\nevent: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"a":1}}\n\ndata: {"jsonrpc":"2.0","id":4,"result":{"b":2}}\n\n';
  assert.deepEqual(parseRpcBody('text/event-stream', body, 4)?.result, { b: 2 });
});

test('a malformed offer row invalidates the answer instead of rendering a partial ranking', () => {
  const raw = liveAnswer({ offers: [{ code_ref: 'x', status: 'purple', verified: false, store_url: 'https://a' }] });
  assert.deepEqual(normalizeMerchantCodes(raw), { invalid: true, reason: 'offer_shape' });
  assert.deepEqual(normalizeMerchantCodes(liveAnswer({ verdict: 'MAYBE' })), { invalid: true, reason: 'unknown_verdict' });
});

test('non-https provider links are dropped, never rewritten', () => {
  const raw = liveAnswer({
    offers: [{ code_ref: 'x', status: 'green', verified: false, store_url: 'javascript:alert(1)', reveal_url: 'http://plain.example' }],
  });
  const v = normalizeMerchantCodes(raw);
  assert.ok(!('invalid' in v));
  if (!('invalid' in v)) {
    assert.equal(v.offers[0].storeUrl, null);
    assert.equal(v.offers[0].revealUrl, null);
  }
});

test('state mapping: scoped no, withheld, merchant mismatch, and stale reads', () => {
  const no = normalizeMerchantCodes(liveAnswer({ verdict: 'CONFIDENT_NO', offers: [] }));
  assert.equal(!('invalid' in no) && no.state, 'confident_no');
  const empty = normalizeMerchantCodes(liveAnswer({ verdict: 'UNTESTED', offers: [] }));
  assert.equal(!('invalid' in empty) && empty.state, 'no_offers');
  const withheld = normalizeMerchantCodes(liveAnswer({ verdict: 'WITHHELD' }));
  assert.equal(!('invalid' in withheld) && withheld.state, 'withheld');
  const mismatch = normalizeMerchantCodes(liveAnswer({ caveats: ['merchant_mismatch'] }));
  assert.ok(!('invalid' in mismatch) && mismatch.state === 'unconfirmed' && mismatch.offers.length === 0);

  const fresh = normalizeMerchantCodes(liveAnswer(), new Date('2026-11-30T20:00:00Z'));
  assert.equal(!('invalid' in fresh) && fresh.stale, false);
  const lapsed = normalizeMerchantCodes(liveAnswer(), new Date('2026-12-02T20:00:00Z'));
  assert.equal(!('invalid' in lapsed) && lapsed.stale, true);
  const flagged = normalizeMerchantCodes(liveAnswer({ caveats: ['stale_upstream'] }), new Date('2026-11-30T20:00:00Z'));
  assert.equal(!('invalid' in flagged) && flagged.stale, true);
});

test('outcomes are forwarded only when bound to a live served code_ref, and only once', async () => {
  const fake = await startFakeMcp((name) =>
    name === 'report_code_outcome'
      ? { structuredContent: { recorded: true } }
      : { structuredContent: liveAnswer() },
  );
  try {
    const service = new SavingsService(client(fake.url));
    const res = await service.lookup('store.example');
    assert.ok(res.ok);
    const reports = () => fake.calls.filter((c) => c.name === 'report_code_outcome');

    assert.equal((await service.reportOutcome({ lookupId: 'nope', codeRef: 'ref_a', outcome: 'worked' })).ok, false);
    const foreign = await service.reportOutcome({ lookupId: res.lookupId, codeRef: 'ref_zzz', outcome: 'worked' });
    assert.equal(!foreign.ok && foreign.status, 409);
    const badIssue = await service.reportOutcome({ lookupId: res.lookupId, codeRef: 'ref_a', outcome: 'worked', issue: 'invalid' });
    assert.equal(!badIssue.ok && badIssue.status, 400);
    assert.equal(reports().length, 0);

    const first = await service.reportOutcome({ lookupId: res.lookupId, codeRef: 'ref_a', outcome: 'failed', issue: 'minimum_not_met' });
    assert.ok(first.ok && first.forwarded);
    const again = await service.reportOutcome({ lookupId: res.lookupId, codeRef: 'ref_a', outcome: 'worked' });
    assert.ok(again.ok && !again.forwarded);
    assert.equal(reports().length, 1);
    assert.deepEqual(reports()[0].args, { merchant: 'store.example', code_ref: 'ref_a', outcome: 'failed', issue: 'minimum_not_met' });
  } finally {
    await fake.close();
  }
});

test('replayed fixtures never write upstream', async () => {
  const c = new SimplyCodesClient({ apiKey: undefined, fetchImpl: () => { throw new Error('network used'); } });
  const service = new SavingsService(c);
  const res = await service.lookup('offers.example');
  assert.ok(res.ok && res.mode === 'replay');
  const out = await service.reportOutcome({ lookupId: res.lookupId, codeRef: 'fx_offer_1', outcome: 'worked' });
  assert.ok(out.ok && !out.forwarded);
});

test('merchant input accepts names, domains and pasted URLs, and rejects junk', () => {
  assert.equal(normalizeMerchantQuery('https://www.rei.com/product/123?x=1'), 'rei.com');
  assert.equal(normalizeMerchantQuery("  Macy's "), "Macy's");
  assert.equal(normalizeMerchantQuery('<script>'), null);
  assert.equal(normalizeMerchantQuery('a'), null);
});
