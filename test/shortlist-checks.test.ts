import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { cards } from '../src/cards.ts';
import { createClaimCheck } from '../src/claims.ts';
import { createLiveTruth, type ClaimAnswer } from '../src/engine/truth.ts';
import { createShortlistChecks } from '../src/shortlist/checks.ts';

const scope = {
  cardId: 'scarlett-2i2', version: 1, market: 'US', condition: 'new',
  intent: 'shipping', providers: ['search', 'retailers', 'claim'],
};
const card = cards.find(c => c.id === scope.cardId)!;
const nord = { ...scope, cardId: 'nord-electro-7-hp' };
const checkId = 'chk_' + 'a'.repeat(32);
const pending: ClaimAnswer = { status: 'pending', checkId, retryAfterMs: 2000 };
const offline = { apiKey: 'example-only', fetch: async () => Response.json({ results: [] }) };

function approve(checks: ReturnType<typeof createShortlistChecks>, input = scope) {
  const preview = checks.preview('reader', input);
  assert.ok(!('error' in preview) && preview.approval);
  assert.match(preview.approval, /^[a-f0-9]{64}$/);
  return { ...input, approval: preview.approval };
}

test('preview rejects fictional cards, extra fields, provider duplicates and misplaced ZIPs before dispatch', () => {
  const checks = createShortlistChecks(offline);
  for (const change of [
    { cardId: 'fx5' }, { cardId: 'm5-24' }, { cardId: '__proto__' }, { version: 0 }, { version: 1.5 },
    { market: 'Europe' }, { market: ['US'] }, { condition: 'all' }, { intent: 'buy' },
    { zip: '01234' }, { zip: '01234', intent: 'pickup', market: 'CA' }, { zip: 12345, intent: 'pickup' },
    { zip: '01234', intent: 'pickup', providers: ['claim'] }, { zip: '12345-1234', intent: 'pickup' },
    { providers: ['search', 'search'] }, { providers: ['other'] }, { providers: [] }, { providers: [['claim']] },
    { url: 'https://example.com/' }, { merchant: 'example.com' }, { approval: 'old' }, { notes: 'private' },
    { claim: 'arbitrary' }, { prompt: 'private' }, { unitId: 'private' },
  ]) assert.deepEqual(checks.preview('reader', { ...scope, ...change }), { error: 'invalid' });
  for (const body of [null, [], 1, {}]) assert.deepEqual(checks.preview('reader', body), { error: 'invalid' });
});

test('approval is single use, session-bound, expiring and invalidated on scope changes, removal or re-preview', async () => {
  let time = 1;
  let calls = 0;
  const checks = createShortlistChecks({ ...offline, now: () => time, fetch: async () => { calls++; return offline.fetch(); } });
  const original = approve(checks);
  assert.deepEqual(await checks.execute('other', original), { error: 'expired' });
  approve(checks);
  assert.deepEqual(await checks.execute('reader', original), { error: 'expired' });
  const removed = approve(checks);
  checks.invalidate('reader');
  assert.deepEqual(await checks.execute('reader', removed), { error: 'expired' });
  const expired = approve(checks);
  time += 120_000;
  assert.deepEqual(await checks.execute('reader', expired), { error: 'expired' });
  for (const change of [
    { cardId: 'scarlett-solo' }, { version: 2 }, { condition: 'open-box' }, { market: 'GB' },
    { providers: ['search'] }, { intent: 'pickup' }, { approval: '0'.repeat(64) },
  ]) {
    const approved = approve(checks);
    assert.deepEqual(await checks.execute('reader', { ...approved, ...change }), { error: 'expired' });
  }
  const pickup = approve(checks, { ...scope, intent: 'pickup', zip: '01234' });
  assert.deepEqual(await checks.execute('reader', { ...pickup, zip: '01235' }), { error: 'expired' });
  assert.deepEqual(await checks.execute('reader', pickup), { error: 'expired' });
  const approved = approve(checks, { ...scope, providers: ['search'] });
  assert.deepEqual(await checks.execute('reader', { ...approved, session: 'other' }), { error: 'invalid' });
  assert.equal(calls, 0);
  const fresh = approve(checks, { ...scope, providers: ['search'] });
  const running = checks.execute('reader', fresh);
  assert.deepEqual(await checks.execute('reader', fresh), { error: 'expired' });
  await running;
  assert.equal(calls, 1);
});

test('unsupported markets stay manual, no substitutes for missing credentials, manual units or location stock', () => {
  const checks = createShortlistChecks({ fetch: offline.fetch });
  for (const input of [
    { ...scope, market: 'DE' }, { ...nord, market: 'CA' }, { ...scope, providers: ['search', 'claim'] },
    { ...scope, condition: 'open-box', providers: ['retailers'] }, { ...scope, intent: 'pickup', providers: ['retailers'] },
  ]) {
    const answer = checks.preview('reader', input);
    assert.ok(!('error' in answer));
    assert.equal(answer.approval, null);
    assert.deepEqual(answer.requests, []);
    assert.ok(answer.manual.length);
  }
});

test('all reviewed product markets dispatch only the previewed SKU requests, excluding exports', async () => {
  const visited: object[] = [];
  const checks = createShortlistChecks({ fetch: async (url, init) => {
    visited.push({ url, method: init?.method, redirect: init?.redirect, credentials: init?.credentials,
      body: init?.body, headers: init?.headers });
    return new Response('', { status: 503 });
  } });
  const hosts = {
    'sony-a7-v': ['procam.com', 'www.glazerscamera.com'],
    'canon-r6-iii': ['procam.com', 'www.pictureline.com'],
    'nikon-z6-iii': ['www.nikonusa.com', 'procam.com'],
    'scarlett-2i2': ['www.guitarcenter.com', 'us.focusrite.com'],
    'scarlett-solo': ['www.guitarcenter.com', 'us.focusrite.com'],
    'nord-electro-7-hp': ['www.guitarcenter.com'],
  };
  const targets = Object.entries(hosts).map(([cardId, expected]) => ({ cardId, market: 'US', expected }));
  targets.push({ cardId: nord.cardId, market: 'GB', expected: ['www.andertons.co.uk'] },
    { cardId: nord.cardId, market: 'DE', expected: ['www.thomann.de'] });
  for (const { cardId, market, expected } of targets) {
    const input = { ...scope, cardId, market, providers: ['retailers'] };
    const preview = checks.preview('reader', input);
    assert.ok(!('error' in preview) && preview.approval);
    assert.deepEqual(visited, []);
    assert.deepEqual(preview.requests.map(req => new URL(req.url).hostname), expected);
    assert.ok(preview.requests.every(req => req.scope === 'online' && req.sku && req.method === 'GET'));
    const answer = await checks.execute('reader', { ...input, approval: preview.approval });
    assert.ok(!('error' in answer));
    assert.deepEqual(visited.splice(0), preview.requests.map(({ url }) => ({
      url, method: 'GET', redirect: 'error', credentials: 'omit', body: undefined, headers: { Accept: 'text/html' },
    })));
    assert.ok(answer.results.every(res => res.status === 'unavailable' && !res.listing));
  }
});

test('US pickup shares ZIP only with an approved policy search and never echoes it in results', async () => {
  const sent: object[] = [];
  const checks = createShortlistChecks({ ...offline, fetch: async (url, init) => {
    sent.push({ url, fields: JSON.parse(String(init?.body)), redirect: init?.redirect });
    return Response.json({ results: [
      { url: card.retailerUrl }, { url: card.retailerUrl + '?private' }, { url: 'https://example.com/' },
      { url: 'https://www.guitarcenter.com/pickup/01234' }, { url: 'https://www.guitarcenter.com/pickup' },
      { url: 'https://www.guitarcenter.com.example.org/pickup' }, { url: 'https://www.guitarcenter.com/redirect/pickup' },
    ] });
  } });
  const input = { ...scope, intent: 'pickup', zip: '01234' };
  const preview = checks.preview('reader', input);
  assert.ok(!('error' in preview));
  assert.deepEqual(preview.requests.map(r => r.scope), ['product', 'policy']);
  assert.doesNotMatch(JSON.stringify(preview.requests[0]), /01234/);
  assert.match(JSON.stringify(preview.requests[1]), /01234/);
  assert.doesNotMatch(JSON.stringify(preview.requests[1]), /Scarlett/);
  const answer = await checks.execute('reader', { ...input, approval: preview.approval });
  assert.ok(!('error' in answer));
  assert.deepEqual(sent, preview.requests.map(({ url, fields }) => ({ url, fields, redirect: 'error' })));
  assert.deepEqual(answer.results.map(r => r.leads), [[card.retailerUrl], ['https://www.guitarcenter.com/pickup']]);
  assert.doesNotMatch(JSON.stringify(answer), /01234|example-only|private/);
});

test('a failed read cannot invent stock, price or dates and leaves independent evidence intact', async () => {
  let time = 1000;
  const checks = createShortlistChecks({ ...offline, now: () => time, fetch: async url => {
    if (String(url) === card.retailerUrl) throw new Error('private');
    if (String(url) !== card.sourceUrl) return Response.json({ results: [{ url: card.retailerUrl, snippet: 'From $5' }] });
    time += 200;
    const product = { '@type': 'Product', sku: 'MOSC0033', name: card.productName, offers: {
      '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: 'https://schema.org/InStock',
    } };
    return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
      { headers: { 'Content-Type': 'text/html' } });
  } });
  const answer = await checks.execute('reader', approve(checks));
  assert.ok(!('error' in answer));
  assert.deepEqual(answer.results.map(r => r.status), ['ok', 'unavailable', 'ok']);
  assert.deepEqual(answer.results[0].leads, [card.retailerUrl]);
  const observation = answer.results[2];
  assert.equal(observation.scope, 'online');
  assert.equal(observation.sku, 'MOSC0033');
  assert.equal(observation.listing?.stock, 'in_stock');
  assert.equal(observation.listing?.priceCents, null);
  assert.equal(observation.retrievedAt, new Date(time).toISOString());
  assert.equal(observation.listing?.observedAt, observation.listing?.checkedAt);
  assert.doesNotMatch(JSON.stringify(answer), /private|From|confirmed/);
});

test('a pending claim previews one exact Axioms tool call at a time and binds the server-held follow-up', async t => {
  const calls: unknown[] = [];
  let time = 0;
  const source = createLiveTruth('example-only', { fetch: async (url, init = {}) => {
    assert.equal(String(url), 'https://mcp.axioms.ai/mcp');
    assert.equal(init.redirect, 'error');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { method, params, id } = JSON.parse(String(init.body));
    const respond = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return respond({
      protocolVersion: '2025-06-18', serverInfo: { name: 'example', version: '1' }, capabilities: { tools: {} },
    });
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    calls.push(params);
    const claims = [{ index: 0, text: 'Statement', state: 'checked_not_settled', qualifier: 'Test only',
      condition: 'When connected', reuse_until: '2031-01-01T00:00:00Z', reason: 'private' }];
    return respond({ content: [], structuredContent: {
      contract: 'axioms/1', check_id: checkId, ...(calls.length === 1
        ? { status: 'pending', claims: [], retry_after_ms: 2000 } : { status: 'graded', claims }),
    } });
  } });
  t.after(() => source.close());
  const checks = createShortlistChecks({ checkClaim: createClaimCheck(source, () => time), now: () => time });
  const input = { ...scope, providers: ['claim'] };
  const preview = checks.preview('reader', input);
  const stale = checks.preview('other', input);
  assert.ok(!('error' in preview) && !('error' in stale));
  assert.deepEqual(calls, []);
  const first = await checks.execute('reader', { ...input, approval: preview.approval });
  assert.deepEqual(calls, [{ name: 'axioms_check', arguments: preview.requests[0].fields }]);
  assert.ok(JSON.stringify(calls).includes(card.claim) && JSON.stringify(calls).includes(card.sourceUrl));
  assert.ok(!('error' in first));
  assert.equal(first.results[0].status, 'pending');
  const again = await checks.execute('reader', approve(checks, input));
  assert.ok(!('error' in again));
  assert.equal(again.results[0].claim?.retryAfterSeconds, 2);
  assert.equal(calls.length, 1);
  time += 2000;
  assert.deepEqual(await checks.execute('other', { ...input, approval: stale.approval }), { error: 'expired' });
  const followUp = checks.preview('reader', input);
  assert.ok(!('error' in followUp));
  assert.deepEqual(Object.keys(followUp.requests[0].fields), ['check_id']);
  const result = await checks.execute('reader', { ...input, approval: followUp.approval });
  assert.deepEqual(calls[1], { name: 'axioms_check', arguments: { check_id: checkId } });
  assert.equal(calls.length, 2);
  assert.match(JSON.stringify(result), /checked_not_settled/);
  assert.match(JSON.stringify(result), /Test only/);
  assert.match(JSON.stringify(result), /When connected/);
  assert.match(JSON.stringify(result), /2031-01-01/);
  assert.doesNotMatch(JSON.stringify([first, again, followUp, result]), /chk_|private|example-only/);
});

test('a saved claim answer is disclosed as such, sends nothing and spends no run', async () => {
  let time = Date.parse('2026-12-20T00:00:00Z');
  let calls = 0;
  const checks = createShortlistChecks({ now: () => time, checkClaim: createClaimCheck({ check: async () => {
    calls++;
    return { status: 'graded', checkId: null, claims: [{ index: 0, text: 'Statement', state: 'verified', plainTruth: null,
      whatWouldChange: null, condition: null, qualifier: null, reason: null, reuseUntil: '2027-01-01T00:00:00Z' }] };
  } }, () => time) });
  const input = { ...scope, providers: ['claim'] };
  await checks.execute('reader', approve(checks, input));
  const original = new Date(time).toISOString();
  time += 60_000;
  const { renderPreview, renderEvidence } = await import('../src/reader/shortlist-live.js');
  for (let n = 0; n < 25; n++) {
    const preview = checks.preview('reader', input);
    assert.ok(!('error' in preview));
    assert.equal(preview.requests[0].reused, original);
    const page = renderPreview(preview);
    assert.match(page, /Nothing is sent/);
    assert.doesNotMatch(page, /Up to \d|mcp\.axioms\.ai|also connect/);
    const result = await checks.execute('reader', { ...input, approval: preview.approval });
    assert.ok(!('error' in result));
    assert.equal(result.results[0].retrievedAt, original);
    assert.match(renderEvidence(result.results[0], time), /Previous answer reused/);
  }
  assert.equal(calls, 1);
});

test('a statement not covered for want of a product record explains itself on the shortlist as on the card', async () => {
  const checks = createShortlistChecks({ checkClaim: createClaimCheck({ check: async () =>
    ({ status: 'not_covered', reason: 'record not fetched: pass product_url' }) }) });
  const result = await checks.execute('reader', approve(checks, { ...scope, providers: ['claim'] }));
  assert.ok(!('error' in result));
  const { renderEvidence } = await import('../src/reader/shortlist-live.js');
  const page = renderEvidence(result.results[0]);
  assert.match(page, /Not graded: Axioms did not read a product record for this statement\. This says nothing against it/);
  assert.doesNotMatch(page, /not covered|product_record|product_url/);
});

test('a saved claim answer is neither charged against the run allowance nor blocked by it', async () => {
  const checks = createShortlistChecks({ ...offline, checkClaim: createClaimCheck({ check: async () => ({ status: 'graded', checkId: null,
    claims: [{ index: 0, text: 'Statement', state: 'verified', plainTruth: null, whatWouldChange: null, condition: null,
      qualifier: null, reason: null, reuseUntil: '2099-01-01T00:00:00Z' }] }) }) });
  const claim = { ...scope, providers: ['claim'] };
  const search = { ...scope, providers: ['search'] };
  const run = async (input: typeof scope) => assert.ok(!('error' in await checks.execute('reader', approve(checks, input))));
  await run(claim); // Asks the provider, so it spends one of 20.
  await run(claim); // Saved, so it spends none and 19 searches remain.
  for (let n = 1; n < 20; n++) await run(search);
  assert.deepEqual(checks.preview('reader', search), { error: 'allowance_used' });
  await run(claim);
});

test('deadline returns partial results and a late claim cannot authorize a retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delayed = Promise.withResolvers<ClaimAnswer>();
  const checks = createShortlistChecks({ ...offline, timeoutMs: 30, checkClaim: createClaimCheck({ check: () => delayed.promise }) });
  const approved = approve(checks, { ...scope, providers: ['search', 'claim'] });
  const running = checks.execute('reader', approved);
  await nextTurn(); // Let the immediate search result settle before advancing the deadline.
  t.mock.timers.tick(30);
  const result = await running;
  assert.ok(!('error' in result));
  assert.deepEqual(result.results.map(r => r.status), ['ok', 'timeout']);
  delayed.resolve(pending);
  assert.deepEqual(await checks.execute('reader', approved), { error: 'expired' });
});

test('failed runs count toward the allowance and never retry or switch providers', async () => {
  let attempts = 0;
  const checks = createShortlistChecks({ ...offline, fetch: async () => {
    attempts++;
    return Response.json({ error: 'private', results: [{ url: card.retailerUrl }] });
  } });
  const input = { ...scope, providers: ['search'] };
  for (let n = 0; n < 20; n++) {
    const result = await checks.execute('reader', approve(checks, input));
    assert.ok(!('error' in result));
    assert.equal(result.results[0].status, 'unavailable');
    assert.equal(result.results[0].leads, undefined);
  }
  assert.deepEqual(checks.preview('reader', input), { error: 'allowance_used' });
  assert.equal(attempts, 20);
});

test('an approval issued before the last run cannot spend a run beyond the allowance', async () => {
  const checks = createShortlistChecks(offline);
  const input = { ...scope, providers: ['search'] };
  for (let n = 1; n < 20; n++) assert.ok(!('error' in await checks.execute('reader', approve(checks, input))));
  const [last, late] = ['reader', 'other'].map(session => {
    const preview = checks.preview(session, input);
    assert.ok(!('error' in preview));
    return { ...input, approval: preview.approval };
  });
  assert.ok(!('error' in await checks.execute('reader', last)));
  assert.deepEqual(await checks.execute('other', late), { error: 'allowance_used' });
  assert.deepEqual(checks.preview('other', input), { error: 'allowance_used' });
});

test('a matching token is spent even for a malformed approval, while a delayed token cannot cancel its successor', async () => {
  const checks = createShortlistChecks(offline);
  const input = { ...scope, providers: ['search'] };
  const previous = approve(checks, input);
  const next = approve(checks, input);
  assert.deepEqual(await checks.execute('reader', previous), { error: 'expired' });
  assert.deepEqual(await checks.execute('reader', { ...next, privateField: 'reject' }), { error: 'invalid' });
  assert.deepEqual(await checks.execute('reader', next), { error: 'expired' });
});

test('seller failures do not refresh or confirm stock from redirects, stale pages, ambiguous offers or wrong SKUs', async () => {
  const input = { ...scope, providers: ['retailers'] };
  const product = { '@type': 'Product', sku: 'MOSC0033', offers: {
    '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: 'https://schema.org/InStock',
  } };
  const out = { ...product, offers: { ...product.offers, availability: 'https://schema.org/OutOfStock' } };
  const page = (data: unknown, age = '0') => new Response('<script type="application/ld+json">' + JSON.stringify(data) + '</script>',
    { headers: { 'Content-Type': 'text/html', Age: age } });
  let reply = page(product);
  let time = 1000;
  const checks = createShortlistChecks({ now: () => time, fetch: async url => {
    if (url !== card.sourceUrl) throw new Error('private');
    time += 100;
    return reply;
  } });
  const read = async () => {
    const answer = await checks.execute('reader', approve(checks, input));
    assert.ok(!('error' in answer));
    return answer.results[1];
  };
  const first = await read();
  assert.equal(first.listing?.checkedAt, new Date(1000).toISOString());
  assert.equal(first.retrievedAt, new Date(1100).toISOString());
  const redirected = page(product);
  Object.defineProperty(redirected, 'redirected', { value: true });
  for (const response of [redirected, page([product, out]), page({ ...product, sku: 'MOSC0032' }),
    page(product, '86400'), page({ ...product, offers: { ...product.offers, priceCurrency: 'GBP' } })]) {
    reply = response;
    const result = await read();
    assert.equal(result.status, 'unavailable');
    assert.equal(result.listing, undefined);
  }
  reply = page(out);
  assert.equal((await read()).listing?.stock, 'out_of_stock');
});

test('search refuses replies with redirects, provider failures, invalid envelopes or a different storefront', async () => {
  const input = { ...nord, market: 'GB', providers: ['search'] };
  let reply = Response.json({});
  const requests: string[] = [];
  const checks = createShortlistChecks({ ...offline, fetch: async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    return reply;
  } });
  const preview = checks.preview('reader', input);
  assert.ok(!('error' in preview));
  assert.match(JSON.stringify(preview.requests), /site:www.andertons.co.uk/);
  assert.doesNotMatch(JSON.stringify(preview.requests), /guitarcenter|thomann|US/);
  const run = async (value: Response) => {
    reply = value;
    const answer = await checks.execute('reader', approve(checks, input));
    assert.ok(!('error' in answer));
    return answer.results[0];
  };
  const redirected = Response.json({ results: [] });
  Object.defineProperty(redirected, 'redirected', { value: true });
  for (const response of [redirected, Response.json({ error: true, results: [] }), Response.json({ results: {} }),
    new Response('malformed')]) assert.equal((await run(response)).status, 'unavailable');
  assert.equal((await run(new Response('', { status: 429 }))).status, 'rate_limited');
  const us = cards.find(c => c.id === nord.cardId)!;
  assert.deepEqual((await run(Response.json({ results: [{ url: us.retailerUrl }] }))).leads, []);
  assert.deepEqual(requests, Array(6).fill('https://api.perplexity.ai/search'));
});

const cameraInput = { ...scope, cardId: 'sony-a7-v', providers: ['retailers'] };
const sony = {
  '@type': 'Product', sku: 'ILCE7M5/B', name: 'Sony a7 V', mpn: 'ILCE7M5/B', brand: 'Sony',
  offers: {
    '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: 'https://schema.org/OutOfStock',
    itemCondition: 'https://schema.org/NewCondition', seller: { name: 'PROCAM', url: 'https://procam.com/' },
  },
};
const htmlPage = (data: unknown, headers = {}) =>
  new Response('<script type="application/ld+json">' + JSON.stringify(data) + '</script>',
    { headers: { 'Content-Type': 'text/html', ...headers } });

test('the oldest of HTTP Date, Age and the check bounds a sellout independently of retrieval time', async () => {
  const checked = '2026-12-19T18:00:00.000Z';
  const cached = '2026-12-19T15:00:00.000Z';
  const date = new Date(cached).toUTCString();
  const age = '10800';
  for (const [headers, observation] of [
    [{ date, age }, cached], [{ date }, cached], [{ age }, cached],
    [{ date, age: '14400' }, '2026-12-19T14:00:00.000Z'], [{ date, age: '60' }, cached],
    [{ date: 'invalid' }, null], [{ age: '1.5' }, null], [{ age: '86400' }, null],
    [{ date: 'Fri, 18 Dec 2026 18:00:00 GMT' }, null], [{}, checked],
  ] as const) {
    let time = Date.parse(checked);
    const checks = createShortlistChecks({ now: () => time, fetch: async url => {
      if (new URL(String(url)).hostname !== 'procam.com') return new Response('', { status: 503 });
      time += 500;
      return htmlPage(sony, headers);
    } });
    const result = await checks.execute('reader', approve(checks, cameraInput));
    assert.ok(!('error' in result));
    const sale = result.results[0];
    if (observation) {
      assert.equal(sale.listing?.stock, 'out_of_stock');
      assert.equal(sale.listing?.observedAt, observation, JSON.stringify(headers));
      assert.equal(sale.listing?.checkedAt, checked);
      assert.equal(sale.retrievedAt, new Date(time).toISOString());
    } else {
      assert.equal(sale.status, 'unavailable');
      assert.equal(sale.listing, undefined);
    }
  }
});

test('a matching Sony SKU cannot rescue contradictory product, condition or seller evidence', async () => {
  const offer = (fields: object) => ({ ...sony, offers: { ...sony.offers, ...fields } });
  const responses = [
    { ...sony, sku: '7084C002' }, { ...sony, mpn: '7084C002' }, { ...sony, brand: { name: 'Canon' } },
    { ...sony, name: 'Canon EOS R6 Mark III' }, { ...sony, model: 'a7 IV' }, { ...sony, name: 'Used Sony a7 V' },
    { ...sony, gtin12: '013803385540' }, { ...sony, itemCondition: 'UsedCondition' },
    offer({ itemCondition: 'https://schema.org/UsedCondition' }), offer({ itemCondition: { '@id': 'RefurbishedCondition' } }),
    offer({ itemOffered: { sku: sony.sku, mpn: '7084C002' } }), offer({ mpn: '7084C002' }),
    offer({ seller: 'Another shop' }), offer({ seller: { name: 'Another shop', url: 'https://procam.com/' } }),
    offer({ seller: { name: 'PROCAM', '@id': 'https://example.org/shop' } }),
    offer({ seller: { name: 'PROCAM', url: 'https://procam.com.example.org/' } }),
    offer({ url: 'https://example.org/product' }), offer({ priceCurrency: 'EUR' }),
    offer({ url: 'https://procam.com/products/canon-eos-r6-mark-iii-mirrorless-camera' }),
    offer({ itemOffered: { sku: sony.sku, offers: { seller: 'Another shop' } } }),
    { ...sony, name: 'Sony A7 V Spare Parts Only' }, { ...sony, name: 'Sony A7 V for repair' },
    { ...sony, name: 'Sony A7 V (Grey Market)' }, { ...sony, name: 'Sony A7 V rental' },
    { ...sony, name: 'Canon Sony a7 V' }, { ...sony, name: 'Sony a7 V 7084C002' },
    [sony, offer({ seller: { name: 'Another shop' } })],
    [sony, offer({ availability: 'https://schema.org/InStock' })],
    { ...sony, offers: [sony.offers, sony.offers] },
  ];
  for (const data of responses) {
    const checks = createShortlistChecks({ fetch: async url => new URL(String(url)).hostname === 'procam.com'
      ? htmlPage(data) : htmlPage({ '@type': 'Product', sku: '32317', offers: {
        '@type': 'Offer', priceCurrency: 'USD', availability: 'https://schema.org/InStock', price: 123,
      } }) });
    const answer = await checks.execute('reader', approve(checks, cameraInput));
    assert.ok(!('error' in answer));
    assert.equal(answer.results[0].status, 'unavailable', JSON.stringify(data));
    assert.equal(answer.results[0].listing, undefined);
    assert.equal(answer.results[1].listing?.stock, 'in_stock');
  }
});

test('a duplicate condition key must not silently erase the original condition', async () => {
  const encoded = JSON.stringify(sony).replace('"itemCondition":', '"itemCondition":"UsedCondition","itemCondition":');
  const checks = createShortlistChecks({ fetch: async () => new Response(
    '<script type="application/ld+json">' + encoded + '</script>', { headers: { 'Content-Type': 'text/html' } },
  ) });
  const answer = await checks.execute('reader', approve(checks, cameraInput));
  assert.ok(!('error' in answer));
  assert.ok(answer.results.every(result => result.status === 'unavailable'));
});

test('contradictory identity also rules out a microdata stock change', async () => {
  const base = '<meta itemprop="sku" content="634971"><meta itemprop="price" content="100">' +
    '<meta itemprop="priceCurrency" content="EUR"><link itemprop="availability" href="https://schema.org/OutOfStock">';
  for (const qualifiers of ['', '<meta itemprop="mpn" content="7084C002">',
    '<link itemprop="itemCondition" href="https://schema.org/UsedCondition">', '<meta itemprop="seller" content="Other">']) {
    const checks = createShortlistChecks({ fetch: async () => new Response(base + qualifiers, { headers: { 'Content-Type': 'text/html' } }) });
    const answer = await checks.execute('reader', approve(checks, { ...nord, market: 'DE', providers: ['retailers'] }));
    assert.ok(!('error' in answer));
    assert.equal(answer.results[0].status, qualifiers ? 'unavailable' : 'ok');
  }
});

test('a delivery sellout must cover this channel and the whole interval from observation to retrieval', async () => {
  const now = Date.parse('2026-12-19T18:00:00Z');
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  async function read(fields: object, age = 0) {
    const checks = createShortlistChecks({ now: () => now, fetch: async url =>
      new URL(String(url)).hostname === 'procam.com'
        ? htmlPage({ ...sony, offers: { ...sony.offers, ...fields } }, { age: String(age) })
        : new Response('', { status: 503 }) });
    const answer = await checks.execute('reader', approve(checks, cameraInput));
    assert.ok(!('error' in answer));
    return answer.results[0];
  }
  const delivery = { availableDeliveryMethod: 'https://schema.org/ParcelService',
    validFrom: at(-400), availabilityStarts: at(-30), availabilityEnds: at(30), validThrough: at(400) };
  assert.equal((await read(delivery, 60)).listing?.stock, 'out_of_stock');
  for (const change of [
    { availableDeliveryMethod: 'https://schema.org/OnSitePickup' },
    { availableDeliveryMethod: [{ '@id': 'https://schema.org/OnSitePickup' }] },
    { availableAtOrFrom: { name: 'Another location' } }, { eligibleRegion: 'CA' },
    { shippingDetails: { doesNotShip: true } }, { validForMemberTier: 'Partner' },
    { availabilityEnds: at(-400) }, { validThrough: at(-400) }, { availabilityStarts: at(1) },
    { validFrom: at(1) }, { validThrough: at(0) }, { availabilityEnds: 'unknown' },
    { availabilityStarts: '2026-12-19T10:00:00' },
  ]) {
    const sale = await read({ ...delivery, ...change });
    assert.equal(sale.status, 'unavailable', JSON.stringify(change));
    assert.equal(sale.listing, undefined);
  }
  assert.equal((await read(delivery, 3600)).status, 'unavailable');
});

test('a pickup-only or expired microdata offer cannot suspend delivery', async () => {
  const now = Date.parse('2026-12-19T18:00:00Z');
  const base = '<meta itemprop="sku" content="634971"><meta itemprop="price" content="100">' +
    '<meta itemprop="priceCurrency" content="EUR"><link itemprop="availability" href="https://schema.org/OutOfStock">';
  for (const qualifier of ['<link itemprop="availableDeliveryMethod" href="https://schema.org/OnSitePickup">',
    '<time itemprop="validThrough" datetime="2026-12-19T17:00:00Z"></time>']) {
    const checks = createShortlistChecks({ now: () => now, fetch: async () =>
      new Response(base + qualifier, { headers: { 'Content-Type': 'text/html' } }) });
    const answer = await checks.execute('reader', approve(checks, { ...nord, market: 'DE', providers: ['retailers'] }));
    assert.ok(!('error' in answer));
    assert.equal(answer.results[0].status, 'unavailable');
  }
});

test('a matching seller SKU cannot turn an older generation, accessory, rental or grey-market unit into a sellout', async () => {
  const input = { ...cameraInput, cardId: 'scarlett-solo' };
  async function stock(name: string) {
    const product = { '@type': 'Product', sku: 'MOSC0032', name,
      offers: { '@type': 'Offer', priceCurrency: 'USD', availability: 'https://schema.org/OutOfStock', price: 120 } };
    const checks = createShortlistChecks({ fetch: async () => htmlPage(product) });
    const answer = await checks.execute('reader', approve(checks, input));
    assert.ok(!('error' in answer));
    return answer.results[1].listing?.stock;
  }
  for (const generation of ['Gen4', '4th Gen', 'Fourth Generation', '(4th Generation)']) {
    assert.equal(await stock('Focusrite Scarlett Solo ' + generation), 'out_of_stock');
  }
  for (const name of [
    'Focusrite Scarlett Solo Gen3', 'Focusrite Scarlett Solo Third Generation', 'Focusrite Scarlett Solo Gen III',
    'Focusrite Scarlett Solo Gen. 3', 'Focusrite Scarlett Solo Second-Generation', 'Focusrite Scarlett Solo Gen4 / Gen3',
    'Replacement case for Focusrite Scarlett Solo', 'USB cable for Scarlett Solo', 'Scarlett Solo stand',
    'Scarlett Solo Parts Only', 'Scarlett Solo (non-working)', 'Scarlett Solo rental', 'Scarlett Solo Gray Market', 'Scarlett Solo 4th Gen (Import)',
  ]) assert.equal(await stock(name), undefined, name);
});

test('a page that loaded without a stock statement is never reported like one that failed to load', async () => {
  const { renderEvidence } = await import('../src/reader/shortlist-live.js');
  const offer = (fields: object) => ({ ...sony, offers: { ...sony.offers, availability: undefined, ...fields } });
  for (const [reply, page, message] of [
    [() => new Response('', { status: 503 }), 'not_loaded', /Could not get a current copy of the seller page/],
    // A page can state a status that is neither: the wording must stay true of it.
    ...[undefined, 'https://schema.org/PreOrder', 'https://schema.org/BackOrder', 'https://schema.org/LimitedAvailability',
      'https://schema.org/OnlineOnly', 'InStock'].map(availability => [() => htmlPage(offer({ availability })), 'not_stated',
      /loaded, but gave no in-stock or sold-out status this check can read/] as const),
    [() => htmlPage(offer({ itemCondition: 'UsedCondition' })), 'unconfirmed', /loaded, but stock could not be confirmed/],
  ] as const) {
    const checks = createShortlistChecks({ fetch: async url => new URL(String(url)).hostname === 'procam.com'
      ? reply() : new Response('', { status: 503 }) });
    const answer = await checks.execute('reader', approve(checks, cameraInput));
    assert.ok(!('error' in answer));
    const [sale] = answer.results;
    assert.deepEqual([sale.status, sale.page, sale.listing], ['unavailable', page, undefined]);
    const shown = renderEvidence(sale);
    assert.match(shown, message);
    assert.doesNotMatch(shown, /unavailable/i);
  }
});
