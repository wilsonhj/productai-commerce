import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import manifest from '../package.json' with { type: 'json' };
import { inputSchemas, outputSchemas, PluginError, scopes, type ErrorCode } from '../src/plugin/contract.ts';
import { createMcp } from '../src/plugin/mcp.ts';

// Example data. Only loopback traffic, with an offline issuer and Commerce API.
const previewId = 'example_preview_01';
const comparisonId = 'example_comparison_01';
const first = { runId: 'example_run_0001', optionId: 'example_option_01' };
const second = { runId: 'example_run_0002', optionId: 'example_option_02' };
const item = { name: 'Sony a7 V body only', market: 'US', condition: 'new' };
const observedAt = '2026-12-21T12:00:00Z';
const base = { version: 1, summary: 'Example data' };
const preview = { ...base, previewId, reviewUrl: 'https://commerce.example/review/' + previewId,
  item: { ...item, currency: 'USD' }, expiresAt: '2026-12-21T12:02:00Z', setup: [], operations: [{
    provider: 'seller', action: 'seller', method: 'GET', url: 'https://seller.example/us', fields: {},
    cap: 1, available: true, remaining: null, reason: null,
  }] };
const evidence = { kind: 'seller', source: 'Example data', destination: 'https://seller.example/us',
  observedAt, optionId: first.optionId, match: 'match', condition: 'new', stock: 'in_stock',
  priceCents: 300000, currency: 'USD', basis: 'listed', limitations: ['Tax unknown'], nextCheck: 'Check tax.' };
const research = { ...base, previewId, runId: first.runId, state: 'partial', sources: [
  { key: 'seller:1', status: 'ok', observedAt, limitations: [], evidence: [evidence] },
  { key: 'seller:2', status: 'refused', observedAt, limitations: ['Seller refused access'], evidence: [] },
] };
const decision = { ...base, comparisonId, baseline: first, decision: 'incomplete', relation: 'unresolved',
  reasons: ['Missing import fees'], exclusions: [], topUnknown: 'Duty', nextCheck: 'Ask for duty.',
  sources: [
    { ref: first, item: preview.item, evidence },
    { ref: second, item: { ...item, market: 'JP', currency: 'JPY' }, evidence: { ...evidence,
      destination: 'https://seller.example/jp', optionId: second.optionId, priceCents: 40000000, currency: 'JPY' } },
  ],
  estimate: { state: 'pending', currency: 'USD', charges: {}, rate: null, local: null, imported: null,
    fee: null, difference: null, missing: ['Duty', 'Shipping'], invalid: [] } };
const inputs = { preview: { item, sources: { sellers: true } }, research: { previewId },
  compare: { selections: [first, second], estimate: {} }, brief: { comparisonId } };
const results = { preview, research, compare: decision, brief: { ...decision, summary: 'Example data. Check duty.' } };
const challenge = 'Bearer resource_metadata="https://commerce.example/.well-known/oauth-protected-resource/mcp", scope="commerce:preview commerce:compare commerce:read"';
const actor = { subject: 'example', tenant: 'example', clientId: 'one', host: 'chatgpt',
  scopes: Object.values(scopes), grantVersion: 1 };
const authorization = 'Bearer ' + crypto.randomUUID();
const other = 'Bearer ' + crypto.randomUUID();

async function fixture(t, overrides = {}) {
  const calls = [];
  const owner = { ...actor };
  const api = Object.fromEntries(Object.keys(inputs).map(key => [key, async (owner, input) => {
    calls.push({ key, owner, input });
    if (owner.clientId !== actor.clientId) throw new PluginError('not_found');
    return results[key];
  }]));
  const handle = createMcp({ ...api, ...overrides }, {
    async authenticate(request) {
      const value = request.headers.get('authorization');
      if (value === authorization) return { ...owner };
      if (value === other) return { ...actor, clientId: 'two' };
      throw new PluginError('unauthorized');
    },
    challenge: () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } }),
  });
  const server = createServer(async (req, res) => {
    const body = await Array.fromAsync(req);
    const response = await handle(new Request(new URL(req.url, 'https://commerce.example'), {
      method: req.method, headers: req.headers, body: body.length ? Buffer.concat(body) : undefined,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server[Symbol.asyncDispose]());
  const url = new URL('http://127.0.0.1:' + server.address().port + '/mcp');
  async function connect(value = authorization) {
    const client = new Client({ name: 'example', version: '1' });
    const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: value } } });
    await client.connect(transport);
    t.after(() => client.close());
    assert.equal(transport.sessionId, undefined);
    return client;
  }
  const post = (message, headers = {}) => fetch(url, { method: 'POST', headers: { authorization,
    accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify(message) });
  return { connect, post, url, calls, owner };
}

const call = (client, key, args = inputs[key]) => client.callTool({ name: 'commerce_' + key, arguments: args });
function errorResult(reply, code) {
  assert.equal(reply.isError, true);
  assert.equal(reply.structuredContent, undefined);
  const body = JSON.parse(reply.content[0].text);
  assert.equal(body.error, code);
  assert.ok(body.summary);
  assert.doesNotMatch(JSON.stringify(reply), /private-marker/);
}

test('text and structured evidence agree', async t => {
  const { connect, calls } = await fixture(t);
  const client = await connect();
  const { tools } = await client.listTools();
  const names = tools.map(tool => tool.name);
  assert.deepEqual(names.sort(), ['commerce_brief', 'commerce_compare', 'commerce_preview', 'commerce_research']);
  for (const tool of tools) {
    const key = tool.name.slice('commerce_'.length);
    const read = ['research', 'brief'].includes(key);
    assert.ok(tool.title && tool.description);
    assert.deepEqual(tool.annotations, { readOnlyHint: read, destructiveHint: false,
      idempotentHint: read, openWorldHint: false });
    assert.deepEqual(tool._meta.securitySchemes, [{ type: 'oauth2', scopes: [scopes[key]] }]);
    assert.deepEqual(tool.inputSchema, z.toJSONSchema(inputSchemas[key]));
    assert.deepEqual(tool.outputSchema, z.toJSONSchema(outputSchemas[key]));
    const reply = await call(client, key);
    assert.equal(reply.content.length, 1);
    assert.equal(reply.content[0].type, 'text');
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    assert.deepEqual(JSON.parse(reply.content[0].text), results[key]);
    assert.deepEqual(calls.at(-1), { key, owner: actor, input: inputs[key] });
  }
  assert.equal(calls.length, 4);
});

test('cancellation stays data and repeated reads do not retry the preview', async t => {
  const cancelled = { ...base, previewId, state: 'cancelled', sources: [] };
  const { connect, calls } = await fixture(t, { research: async () => cancelled });
  const client = await connect();
  for (let i = 0; i < 2; i++) {
    const reply = await call(client, 'research');
    assert.deepEqual(JSON.parse(reply.content[0].text), cancelled);
    assert.deepEqual(reply.structuredContent, cancelled);
  }
  assert.equal(calls.length, 0);
});

test('wire negotiation, challenge on every method, Origin and protocol rejection', async t => {
  const { url, post, calls } = await fixture(t);
  const list = { id: 1, jsonrpc: '2.0', method: 'tools/list' };
  for (const method of ['GET', 'POST', 'DELETE']) {
    const response = await fetch(url, { method });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), challenge);
  }
  assert.equal((await fetch(url, { headers: { authorization } })).status, 405);
  for (const origin of ['https://hostile.example', 'null', '']) {
    assert.equal((await post(list, { origin })).status, 403);
  }
  for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25', 'unsupported']) {
    const response = await post({ ...list, method: 'initialize', params: { protocolVersion, capabilities: {},
      clientInfo: { name: 'example', version: '1' } } }, { origin: 'https://commerce.example' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('mcp-session-id'), null);
    const { result } = await response.json();
    assert.deepEqual(result.serverInfo, { name: 'productai-commerce', version: manifest.version });
    assert.equal(result.protocolVersion, protocolVersion === 'unsupported' ? '2025-11-25' : protocolVersion);
    const headers = { 'mcp-protocol-version': result.protocolVersion };
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, headers)).status, 202);
    assert.equal((await post(list, headers)).status, 200);
  }
  assert.equal((await post(list, { 'mcp-protocol-version': 'unsupported' })).status, 400);
  assert.equal((await post(list, { authorization: '' })).status, 401);
  assert.equal(calls.length, 0);
});

test('strict tool dispatch and exact scopes prevent unapproved calls', async t => {
  const { connect, calls, owner } = await fixture(t);
  const client = await connect();
  for (const name of ['commerce_approve', 'commerce_checkout', 'constructor', 'preview']) {
    await assert.rejects(client.callTool({ name, arguments: inputs.preview }), { code: -32602 });
  }
  for (const extra of [{ actor }, { approved: true }, { token: 'private-marker' }, { sources: {} }]) {
    errorResult(await call(client, 'preview', { ...inputs.preview, ...extra }), 'invalid_input');
  }
  errorResult(await call(client, 'compare', { selections: [first, first] }), 'invalid_input');
  assert.equal(calls.length, 0);
  for (const key of Object.keys(inputs)) {
    owner.scopes = actor.scopes.filter(scope => scope !== scopes[key]);
    const denied = await call(client, key);
    errorResult(denied, 'forbidden');
    const [hint] = denied._meta['mcp/www_authenticate'];
    assert.ok(hint.includes('error="insufficient_scope"') && hint.includes('scope="' + scopes[key] + '"'));
    assert.equal(calls.length, 0);
    owner.scopes = [scopes[key]];
    assert.deepEqual((await call(client, key)).structuredContent, results[key]);
    assert.equal(calls.pop().key, key);
  }
});

test('stateless concurrent clients cannot replay a preview under another registration', async t => {
  const { connect, calls } = await fixture(t);
  const [a, b] = await Promise.all([connect(), connect(other)]);
  const replies = await Promise.all(Array.from({ length: 8 }, (_, i) => call(i % 2 ? a : b, 'research')));
  for (const [i, reply] of replies.entries()) {
    if (i % 2) assert.deepEqual(reply.structuredContent, research);
    else errorResult(reply, 'not_found');
  }
  assert.equal(calls.filter(c => c.owner.clientId === 'two').length, 4);
  assert.equal(calls.length, 8);
});

test('tool failures preserve typed errors and never echo invalid output or internal exceptions', async t => {
  const { connect } = await fixture(t, {
    preview: async () => ({ ...preview, credential: 'private-marker' }),
    research: async () => { throw new Error('private-marker'); },
    compare: async () => { throw new PluginError('pending'); },
    brief: async () => { throw new PluginError('expired'); },
  });
  const client = await connect();
  await client.listTools();
  for (const [key, code] of Object.entries({ preview: 'invalid_output', research: 'unavailable',
    compare: 'pending', brief: 'expired' })) errorResult(await call(client, key), code);
});

test('one bounded message per POST and no hidden tool argument keys', async t => {
  const { post, calls } = await fixture(t);
  const params = { name: 'commerce_preview', arguments: inputs.preview };
  const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params };
  assert.equal((await post({ ...request, padding: 'x'.repeat(65536) })).status, 413);
  const hidden = { ...inputs.preview, ['__proto__']: { approved: true } };
  assert.equal((await post({ ...request, params: { ...params, arguments: hidden } })).status, 400);
  assert.equal((await post([request, { ...request, id: 2 }])).status, 400);
  assert.equal(calls.length, 0);
});

test('a grant lost during tool execution returns a safe relinking hint', async t => {
  const { connect } = await fixture(t, { research: async () => { throw new PluginError('unauthorized'); } });
  const reply = await call(await connect(), 'research');
  errorResult(reply, 'unauthorized');
  assert.match(reply._meta['mcp/www_authenticate'][0], /error="invalid_token"/);
});

test('duplicate RPC and nested product or merchant keys fail before dispatch', async t => {
  const { post, calls } = await fixture(t);
  const valid = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'commerce_preview', arguments: inputs.preview } });
  const ambiguous = [
    valid.replace('"method"', '"method":"tools/list","method"'),
    valid.replace('"market"', '"market":"JP","market"'),
    valid.replace('"market"', String.raw`"mar\u006bet":"JP","market"`),
    valid.replace('"sellers":true', String.raw`"merchant":{"domain":"one.example","verify":false},
      "merch\u0061nt":{"domain":"two.example","verify":true}`),
    valid.replace('"arguments"', String.raw`"_meta":{"\u005f_proto__":true},"arguments"`),
  ];
  const statuses = await Promise.all(ambiguous.map(async body => (await post(body)).status));
  assert.equal(calls.length, 0);
  assert.deepEqual(statuses, ambiguous.map(() => 400));
});

test('MCP refuses a changed market, selected product or cost in a well-formed response', async t => {
  const { connect } = await fixture(t);
  const client = await connect();
  await client.listTools();
  errorResult(await call(client, 'preview', { ...inputs.preview, item: { ...item, market: 'JP' } }), 'invalid_output');
  errorResult(await call(client, 'compare', {
    selections: [first, { ...second, optionId: 'example_option_03' }], estimate: {},
  }), 'invalid_output');
  errorResult(await call(client, 'compare', {
    selections: [first, second], estimate: { localShipping: 5000 },
  }), 'invalid_output');
});

test('Gemini gets platform codes for terminal failures and actionable text for correctable input', async t => {
  let error: ErrorCode = 'invalid_input';
  const { connect, owner } = await fixture(t, {
    research: async () => { throw new PluginError(error); },
  });
  owner.host = 'gemini';
  const client = await connect();
  errorResult(await call(client, 'research'), 'invalid_input');
  for (const [reason, code] of Object.entries({
    rate_limited: -32300, forbidden: -32302, unauthorized: -32302, invalid_output: -32400, unavailable: -32502,
  })) {
    error = reason as ErrorCode;
    await assert.rejects(call(client, 'research'), { code });
  }
  owner.scopes = [];
  await assert.rejects(call(client, 'preview'), { code: -32302 });
});
