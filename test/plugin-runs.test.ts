import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Pool } from 'pg';
import { createRuns, SavedRun } from '../src/plugin/runs.ts';
import { createReview } from '../src/plugin/review.ts';
import manifest from '../package.json' with { type: 'json' };
import { decide, summarize } from '../src/plugin/decision.ts';
import { createStore } from '../src/plugin/store.ts';
import { createAllowance, sweepAllowance } from '../src/plugin/allowance.ts';
import { createClaims } from '../src/plugin/claims.ts';
import { discoveryItem, PluginError, publicOperation, publicSource } from '../src/plugin/contract.ts';
import type { Actor, OperationSpec, Plan, RunDependencies, RunResult, Sessions, Store, Workspace } from '../src/plugin/ports.ts';

// Example data. Every provider send is intercepted, including SDK setup and cleanup.
const actor: Actor = { tenant: 'example', subject: 'example', grantVersion: 1, clientId: 'app',
  host: 'claude', scopes: ['commerce:read', 'commerce:preview', 'commerce:compare'] };
const input = { item: { name: 'MacBook Pro', market: 'US', condition: 'new' }, sources: { search: true } } as const;
const start = Date.parse('2026-12-21T12:00:00Z');
const search: OperationSpec = { key: 'search', provider: 'perplexity', action: 'search', method: 'POST',
  url: 'https://api.perplexity.ai/search', fields: { query: 'MacBook Pro new', country: 'US' },
  available: true, cap: 1, remaining: null, reason: null };
const truth = 'https://mcp.axioms.ai/mcp';
const deals = truth + '/deals';
const daily = { perplexity: 1, seller: 2, ecb: 1, axioms: 10, simplycodes: 20 };
const limits = { daily, setup: [
  { provider: 'axioms', initialize: 1, initialized: 1, stream: 1, discovery: 0, cleanup: 1 },
  { provider: 'simplycodes', initialize: 1, initialized: 1, stream: 1, discovery: 10, cleanup: 1 },
] } as const;
const credentials = { perplexity: 'example-search', axioms: 'example-claims' };
const available = { available: true, reason: null };
const origin = 'https://commerce.example';
const policy = { revision: 'one', promotions: ['claude'], merchants: ['example.com'] } as const;
const auth = { Authorization: 'Bearer ' + credentials.perplexity, 'Content-Type': 'application/json' };
const post = { method: 'POST', body: JSON.stringify(search.fields), headers: auth, redirect: 'error' } as const;

function fixture() {
  let time = start, active = true, cancelled = false, revision = 'one', calls = 0;
  let stored: Plan, runId: string | undefined, result: RunResult | undefined;
  const workspace: Workspace = { expiresAt: start + 1_800_000, runs: [], comparisons: [] };
  const reservations = new Set<string>();
  const store: Store = {
    async put(_actor, plan) {
      stored = JSON.parse(JSON.stringify(plan));
      return { version: 1, previewId: plan.previewId, reviewUrl: plan.reviewUrl,
        expiresAt: new Date(plan.expiresAt).toISOString(), item: plan.item, summary: 'Example data',
        operations: plan.operations.map(publicOperation), setup: [...plan.limits.setup] };
    },
    async inspect() { return structuredClone(stored); },
    async activate() {
      if (runId) return { winner: false, runId };
      runId = randomUUID();
      return { winner: true, runId };
    },
    async reserve(_owner, _run, key) {
      if (!active || reservations.has(key)) return false;
      reservations.add(key);
      return true;
    },
    async finish(_actor, _run, output) {
      // Like the ledger, refuse a late write for a revoked grant.
      if (!active) throw new PluginError('not_found');
      result = output;
      workspace.runs.push({ ...output, runId: runId!, previewId: stored.previewId, item: stored.item, input: stored.input });
    },
    async status() {
      return { version: 1, previewId: stored.previewId, runId, state: result?.state ?? (runId ? 'running' : cancelled ? 'cancelled' : 'awaiting_approval'),
        summary: result?.summary ?? 'Example data', sources: result?.sources.map(publicSource) ?? [] };
    },
    async workspace() { return structuredClone(workspace); },
    async save(_actor, comparison) { workspace.comparisons.push(comparison); },
    async disconnect() { active = false; },
    async owner() { return actor; }, async sweep() {}, async cancel() { cancelled = true; },
  };
  const identity = { active: async () => active };
  const links = { capabilities: async () => ({ revision, perplexity: available, axioms: available, simplycodes: available }),
    open: async () => credentials };
  const deps: RunDependencies = {
    store, identity, links, id: randomUUID, origin, policy: { ...policy }, now: () => time, limits: structuredClone(limits),
    allowance: createAllowance(store, { fetch: async () => { calls++; return Response.json({}); }, identity, links }),
    market: {
      plan: i => i.sources.search ? [search] : [],
      async read(p, io) {
        if (!p.input.sources.search) return [];
        await io.fetch(search.url!, post);
        return [{ key: 'search', status: 'ok', observedAt: new Date(time).toISOString(), limitations: [],
          evidence: ['one', 'two'].map(title => ({
            kind: 'lead', title, source: 'Example data', observedAt: new Date(time).toISOString(),
            condition: 'new', stock: 'unknown', match: 'unresolved', priceCents: null, currency: null,
            destination: null, limitations: [], nextCheck: 'Check with seller.', basis: 'unknown',
          })) }];
      },
    },
    claims: { plan: () => [], read: async () => [] },
    decide: (_w, i) => ({ version: 1, baseline: i.selections[0], decision: 'incomplete', summary: 'Example data',
      reasons: ['lead'], relation: 'unresolved', exclusions: [], sources: [], topUnknown: null, nextCheck: 'Check seller.' }),
    summarize: (w, comparisonId, at) => ({ ...deps.decide(w, w.comparisons[0].input, at), comparisonId,
      summary: 'Example data ' + w.runs.length }),
  };
  return { deps, workspace, store, calls: () => calls, change: () => { revision = 'two'; },
    advance: (ms: number) => { time += ms; }, plan: () => stored, api: createRuns(deps) };
}

test('read a consumed preview', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const before = await f.api.research(actor, { previewId });
  const { version } = await f.api.inspect(actor, previewId);
  assert.equal(before.state, 'awaiting_approval');
  const sentBeforeClick = f.calls();
  assert.equal(sentBeforeClick, 0);
  const restarted = createRuns(f.deps);
  await Promise.all([f.api, restarted].map(api => api.confirm(actor, previewId, version)));
  const callsAfterApproval = f.calls();
  assert.equal(callsAfterApproval, 1);
  const answer = await restarted.research(actor, { previewId });
  assert.equal(answer.state, 'complete');
  for (let i = 0; i < 10; i++) assert.deepEqual(await f.api.research(actor, { previewId }), answer);
  const callsAfterTenReads = f.calls();
  assert.equal(callsAfterTenReads, callsAfterApproval);
  await assert.rejects(restarted.inspect(actor, previewId), { code: 'conflict' });
  assert.deepEqual(await restarted.confirm(actor, previewId, version), answer);
  const restartedAttempts = f.calls();
  assert.equal(restartedAttempts, 1);
  const selections = answer.sources[0].evidence.map(e => ({ runId: answer.runId!, optionId: e.optionId! }));
  assert.notEqual(selections[0].optionId, selections[1].optionId);
  const { comparisonId } = await restarted.compare(actor, { selections });
  assert.equal((await restarted.brief(actor, { comparisonId })).summary, 'Example data 1');
  f.workspace.runs.push({ ...f.workspace.runs[0], runId: randomUUID() });
  assert.equal((await restarted.brief(actor, { comparisonId })).summary, 'Example data 2');
  await assert.rejects(restarted.compare(actor, { selections: [selections[0], { ...selections[1], runId: randomUUID() }] }));
});

test('changed policy, fields, grants, version, scope, link or maximum cannot use the original approval', async () => {
  for (const change of ['policy', 'fields', 'scopes', 'version', 'link', 'daily', 'expired', 'client']) {
    const f = fixture();
    const { previewId } = await f.api.preview(actor, input);
    const { version } = f.plan();
    if (change === 'policy') f.deps.policy.revision = 'two';
    if (change === 'fields') f.deps.market.plan = () => [{ ...search, fields: { query: 'another query' } }];
    if (change === 'link') f.change();
    if (change === 'daily') f.deps.limits = { ...limits, daily: { ...daily, seller: 3 } };
    if (change === 'expired') f.advance(120_000);
    const owner = change === 'scopes' ? { ...actor, scopes: [] } : change === 'client' ? { ...actor, clientId: 'other' } : actor;
    await assert.rejects(f.api.confirm(owner, previewId, change === 'version' ? 'changed' : version));
    assert.equal(f.calls(), 0);
  }
  const f = fixture();
  await assert.rejects(f.api.preview({ ...actor, scopes: ['commerce:read'] }, input), { code: 'forbidden' });
});

test('no dispatch after rotation during reservation or late write after disconnect', async () => {
  for (const late of [true, false]) {
    const f = fixture();
    const { previewId } = await f.api.preview(actor, input);
    if (!late) f.store.reserve = async () => { f.change(); return true; };
    else f.deps.market.read = async (plan, io) => {
      await io.fetch(search.url!, post);
      await f.store.disconnect(actor);
      return [];
    };
    await f.api.confirm(actor, previewId, f.plan().version).catch(() => {});
    assert.equal(f.calls(), Number(late));
    if (late) assert.equal(f.workspace.runs.length, 0);
  }
});

test('timeout after dispatch is terminal, preserve useful independent evidence', async () => {
  const f = fixture();
  const op = { ...search, key: 'guidance', provider: 'axioms', action: 'guidance', url: truth, fields: { category: 'laptops' } } as const;
  f.deps.claims.plan = () => [op];
  f.deps.claims.read = async () => { throw new DOMException('Example data', 'TimeoutError'); };
  const { previewId } = await f.api.preview(actor, { ...input, sources: { search: true, truth: { kind: 'guidance', category: 'laptops' } } });
  const answer = await f.api.confirm(actor, previewId, f.plan().version);
  assert.equal(answer.state, 'partial');
  assert.deepEqual(answer.sources.map(s => s.status), ['ok', 'timeout']);
  assert.equal(f.calls(), 1);
});

function pendingClaim() {
  const f = fixture();
  const pending = { optionId: randomUUID(), checkId: randomUUID(), readyAt: start + 10_000 };
  const ref = { runId: randomUUID(), optionId: pending.optionId };
  const prior = { item: input.item, sources: { truth: { kind: 'claim', attribute: 'memory', value: '8GB' } } } as const;
  f.workspace.runs.push({ runId: ref.runId, previewId: randomUUID(), state: 'unavailable', summary: 'Example data',
    item: discoveryItem(prior.item), input: prior, sources: [{ key: 'claim', status: 'pending', pending,
      observedAt: new Date(start).toISOString(), limitations: [], evidence: [{
        kind: 'claim', optionId: pending.optionId, source: 'Example data', destination: null,
        observedAt: new Date(start).toISOString(), match: 'unresolved', condition: 'unspecified', stock: 'unknown',
        priceCents: null, currency: null, basis: 'unknown', limitations: [], nextCheck: 'Wait.',
      }] }] });
  const follow = { item: input.item, sources: { truth: { kind: 'follow_up', ref } } } as const;
  f.deps.claims.plan = (_actor, value) => [{
    ...search, key: 'follow_up', action: 'follow_up', provider: 'axioms', url: truth,
    fields: { ref: value.sources.truth?.kind === 'follow_up' ? value.sources.truth.ref : ref },
  }];
  const revisions = new Map([[f.workspace.runs[0].previewId, 'one']]);
  const inspect = f.store.inspect;
  f.store.inspect = async (owner, previewId) => {
    const run = f.workspace.runs.find(row => row.previewId === previewId);
    if (!run) return inspect(owner, previewId);
    return {
      actor, previewId, item: run.item, input: run.input, linkRevision: revisions.get(previewId)!,
      version: 'original', expiresAt: start + 120_000, reviewUrl: origin + '/review/' + previewId,
      limits, policyRevision: policy.revision, operations: [],
    };
  };
  function successor() {
    const second = structuredClone(f.workspace.runs[0]);
    second.previewId = randomUUID();
    second.runId = randomUUID();
    second.input = follow;
    second.sources[0].key = 'follow_up';
    second.sources[0].pending!.optionId = second.sources[0].evidence[0].optionId = randomUUID();
    f.workspace.runs.push(second);
    revisions.set(second.previewId, 'one');
    const nextRef = { runId: second.runId, optionId: second.sources[0].pending!.optionId };
    const next = { item: input.item, sources: { truth: { kind: 'follow_up', ref: nextRef } } } as const;
    return { second, next };
  }
  return { f, prior, pending, follow, successor, revisions };
}

test('relinking blocks pending handles from any previous provider binding in the chain', async () => {
  const { f, follow, successor, revisions } = pendingClaim();
  f.advance(10_000);
  f.change();
  await assert.rejects(f.api.preview(actor, follow), { code: 'conflict' });
  const { second, next } = successor();
  revisions.set(second.previewId, 'two');
  await assert.rejects(f.api.preview(actor, next), { code: 'conflict' });
  assert.equal(f.calls(), 0);
});

test('only the latest pending result permits a follow-up, including at confirmation', async () => {
  const { f, follow, successor } = pendingClaim();
  f.advance(10_000);
  const old = await f.api.preview(actor, follow);
  const { second, next } = successor();
  second.sources[0].pending!.readyAt = start + 30_000;
  await assert.rejects(f.api.preview(actor, follow), { code: 'not_found' });
  await assert.rejects(f.api.confirm(actor, old.previewId, f.plan().version), { code: 'not_found' });
  await assert.rejects(f.api.preview(actor, next), { code: 'pending' });
  f.advance(20_000);
  await f.api.preview(actor, next);
  const completed = structuredClone(second);
  completed.previewId = randomUUID();
  completed.runId = randomUUID();
  completed.input = next;
  completed.state = 'complete';
  completed.sources[0].status = 'ok';
  delete completed.sources[0].pending;
  f.workspace.runs.unshift(completed);
  await assert.rejects(f.api.preview(actor, follow), { code: 'not_found' });
  await assert.rejects(f.api.preview(actor, next), { code: 'not_found' });
  assert.equal(f.calls(), 0);
});

test('follow-up resolves only the ready private handle for the same item and workspace', async () => {
  const { f, follow, prior, pending, successor } = pendingClaim();
  await assert.rejects(f.api.preview(actor, follow), { code: 'pending' });
  f.advance(1_700_000);
  await assert.rejects(f.api.preview(actor, { ...follow, item: { ...input.item, market: 'JP' } }));
  const preview = await f.api.preview(actor, follow);
  assert.equal(Date.parse(preview.expiresAt), f.workspace.expiresAt);
  assert.deepEqual(f.plan().followUp, pending);
  assert.equal(f.plan().expectedClaim, 'MacBook Pro has 8GB of memory.');
  assert.ok(!JSON.stringify(preview).includes(pending.checkId));
  const { second, next } = successor();
  await f.api.preview(actor, next);
  assert.equal(f.plan().expectedClaim, 'MacBook Pro has 8GB of memory.');
  second.sources[0].pending!.checkId = 'different';
  await assert.rejects(f.api.preview(actor, next), { code: 'not_found' });
  second.sources[0].pending!.checkId = pending.checkId;
  second.input = next;
  await assert.rejects(f.api.preview(actor, next), { code: 'not_found' });
  second.input = follow;
  f.workspace.runs[0].input = { ...prior, item: { ...prior.item, name: 'Other' } };
  await assert.rejects(f.api.preview(actor, next), { code: 'not_found' });
  f.workspace.runs.shift();
  await assert.rejects(f.api.preview(actor, next), { code: 'not_found' });
  assert.equal(f.calls(), 0);
});

test('only exact approved business requests leave the guard, denial and timeout never retry', async () => {
  const f = fixture();
  await f.api.preview(actor, input);
  let sent = 0;
  const io = createAllowance(f.store, { fetch: async () => {
    sent++;
    throw new DOMException('Example data', 'TimeoutError');
  }}).authorize(actor, randomUUID(), f.plan(), credentials);
  assert.equal(io.credential('axioms'), undefined);
  await assert.rejects(io.fetch(search.url! + '?extra', post));
  for (const patch of [{ method: 'GET' }, { body: '{}' }, { headers: { ...auth, cookie: 'example' } },
    { headers: { ...auth, Authorization: 'Bearer another' } }, { redirect: 'follow' as const }]) {
    await assert.rejects(io.fetch(search.url!, { ...post, ...patch }));
  }
  assert.equal(sent, 0);
  await assert.rejects(io.fetch(search.url!, post), { name: 'TimeoutError' });
  await assert.rejects(io.fetch(search.url!, post));
  assert.equal(sent, 1);
});

test('guard meters exact MCP setup, advertised pages, lookup then verification and one cleanup', async () => {
  const f = fixture();
  const merchant = { domain: 'example.com', verify: true };
  const lookup = 'axioms_resolve_checkout', verify = 'get_merchant_verification';
  const first = { ...search, key: 'merchant', provider: 'simplycodes', action: 'merchant', url: deals,
    fields: { merchant: merchant.domain, limit: 3 } } as const;
  f.deps.claims.plan = () => [first, { ...first, action: 'verification', key: 'verification', fields: { merchant: merchant.domain } }];
  await f.api.preview(actor, { ...input, sources: { merchant } });
  const session = randomUUID(), protocol = '2025-06-18';
  const keys: string[] = [];
  f.store.reserve = async (_owner, _id, key) => { keys.push(key); return true; };
  const io = createAllowance(f.store, { fetch: async (_target, init) => {
    if (init?.method === 'GET') return new Response(null, { status: 405 });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const { id, method } = JSON.parse(String(init?.body));
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = id === 0 ? { protocolVersion: protocol }
      : id === 1 ? { tools: [{ name: lookup }], nextCursor: 'next' }
      : id === 3 ? { tools: [{ name: verify }] } : { content: [] };
    return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'mcp-session-id': session } });
  }}).authorize(actor, randomUUID(), f.plan(), credentials);
  const send = (method: string, id?: number, params?: object) => {
    const http = ['GET', 'DELETE'].includes(method) ? method : 'POST';
    return io.fetch(deals, { method: http, redirect: 'error',
      headers: { Authorization: 'Bearer ' + credentials.axioms,
        ...(http === 'POST' && { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }),
        ...(http === 'GET' && { accept: 'text/event-stream' }),
        ...(id !== 0 && { 'mcp-session-id': session, 'mcp-protocol-version': protocol }) },
      ...(http === 'POST' && { body: JSON.stringify({ method, id, params, jsonrpc: '2.0' }) }) });
  };
  const setup = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'productai-commerce', version: manifest.version } };
  await assert.rejects(send('initialize', 0, { ...setup, extra: true }));
  await assert.rejects(send('initialize', 0, { ...setup, clientInfo: { ...setup.clientInfo, version: 'wrong' } }));
  await send('initialize', 0, setup);
  await assert.rejects(send('initialize', 0, setup));
  await send('notifications/initialized');
  await send('GET');
  await assert.rejects(send('GET'));
  await send('tools/list', 1);
  await assert.rejects(send('tools/list', 2, { cursor: 'changed' }));
  await assert.rejects(send('tools/call', 2, { name: verify, arguments: { merchant: merchant.domain } }));
  await assert.rejects(send('tools/call', 2, { name: lookup, arguments: { ...first.fields, limit: 4 } }));
  await send('tools/call', 2, { name: lookup, arguments: first.fields });
  await send('tools/list', 3, { cursor: 'next' });
  await send('tools/call', 4, { name: verify, arguments: { merchant: merchant.domain } });
  await send('DELETE');
  await assert.rejects(send('DELETE'));
  assert.deepEqual(keys, ['setup:simplycodes:initialize:1', 'setup:simplycodes:initialized:1',
    'setup:simplycodes:stream:1', 'setup:simplycodes:discovery:1', 'merchant',
    'setup:simplycodes:discovery:2', 'verification', 'setup:simplycodes:cleanup:1']);
});

if (process.env.TEST_DATABASE_URL) {
  test('daily caps and rate holds span clients and replicas on loopback PostgreSQL', async t => {
    const url = URL.parse(process.env.TEST_DATABASE_URL!);
    assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1' &&
      !url.search && !url.hash && url.username && /^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url.pathname));
    const schema = 'allowance_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ host: '127.0.0.1', port: Number(url.port || 5432), database: url.pathname.slice(1),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), ssl: false,
      options: '-c search_path=' + schema });
    t.after(async () => {
      try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await pool.end(); }
    });
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query(await readFile(new URL('../src/plugin/sql/004-allowance.sql', import.meta.url), 'utf8'));
    const f = fixture();
    await f.api.preview(actor, input);
    f.store.reserve = async (_owner, _runId, _key, debit) => {
      const tx = await pool.connect();
      try {
        await tx.query('BEGIN');
        const granted = await debit(tx);
        await tx.query(granted ? 'COMMIT' : 'ROLLBACK');
        return granted;
      } catch (e) { await tx.query('ROLLBACK'); throw e; }
      finally { tx.release(); }
    };
    let attempts = 0;
    const send = async (clientId: string, max = 1) => {
      const owner = { ...actor, clientId };
      const plan = { ...f.plan(), actor: owner, limits: { ...limits, daily: { ...daily, perplexity: max } } };
      const io = createAllowance(f.store, { pool, now: f.deps.now, fetch: async () => {
        attempts++;
        if (attempts === 4) {
          // Replica A sent immediately before UTC midnight. Maintenance ran before its 429 arrived.
          f.advance(1);
          await sweepAllowance(pool, f.deps.now);
        }
        return [2, 4].includes(attempts) ? new Response(null, { status: 429, headers: { 'retry-after': '90' } }) : Response.json({});
      }}).authorize(owner, randomUUID(), plan, credentials);
      return io.fetch(search.url!, post);
    };
    const answers = await Promise.allSettled([send('app'), send('another')]);
    assert.equal(attempts, 1);
    assert.equal(answers.filter(a => a.status === 'fulfilled').length, 1);
    f.advance(86_400_000);
    assert.equal((await send('app', 5)).status, 429);
    f.advance(89_999);
    assert.equal((await send('another', 5)).status, 429);
    assert.equal(attempts, 2);
    f.advance(1);
    assert.equal((await send('another', 5)).status, 200);
    await sweepAllowance(pool, f.deps.now);
    assert.equal((await pool.query('SELECT 1 FROM plugin_allowance')).rowCount, 1);
    f.advance(86_400_000);
    await sweepAllowance(pool, f.deps.now);
    assert.equal((await pool.query('SELECT 1 FROM plugin_allowance')).rowCount, 0);
    f.advance(86_400_000 - f.deps.now() % 86_400_000 - 1);
    assert.equal((await send('app')).status, 429);
    assert.equal((await send('another')).status, 429);
    assert.equal(attempts, 4);
    f.advance(90_000);
    assert.equal((await send('another')).status, 200);
    assert.equal(attempts, 5);
  });
}


test('zero remaining and unauthorized merchant checks never open a transport', async () => {
  const f = fixture();
  f.deps.market.plan = () => [{ ...search, remaining: 0 }];
  f.deps.claims.plan = () => [{ ...search, key: 'merchant', provider: 'simplycodes', action: 'merchant',
    url: deals, fields: { merchant: 'example.com', limit: 3 } }];
  const gemini = { ...actor, host: 'gemini' as const };
  const preview = await f.api.preview(gemini, { ...input, sources: { search: true, merchant: { domain: 'example.com', verify: false } } });
  assert.deepEqual(preview.operations.map(op => op.cap), [0, 0]);
  const result = await f.api.confirm(gemini, preview.previewId, f.plan().version);
  assert.deepEqual(result.sources.map(s => s.status), ['limit_reached', 'disabled']);
  assert.equal(f.calls(), 0);
});

test('a lapsed access check after the provider answered keeps the evidence but never returns it', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const { active } = f.deps.identity;
  let live = true;
  f.deps.identity.active = async owner => live && active(owner);
  const read = f.deps.market.read;
  f.deps.market.read = async (plan, io) => {
    const rows = await read(plan, io);
    live = false;
    return rows;
  };
  await assert.rejects(f.api.confirm(actor, previewId, f.plan().version),
    error => error instanceof SavedRun && error.code === 'unauthorized');
  await assert.rejects(f.api.research(actor, { previewId }), { code: 'unauthorized' });
  live = true;
  const answer = await f.api.research(actor, { previewId });
  assert.equal(answer.state, 'complete');
  assert.equal(answer.sources[0].evidence.length, 2);
  assert.equal(f.calls(), 1);
});

test('the review window reports the deadline a new run would inherit', async () => {
  const f = fixture();
  assert.deepEqual(await f.api.workspace(actor), { expiresAt: start + 1_800_000, open: true });
  f.advance(1_560_000);
  assert.equal((await f.api.workspace(actor))?.open, true);
  f.advance(1);
  assert.equal((await f.api.workspace(actor))?.open, false);
  f.advance(240_000);
  assert.equal(await f.api.workspace(actor), null);
});

test('do not send when the workspace ended during the final authorization check', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  f.store.reserve = async () => {
    f.store.status = async () => ({ previewId, state: 'expired', version: 1, sources: [], summary: 'Example data' });
    return true;
  };
  await f.api.confirm(actor, previewId, f.plan().version).catch(() => {});
  assert.equal(f.calls(), 0);
});

test('a planner cannot add an unrequested operation to an approval', async () => {
  const f = fixture();
  f.deps.claims.plan = () => [{ ...search, provider: 'axioms', url: truth, action: 'claim', key: 'claim',
    fields: { claim: 'Example data' } }];
  await assert.rejects(f.api.preview(actor, input), { code: 'conflict' });
});

test('preview uses only verified local actor and capability snapshots', async () => {
  const f = fixture();
  f.deps.identity.active = async () => { throw new Error('Unexpected issuer call'); };
  f.deps.links.open = async () => { throw new Error('Unexpected credential read'); };
  const preview = await f.api.preview(actor, input);
  assert.equal(preview.operations[0].remaining, null);
  assert.equal(f.calls(), 0);
});

test('cancelled and expired reviews never display an actionable plan', async () => {
  for (const cancel of [true, false]) {
    const f = fixture();
    const { previewId } = await f.api.preview(actor, input);
    const { version } = await f.api.inspect(actor, previewId);
    if (cancel) {
      await f.api.cancel(actor, previewId);
      assert.equal((await f.api.confirm(actor, previewId, version)).state, 'cancelled');
    } else f.advance(120_000);
    await assert.rejects(f.api.inspect(actor, previewId), { code: cancel ? 'conflict' : 'expired' });
    assert.equal(f.calls(), 0);
  }
});

test('policy changes hide stored offers and verification on every read, including previous comparisons', async () => {
  const f = fixture();
  const merchant = { domain: 'example.com', verify: true };
  const lookup = { ...search, key: 'merchant', provider: 'simplycodes', action: 'merchant', url: deals,
    fields: { merchant: merchant.domain, limit: 3 } } as const;
  f.deps.claims.plan = () => [lookup, { ...lookup, action: 'verification', key: 'verification', fields: { merchant: merchant.domain } }];
  const observedAt = new Date(start).toISOString();
  f.deps.claims.read = async () => ['merchant', 'verification'].map(key => ({
    key, status: 'ok', observedAt, limitations: ['Offer marker'],
    evidence: [{ kind: 'store', source: 'SimplyCodes', merchant: merchant.domain, observedAt,
      match: 'unresolved', condition: 'unspecified', stock: 'unknown', priceCents: null, currency: null,
      destination: 'https://example.com/offer-marker', limitations: [], nextCheck: 'Check offer.', basis: 'unknown',
      store: { merchant: merchant.domain, attribution: 'SimplyCodes', scope: 'Store', commission: 'Example data',
        testedAt: null, evidenceAt: null } }],
  }));
  const deps = { ...f.deps, decide, summarize };
  const api = createRuns(deps);
  const { previewId } = await api.preview(actor, { ...input, sources: { search: true, merchant } });
  const version = f.plan().version;
  const original = await api.confirm(actor, previewId, version);
  const refs = original.sources.flatMap(s => s.evidence.map(e => ({ runId: original.runId!, optionId: e.optionId! })));
  assert.equal(refs.length, 4);
  const selections = [refs[0], refs[2]];
  const { comparisonId } = await api.compare(actor, { selections });
  assert.match(JSON.stringify(await api.brief(actor, { comparisonId })), /offer-marker/);
  const before = f.calls();
  for (const removed of [{ promotions: [] }, { merchants: [] }]) {
    const restarted = createRuns({ ...deps, policy: { ...policy, ...removed } });
    for (const row of [await restarted.research(actor, { previewId }), await restarted.confirm(actor, previewId, version)]) {
      assert.doesNotMatch(JSON.stringify(row), /offer.marker|SimplyCodes/i);
      assert.deepEqual(row.sources[0], original.sources[0]);
      assert.equal(row.state, 'partial');
    }
    for (const ref of refs.slice(2)) {
      await assert.rejects(restarted.compare(actor, { selections: [refs[0], ref] }), { code: 'not_found' });
    }
    await assert.rejects(restarted.brief(actor, { comparisonId }), { code: 'not_found' });
    assert.equal((await restarted.compare(actor, { selections: refs.slice(0, 2) })).sources.length, 2);
  }
  assert.equal(f.calls(), before);
});

test('a link rotated while the final status read is paused prevents dispatch', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const paused = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const status = f.store.status;
  f.store.reserve = async () => {
    f.store.status = async (...args) => {
      const row = await status(...args);
      paused.resolve();
      await resume.promise;
      return row;
    };
    return true;
  };
  const approval = f.api.confirm(actor, previewId, f.plan().version);
  await paused.promise;
  f.change();
  resume.resolve();
  await approval;
  assert.equal(f.calls(), 0);
});

test('after the issuer check a failed atomic dispatch check cannot fall back to separate reads', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const order: string[] = [];
  f.store.reserve = async () => {
    f.deps.identity.active = async () => { order.push('issuer'); return true; };
    return true;
  };
  Object.assign(f.deps.links, {
    assertDispatch: async () => { order.push('dispatch'); throw new Error('Rotated'); },
  });
  await f.api.confirm(actor, previewId, f.plan().version);
  assert.deepEqual(order.slice(0, 2), ['issuer', 'dispatch']);
  assert.equal(f.calls(), 0);
});

test('PostgreSQL issues a single preview deadline even if the application clock is ahead', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const { deps: { pool }, close } = await pluginFixture();
  t.after(close);
  const f = fixture();
  const store = createStore(pool);
  const dbTime = async () => Number((await pool.query('SELECT floor(extract(epoch FROM clock_timestamp()) * 1000) AS ms')).rows[0].ms);
  const before = await dbTime();
  const api = createRuns({ ...f.deps, store, now: () => before + 180_000 });
  const preview = await api.preview(actor, input);
  const approved = await api.inspect(actor, preview.previewId);
  const row = (await pool.query('SELECT expires_at, plan FROM plugin_previews')).rows[0];
  assert.ok(approved.expiresAt >= before + 120_000 && approved.expiresAt <= await dbTime() + 120_000);
  assert.equal(Date.parse(preview.expiresAt), Number(row.expires_at));
  assert.deepEqual(approved, row.plan);
  assert.equal(approved.expiresAt, Number(row.expires_at));
  assert.equal(f.calls(), 0);
});

test('a permitted merchant failure stays visible only while the original merchant is permitted', async () => {
  const f = fixture();
  const merchant = { domain: 'example.com', verify: false };
  f.deps.claims.plan = () => [{ ...search, key: 'merchant', provider: 'simplycodes', action: 'merchant', url: deals,
    fields: { merchant: merchant.domain, limit: 3 } }];
  f.deps.claims.read = async () => [{ key: 'merchant', status: 'rate_limited', observedAt: null,
    limitations: ['Offer marker'], evidence: [] }];
  const { previewId } = await f.api.preview(actor, { ...input, sources: { merchant } });
  await f.api.confirm(actor, previewId, f.plan().version);
  assert.equal((await f.api.research(actor, { previewId })).sources[0].status, 'rate_limited');
  const restarted = createRuns({ ...f.deps, policy: { ...policy, merchants: ['other.example'] } });
  const row = await restarted.research(actor, { previewId });
  assert.doesNotMatch(JSON.stringify(row), /Offer marker/);
  assert.equal(row.sources[0].status, 'disabled');
  assert.equal(f.calls(), 0);
});

test('confirm starts no run once every available source has used its daily limit', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  f.deps.allowance.spent = async () => ['perplexity'];
  await assert.rejects(f.api.confirm(actor, previewId, f.plan().version), { code: 'rate_limited' });
  assert.equal((await f.api.research(actor, { previewId })).state, 'awaiting_approval');
  assert.equal(f.calls(), 0);
});

test('a second submit reports the run the first one started, not a limit that stopped nothing', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const { version } = f.plan();
  let other: Promise<unknown> | undefined;
  // The other submit starts the run and takes the last request before this one reads the ledger.
  f.deps.allowance.spent = async () => {
    if (!other) {
      other = Promise.resolve();
      await (other = f.api.confirm(actor, previewId, version));
    }
    return f.calls() ? ['perplexity'] : [];
  };
  assert.equal((await f.api.confirm(actor, previewId, version)).state, 'complete');
  await other;
  assert.equal(f.calls(), 1);
});

test('results that a disconnect deleted are not reported as saved', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  const { finish, status } = f.store;
  let deleted = false;
  f.store.finish = async (...args) => {
    await finish(...args);
    // A disconnect from another tab lands before the access check. The real store then finds nothing.
    deleted = true;
    f.deps.identity.active = async () => false;
  };
  f.store.status = async (...args) => {
    if (deleted) throw new PluginError('not_found');
    return status(...args);
  };
  await assert.rejects(f.api.confirm(actor, previewId, f.plan().version),
    error => error instanceof PluginError && !(error instanceof SavedRun) && error.code === 'unauthorized');
});

test('the review page shows what the run service reads from the ledger', async () => {
  const f = fixture();
  const { previewId } = await f.api.preview(actor, input);
  f.deps.allowance.spent = async () => ['perplexity'];
  const sessions = { async reviewer() { return actor; }, async csrf() { return 'token'; } } as unknown as Sessions;
  const html = await (await createReview(sessions, f.api, f.deps.now)(new Request(origin + '/review/' + previewId))).text();
  assert.match(html, /Daily limit reached/);
  assert.doesNotMatch(html, /value="confirm"/);
});

if (process.env.TEST_DATABASE_URL) test('the ledger reports which sources cannot run again today', async t => {
  const url = URL.parse(process.env.TEST_DATABASE_URL!);
  assert.ok(url && url.hostname === '127.0.0.1' && /^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url.pathname));
  const schema = 'spent_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: url.href, options: '-c search_path=' + schema });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await pool.end(); }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.query(await readFile(new URL('../src/plugin/sql/004-allowance.sql', import.meta.url), 'utf8'));
  const f = fixture();
  await f.api.preview(actor, input);
  f.store.reserve = async (_owner, _run, _key, debit) => {
    const tx = await pool.connect();
    try { return await debit(tx); } finally { tx.release(); }
  };
  const claim: OperationSpec = { ...search, key: 'claim', provider: 'axioms', action: 'claim', url: truth };
  const plan: Plan = { ...f.plan(), operations: [search, claim],
    limits: { ...limits, daily: { ...daily, perplexity: 1, axioms: 3 } } };
  const allowance = createAllowance(f.store, { pool, now: f.deps.now, fetch: async () => Response.json({}) });
  // A claim needs three setup requests before the call, so three requests cannot finish one.
  assert.deepEqual(await allowance.spent!(actor, plan), ['axioms']);
  await allowance.authorize(actor, randomUUID(), plan, credentials).fetch(search.url!, post);
  assert.deepEqual(await allowance.spent!(actor, plan), ['perplexity', 'axioms']);
  assert.deepEqual(await allowance.spent!({ ...actor, subject: 'other' }, plan), ['axioms']);
  f.advance(86_400_000);
  assert.deepEqual(await allowance.spent!(actor, plan), ['axioms']);
});

// Real claim adapter and ledger. The advice and the dispatch must agree on what one check costs.
if (process.env.TEST_DATABASE_URL) test('a session opens only when the day has room to reach the check', async t => {
  const url = URL.parse(process.env.TEST_DATABASE_URL!);
  assert.ok(url && url.hostname === '127.0.0.1' && /^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url.pathname));
  const schema = 'cost_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: url.href, options: '-c search_path=' + schema });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await pool.end(); }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.query(await readFile(new URL('../src/plugin/sql/004-allowance.sql', import.meta.url), 'utf8'));
  const claims = createClaims(policy, () => start);
  for (const [provider, sources, cost] of [
    ['axioms', { truth: { kind: 'guidance', category: 'laptops' } }, 4],
    ['simplycodes', { merchant: { domain: 'example.com', verify: false } }, 5],
  ] as const) {
    // Room left today, from an empty ledger and from one already in use.
    for (const [used, room] of [[0, cost - 1], [0, cost], [2, cost - 1], [2, cost]]) {
      const f = fixture();
      f.deps.claims = claims;
      await f.api.preview(actor, { ...input, sources });
      f.store.reserve = async (_owner, _run, _key, debit) => {
        const tx = await pool.connect();
        try { return await debit(tx); } finally { tx.release(); }
      };
      await pool.query('DELETE FROM plugin_allowance');
      if (used) await pool.query(`INSERT INTO plugin_allowance (account_hash, provider, usage_day, used)
        VALUES (sha256($1::bytea), $2, $3, $4)`,
      [Buffer.from(JSON.stringify([actor.tenant, actor.subject])), provider, Math.floor(start / 86_400_000), used]);
      const plan: Plan = { ...f.plan(), limits: { ...limits, daily: { ...daily, [provider]: used + room } } };
      const sent: string[] = [];
      const allowance = createAllowance(f.store, { pool, now: f.deps.now, fetch: async (_target, init) => {
        if (init?.method !== 'POST') {
          sent.push(init!.method!);
          return new Response(null, { status: init?.method === 'GET' ? 405 : 204 });
        }
        const { id, method } = JSON.parse(String(init.body));
        sent.push(method);
        if (method === 'notifications/initialized') return new Response(null, { status: 202 });
        const result = method === 'initialize' ? { protocolVersion: '2025-06-18',
          serverInfo: { name: 'Example data', version: '1' }, capabilities: { tools: {} } }
          : method === 'tools/list' ? { tools: [{ name: 'axioms_resolve_checkout', inputSchema: { type: 'object' } }] }
          : { content: [], isError: true };
        return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'mcp-session-id': 'example-session' } });
      } });
      const label = provider + ' used ' + used + ' room ' + room;
      assert.deepEqual(await allowance.spent!(actor, plan), room < cost ? [provider] : [], label);
      const [row] = await claims.read(plan, allowance.authorize(actor, randomUUID(), plan, credentials));
      if (room < cost) {
        assert.deepEqual(sent, [], label);
        assert.equal((await pool.query('SELECT coalesce(sum(used), 0)::int AS n FROM plugin_allowance')).rows[0].n, used, label);
      } else assert.ok(sent.includes('tools/call'), label + ' ' + sent.join(',') + ' ' + row.status);
    }
  }
});
