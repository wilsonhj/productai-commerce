import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createCommerceClient } from '../src/plugin/sdk.ts';
import { createRest } from '../src/plugin/rest.ts';
import { PluginError, type Brief, type PluginApi, type Preview, type Research } from '../src/plugin/contract.ts';
import type { Actor } from '../src/plugin/ports.ts';

// Example data. Only the HTTP boundary is exercised, entirely in process.
const origin = 'https://commerce.example';
const actor: Actor = { tenant: 'example', subject: 'example', clientId: 'example', host: 'rest',
  grantVersion: 1, scopes: ['commerce:preview', 'commerce:read', 'commerce:compare'] };
const access = randomUUID();
const token = async () => access;
const challenge = 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/v1"';
const identity = {
  async authenticate(request: Request) {
    if (request.headers.get('authorization') !== 'Bearer ' + access) throw new PluginError('unauthorized');
    return actor;
  },
  challenge: () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } }),
};
const input = { item: { name: 'Sony a7 V body only', condition: 'new', market: 'US' }, sources: { sellers: true } } as const;
const base = { version: 1, summary: 'Example data' } as const;
const previewId = 'example_preview_01';
const runId = 'example_research_01';
const comparisonId = 'example_comparison_01';
const selections = [{ runId, optionId: 'example_option_01' }, { runId, optionId: 'example_option_02' }];
const preview: Preview = { ...base, previewId, reviewUrl: origin + '/review/' + previewId,
  item: { ...input.item, currency: 'USD' }, expiresAt: '2026-12-21T12:02:00Z', setup: [],
  operations: [{ provider: 'seller', action: 'seller', method: 'GET', url: 'https://store.example/item',
    fields: {}, cap: 1, available: true, remaining: null, reason: null }] };
const research: Research = { ...base, previewId, runId, state: 'partial', sources: [
  { key: 'seller', status: 'refused', observedAt: '2026-12-21T12:00:00Z', evidence: [], limitations: ['Blocked'] },
] };
const decision: Brief = { ...base, comparisonId, baseline: selections[0], relation: 'unresolved',
  decision: 'incomplete', reasons: ['Shipping unknown'], exclusions: [], sources: [],
  topUnknown: 'Shipping', nextCheck: 'Ask the seller.' };
const api: PluginApi = {
  preview: async () => preview, research: async () => research,
  compare: async () => decision, brief: async () => decision,
};

function post(path = '/v1/briefs', body = JSON.stringify({ comparisonId }), type = 'application/json') {
  return new Request(origin + path, { method: 'POST', headers: {
    authorization: 'Bearer ' + access, 'content-type': type,
  }, body });
}

test('SDK mirrors REST', async () => {
  const received: unknown[] = [];
  const rest = createRest({ ...api,
    async compare(owner, value) { received.push(owner, value); return decision; },
    async brief(_, value) {
      if (value.comparisonId !== comparisonId) throw new PluginError('expired');
      return decision;
    },
  }, identity);
  const calls: string[] = [];
  let tokens = 0;
  const sdk = createCommerceClient(new URL(origin), async () => { tokens++; return access; }, async (url, init) => {
    const request = new Request(url, init);
    calls.push(request.url);
    return rest(request);
  });
  assert.deepEqual(await sdk.preview(input), preview);
  assert.deepEqual(await sdk.research({ previewId }), research);
  assert.deepEqual(await sdk.compare({ selections }), decision);
  assert.deepEqual(received, [actor, { selections }]);
  const response = await rest(post());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const restBrief = await response.json();
  const sdkBrief = await sdk.brief({ comparisonId });
  assert.deepEqual(sdkBrief, restBrief);
  assert.deepEqual(sdkBrief, decision);
  assert.deepEqual(calls, ['/v1/previews', '/v1/research', '/v1/comparisons', '/v1/briefs'].map(path => origin + path));
  await assert.rejects(sdk.brief({ comparisonId: comparisonId + '_expired' }), error => {
    assert.ok(error instanceof PluginError);
    assert.equal(error.code, 'expired');
    assert.equal(error.status, 410);
    return true;
  });
  const retries = calls.length - 5;
  assert.equal(retries, 0);
  assert.equal(tokens, 5);
});

test('every research state is data, even when a preview expired or a run is pending', async () => {
  for (const state of ['awaiting_approval', 'cancelled', 'expired', 'running', 'partial', 'complete', 'unavailable'] as const) {
    const result = { ...base, previewId, state, sources: [],
      ...(['running', 'partial', 'complete'].includes(state) ? { runId } : {}) };
    const rest = createRest({ ...api, research: async () => result }, identity);
    const sdk = createCommerceClient(new URL(origin), token, (url, init) => rest(new Request(url, init)));
    assert.deepEqual(await sdk.research({ previewId }), result);
  }
});

test('REST rejects unknown routes, wrong methods, queries, forbidden fields and malformed bodies before dispatch', async () => {
  let count = 0;
  const rest = createRest({ ...api, async brief() { count++; return decision; } }, identity);
  for (const request of [post('/v1/confirm'), post('/v1/briefs/'), new Request(origin + '/v1/briefs')]) {
    assert.equal((await rest(request)).status, 404);
  }
  for (const request of [post('/v1/briefs?extra'), post(undefined, '{'), post(undefined, undefined, 'text/plain'),
    ...['actor', 'token', 'approved', 'providerKey'].map(key => post(undefined, JSON.stringify({ comparisonId, [key]: 'private' })))]) {
    const response = await rest(request);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_input' });
  }
  assert.equal(count, 0);
});

test('missing access gets a Bearer challenge and a wrong client or insufficient scope cannot read', async () => {
  const request = post();
  request.headers.delete('authorization');
  const response = await createRest(api, identity)(request);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), challenge);
  assert.deepEqual(await response.json(), { error: 'unauthorized' });
  for (const wrong of [{ ...actor, host: 'claude' as const }, { ...actor, scopes: ['commerce:preview'] as const }]) {
    const rest = createRest(api, { ...identity, authenticate: async () => wrong });
    assert.equal((await rest(post())).status, 403);
  }
});

test('REST and SDK expose only the shared status and code for failures', async () => {
  for (const [code, status] of Object.entries({
    invalid_input: 400, unauthorized: 401, forbidden: 403, not_found: 404, pending: 409, conflict: 409,
    expired: 410, rate_limited: 429, invalid_output: 502, unavailable: 503,
  }) as [PluginError['code'], number][]) {
    const rest = createRest({ ...api, async brief() {
      if (code === 'unavailable') throw new Error('private');
      throw Object.assign(new PluginError(code), { message: 'private' });
    } }, identity);
    const response = await rest(post());
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: code });
    const sdk = createCommerceClient(new URL(origin), token, (url, init) => rest(new Request(url, init)));
    await assert.rejects(sdk.brief({ comparisonId }), { code, status, message: code });
  }
});

test('malformed output and a different review origin are rejected on both boundaries', async () => {
  for (const value of [{ ...preview, private: true }, { ...preview, version: 2 },
    { ...preview, reviewUrl: 'https://other.example/review/' + previewId }]) {
    const rest = createRest({ ...api, preview: async () => value as Preview }, identity);
    const response = await rest(post('/v1/previews', JSON.stringify(input)));
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'invalid_output' });
    const sdk = createCommerceClient(new URL(origin), token, async () => Response.json(value));
    await assert.rejects(sdk.preview(input), { code: 'invalid_output' });
  }
});

test('SDK validates before requesting credentials, pins the origin and blocks redirects', async () => {
  for (const url of ['http://commerce.example', 'https://local@commerce.example', origin + '/path',
    origin + '?query', origin + '#fragment', 'https://127.0.0.1', 'https://host.local']) {
    assert.throws(() => createCommerceClient(new URL(url), token), { code: 'invalid_input' });
  }
  const mutable = new URL(origin);
  const sent: Request[] = [];
  let tokens = 0;
  const sdk = createCommerceClient(mutable, async () => { tokens++; return access; }, async (url, init) => {
    sent.push(new Request(url, init));
    return Response.redirect('https://other.example/', 307);
  });
  mutable.hostname = 'other.example';
  const bad = { comparisonId, approved: true };
  await assert.rejects(sdk.brief(bad), { code: 'invalid_input' });
  assert.equal(tokens, 0);
  await assert.rejects(sdk.brief({ comparisonId }), { code: 'invalid_output' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, origin + '/v1/briefs');
  assert.equal(sent[0].redirect, 'error');
  assert.equal(sent[0].credentials, 'omit');
});

test('SDK discards untrusted errors, bodies and transport diagnostics', async () => {
  for (const response of [new Response('private'), Response.json({ ...decision, comparisonId: comparisonId + '2' }),
    Response.json({ error: 'private' }, { status: 400 }), Response.json({ error: 'expired' }, { status: 401 }),
    Response.json({ error: 'expired', body: 'private' }, { status: 410 })]) {
    const sdk = createCommerceClient(new URL(origin), token, async () => response);
    await assert.rejects(sdk.brief({ comparisonId }), { code: 'invalid_output', message: 'invalid_output' });
  }
  const failure = async (): Promise<never> => { throw new Error('private'); };
  const sdk = createCommerceClient(new URL(origin), token, failure);
  await assert.rejects(sdk.brief({ comparisonId }), { code: 'unavailable', message: 'unavailable' });
  for (const callback of [failure, async () => '', async () => 'bad\nheader']) {
    let calls = 0;
    const client = createCommerceClient(new URL(origin), callback, async () => { calls++; return Response.json(decision); });
    await assert.rejects(client.brief({ comparisonId }), { code: 'unauthorized', message: 'unauthorized' });
    assert.equal(calls, 0);
  }
});

test('offline example displays the private review first and retrieves once only on request', async () => {
  const { runExample } = await import('../examples/plugin.ts');
  const rest = createRest(api, identity);
  const events: string[] = [];
  for (const requested of [false, true]) {
    events.length = 0;
    const result = await runExample(new URL(origin), token, async plan => {
      assert.deepEqual(plan, preview);
      events.push('ask');
      return requested;
    }, (url, init) => {
      const request = new Request(url, init);
      events.push(new URL(request.url).pathname);
      return rest(request);
    });
    assert.deepEqual(events, requested ? ['/v1/previews', 'ask', '/v1/research'] : ['/v1/previews', 'ask']);
    assert.deepEqual(result, requested ? research : undefined);
  }
  const output = execFileSync(process.execPath, ['examples/plugin.ts'], { encoding: 'utf8' });
  assert.match(output, /Example data/);
  assert.doesNotMatch(output, /\/review\/|https:|Bearer/);
});

test('OpenAPI describes all protected POST operations and both kinds of conflict', () => {
  const doc = JSON.parse(readFileSync(new URL('../docs/plugin/openapi.json', import.meta.url), 'utf8'));
  assert.match(doc.openapi, /^3\.1\./);
  assert.equal(doc.components.securitySchemes.commerce.scheme, 'bearer');
  assert.equal(Object.keys(doc.paths).length, 4);
  for (const [path, operation] of Object.entries({
    previews: 'preview', research: 'research', comparisons: 'compare', briefs: 'brief',
  })) {
    const { post } = doc.paths['/v1/' + path];
    assert.equal(post.operationId, 'commerce_' + operation);
    assert.deepEqual(post.security, [{ commerce: [] }]);
    assert.equal(post.requestBody.required, true);
    assert.ok(post.responses[200].content['application/json']);
    const conflict = post.responses[409].$ref.split('/').pop();
    const schema = doc.components.responses[conflict].content['application/json'].schema;
    assert.deepEqual(schema.properties.error.enum, ['pending', 'conflict']);
  }
});

test('SDK and REST reject a substituted product, research reference or comparison baseline', async () => {
  const wrong: PluginApi = { ...api,
    preview: async () => ({ ...preview, item: { ...preview.item, market: 'JP', currency: 'JPY' } }),
    research: async () => ({ ...research, previewId: previewId + '2' }),
    compare: async () => ({ ...decision, baseline: selections[1] }),
  };
  const rest = createRest(wrong, identity);
  for (const [path, body] of Object.entries({ previews: input, research: { previewId }, comparisons: { selections } })) {
    const response = await rest(post('/v1/' + path, JSON.stringify(body)));
    assert.equal(response.status, 502);
  }
  const fake = (body: unknown) => createCommerceClient(new URL(origin), token, async () => Response.json(body));
  await assert.rejects(fake(await wrong.preview(actor, input)).preview(input), { code: 'invalid_output' });
  await assert.rejects(fake(await wrong.research(actor, { previewId })).research({ previewId }), { code: 'invalid_output' });
  await assert.rejects(fake(await wrong.compare(actor, { selections })).compare({ selections }), { code: 'invalid_output' });
});
