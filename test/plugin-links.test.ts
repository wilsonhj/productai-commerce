import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { calculatePKCECodeChallenge } from 'openid-client';
import { Pool } from 'pg';
import { createLinks, sweepLinks } from '../src/plugin/links.ts';
import { createVault } from '../src/plugin/vault.ts';
import { PluginError } from '../src/plugin/contract.ts';
import type { Actor, LinkConfig, Plan, Secret, Vault } from '../src/plugin/ports.ts';

// Example data. Disposable in-memory credentials and offline transports only.
const random = () => randomBytes(32).toString('hex');
const origin = 'https://commerce.example';
const settings = origin + '/settings/providers';
const issuer = 'https://provider.example';
const callback = settings + '/callback';
const alice: Actor = {
  tenant: 'pilot', subject: 'alice', clientId: 'chat', grantVersion: 1,
  host: 'claude', scopes: ['commerce:preview', 'commerce:read'],
};
const database = process.env.TEST_DATABASE_URL;
const integration = { skip: !database && 'requires loopback TEST_DATABASE_URL' };

async function fixture(t: TestContext, publicClient = false) {
  const providerIssuer = publicClient ? issuer + '/api/auth' : issuer;
  const url = new URL(database!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.search);
  const schema = 'links_' + randomBytes(10).toString('hex');
  const pool = new Pool({ connectionString: database, options: '-c search_path=' + schema });
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  });
  for (const file of ['002-sessions', '003-links']) {
    await pool.query(await readFile(new URL('../src/plugin/sql/' + file + '.sql', import.meta.url), 'utf8'));
  }
  const state = {
    actor: alice, csrf: random(), time: Date.now(), connected: true, purged: false, reads: 0,
    cleanupFails: false, authCalls: 0, code: random(), challenge: '', scopes: 'truth store',
    methods: publicClient ? ['none'] : undefined, metadata: {} as Record<string, unknown>,
    requested: '', refreshed: '', expiredRefresh: false, refresh: random(), access: random(), offline: false, omitScope: false, afterRead: async () => {},
  };
  async function grant(a: Actor) {
    await pool.query(`INSERT INTO plugin_grants
      (tenant,subject,client_id,grant_version,host,scopes,issued_at,expires_at,iv,proof)
      VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+interval '1 hour',$7,$8)`,
    [a.tenant,a.subject,a.clientId,a.grantVersion,a.host,a.scopes,randomBytes(12),randomBytes(64)]);
  }
  await grant(alice);
  const storage = new Map<string, Secret>();
  const vault: Vault = {
    async put(key, secret) { assert.equal(storage.has(key), false); storage.set(key, secret); },
    async get(key) {
      state.reads++;
      const secret = storage.get(key);
      await state.afterRead();
      return secret ?? null;
    },
    async destroy(key) {
      if (state.cleanupFails) throw new Error('offline');
      storage.delete(key);
    },
  };
  const config: LinkConfig = {
    pool, origin, profile: 'managed', promotions: ['claude'], now: () => state.time, perplexityAllowed: true,
    axioms: {
      clientId: 'provider', redirectUri: callback, issuer: providerIssuer,
      ...(publicClient ? { tokenAuthMethod: 'none' as const, resource: 'https://mcp.axioms.ai' } : { clientSecret: random() }),
      scopes: ['truth'], merchantScopes: ['store'],
    },
    fetch: async (url, init) => {
      assert.equal(init?.redirect, 'error');
      if (state.offline) throw new TypeError('fetch failed');
      if (String(url) === issuer + '/.well-known/oauth-authorization-server' + (publicClient ? '/api/auth' : '')) {
        return Response.json({ issuer: providerIssuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
          code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: state.methods, ...state.metadata });
      }
      assert.equal(String(url), issuer + '/token');
      state.authCalls++;
      const form = new URLSearchParams(String(init?.body));
      const auth = new Headers(init?.headers).get('authorization');
      if (publicClient) {
        assert.equal(auth, null);
        assert.equal(form.has('client_secret'), false);
        assert.deepEqual(form.getAll('client_id'), ['provider']);
        assert.deepEqual(form.getAll('resource'), ['https://mcp.axioms.ai']);
      } else {
        assert.ok(auth === 'Basic ' + Buffer.from('provider:' + config.axioms!.clientSecret).toString('base64'));
      }
      if (form.get('grant_type') === 'refresh_token') {
        state.refreshed = form.get('scope') ?? '';
        assert.ok(form.get('refresh_token') === state.refresh);
        if (state.expiredRefresh) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      } else {
        assert.ok(form.get('code') === state.code);
        assert.equal(form.get('redirect_uri'), callback);
        assert.ok(await calculatePKCECodeChallenge(form.get('code_verifier')!) === state.challenge);
      }
      return Response.json({ access_token: state.access, refresh_token: state.refresh, expires_in: 300,
        token_type: 'Bearer', ...(!state.omitScope && { scope: state.scopes }) });
    },
  };
  const sessions = {
    async actor() { if (!state.connected) throw new PluginError('unauthorized'); return state.actor; },
    async csrf() { return state.csrf; },
    async verifyCsrf(_: Request, token: string) { if (token !== state.csrf) throw new PluginError('forbidden'); },
    async terminate() { state.connected = false; },
  };
  const store = { async disconnect() { state.purged = true; } };
  const create = (override: Partial<LinkConfig> = {}) => createLinks(sessions, store, vault, { ...config, ...override });
  const links = create();
  const post = (action: string, fields = {}, source = origin, target = links) => target.settings(new Request(settings, {
    method: 'POST', headers: { origin: source }, body: new URLSearchParams({ csrf: state.csrf, action, ...fields }),
  }));
  async function start(target = links) {
    const response = await post('axioms', {}, origin, target);
    const url = new URL(response.headers.get('location')!);
    assert.equal(url.origin, issuer);
    assert.equal(url.searchParams.get('redirect_uri'), callback);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    if (publicClient) assert.deepEqual(url.searchParams.getAll('resource'), ['https://mcp.axioms.ai']);
    state.requested = url.searchParams.get('scope')!;
    state.challenge = url.searchParams.get('code_challenge')!;
    state.code = random();
    return new Request(callback + '?code=' + state.code + '&state=' + url.searchParams.get('state'));
  }
  const checks = {
    perplexity: { action: 'search', sources: { search: true } },
    seller: { action: 'seller', sources: { sellers: true } },
    axioms: { action: 'claim', sources: { truth: { kind: 'claim', attribute: 'memory', value: '24GB' } } },
    simplycodes: { action: 'merchant', sources: { merchant: { domain: 'example.com', verify: false } } },
  } as const;
  async function plan(provider: keyof typeof checks = 'perplexity', actor = alice): Promise<Plan> {
    const { revision } = await links.capabilities(actor);
    const { action, sources } = checks[provider];
    const item = { name: 'MacBook Pro', market: 'US', condition: 'new' } as const;
    const previewId = random();
    return {
      actor, previewId, reviewUrl: origin + '/review/' + previewId, version: random(),
      policyRevision: 'example', linkRevision: revision, expiresAt: state.time + 120_000,
      input: { item, sources }, item: { ...item, currency: 'USD' },
      operations: [{ provider, action, key: action, method: provider === 'seller' ? 'GET' : 'POST',
        url: 'https://provider.example/check', fields: {}, available: true, cap: 1, reason: null, remaining: null }],
      limits: { setup: [], daily: { perplexity: 1, seller: 1, axioms: 1, simplycodes: 1, ecb: 0 } },
    };
  }
  return { state, links, vault, storage, create, post, plan, start, pool, grant };
}

test('rotated developer grant', integration, async t => {
  const { links, state, plan, post, storage, grant } = await fixture(t);
  const testSecret = 'pplx-' + random();
  const usable = async (p: Plan) => links.open(alice, p).then(() => true, () => false);
  assert.equal((await post('perplexity', { key: testSecret })).status, 303);
  const rendered = await (await links.settings(new Request(settings))).text();
  assert.equal(rendered.includes(testSecret), false);
  assert.ok(rendered.includes('type="password"'));
  const oldPlan = await plan();
  assert.ok((await links.open(alice, oldPlan)).perplexity === testSecret);
  await post('perplexity', { key: 'pplx-' + random() });
  assert.equal(await usable(oldPlan), false);
  assert.equal(storage.size, 1);
  const current = await plan();
  const before = state.reads;
  for (const actor of [{ ...alice, subject: 'bob' }, { ...alice, clientId: 'other' }, { ...alice, tenant: 'other' }]) {
    await grant(actor);
    await assert.rejects(links.open(actor, current), PluginError);
    await assert.rejects(links.open(actor, { ...current, actor }), PluginError);
  }
  await assert.rejects(links.capabilities({ ...alice, grantVersion: 2 }), PluginError);
  const crossAccountReads = state.reads - before;
  assert.equal(crossAccountReads, 0);
  await assert.rejects(post('perplexity', { key: testSecret, csrf: random() }), PluginError);
  await assert.rejects(post('perplexity', { key: testSecret }, 'https://other.example'), PluginError);
  await assert.rejects(post('perplexity', { key: random() }), PluginError);
  assert.deepEqual(await links.open(alice, await plan('seller')), {});
});

test('provider callback requires the original session and checks actual grants', integration, async t => {
  const { start, links, plan, state, post } = await fixture(t);
  const first = await start();
  await assert.rejects(links.settings(new Request(first.url + 'x')), PluginError);
  const saved = state.csrf;
  state.csrf = random();
  await assert.rejects(links.settings(first), PluginError);
  assert.equal(state.authCalls, 0);
  state.csrf = saved;
  assert.equal((await links.settings(first)).status, 303);
  await assert.rejects(links.settings(first), PluginError);
  const initial = await plan('axioms');
  assert.ok((await links.open(alice, initial)).axioms === state.access);
  assert.equal((await links.capabilities(alice)).simplycodes.available, true);
  state.time += 300_000;
  assert.equal((await links.capabilities(alice)).axioms.available, false);
  assert.equal(state.authCalls, 1);
  state.access = random();
  await post('refresh');
  const renewed = await plan('axioms');
  assert.ok((await links.open(alice, renewed)).axioms === state.access);
  await assert.rejects(links.open(alice, initial), PluginError);
  state.expiredRefresh = true;
  assert.equal((await post('refresh')).status, 303);
  assert.equal((await links.capabilities(alice)).axioms.available, false);
  await assert.rejects(links.open(alice, renewed), { status: 409 });
  state.scopes = 'truth';
  await links.settings(await start());
  assert.equal((await links.capabilities(alice)).axioms.available, true);
  assert.equal((await links.capabilities(alice)).simplycodes.available, false);
  state.scopes = 'other';
  await links.settings(await start());
  assert.equal((await links.capabilities(alice)).axioms.available, false);
  assert.deepEqual(await links.open(alice, await plan('seller')), {});
});

test('late vault response cannot restore access, cleanup survives restart', integration, async t => {
  const { state, post, plan, pool, links, storage, vault } = await fixture(t);
  await post('perplexity', { key: 'pplx-' + random() });
  const original = await plan();
  state.cleanupFails = true;
  state.afterRead = () => links.unlink(alice);
  await assert.rejects(links.open(alice, original), PluginError);
  assert.equal(state.connected, false);
  assert.equal(state.purged, true);
  await assert.rejects(links.capabilities(alice), PluginError);
  assert.equal(storage.size, 1);
  state.cleanupFails = false;
  await sweepLinks(pool, vault);
  assert.equal(storage.size, 0);
  await assert.rejects(links.open(alice, original), PluginError);
});

test('only a pinned operator may use server credentials', integration, async t => {
  const { create, grant } = await fixture(t);
  const operator = { tenant: alice.tenant, subject: alice.subject, credentials: { axioms: random(), perplexity: 'pplx-' + random() } };
  assert.throws(() => create({ operator }));
  const local = create({ operator, profile: 'self-hosted', axioms: undefined });
  const caps = await local.capabilities(alice);
  assert.equal(caps.axioms.available, true);
  assert.equal(caps.simplycodes.available, false);
  assert.equal(caps.perplexity.available, true);
  const other = { ...alice, subject: 'bob' };
  await grant(other);
  await assert.rejects(local.capabilities(other), PluginError);
});

test('KV v2 uses write-once paths and destroys every version', async () => {
  const access = random();
  const secret = { value: random() };
  const path = crypto.randomUUID();
  let saved: Secret | null = null;
  let calls = 0;
  const vault = createVault({
    origin: 'https://vault.example', mount: 'private', token: access,
    fetch: async (url, init) => {
      calls++;
      assert.equal(init?.redirect, 'error');
      assert.ok(new Headers(init?.headers).get('X-Vault-Token') === access);
      const endpoint = init?.method === 'DELETE' ? 'metadata' : 'data';
      assert.equal(String(url), 'https://vault.example/v1/private/' + endpoint + '/' + path);
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        assert.equal(body.options.cas, 0);
        saved = body.data;
      }
      if (init?.method === 'DELETE') saved = null;
      return saved ? Response.json({ data: { data: saved } }) : new Response(null, { status: 404 });
    },
  });
  await vault.put(path, secret);
  assert.ok((await vault.get(path))?.value === secret.value);
  await vault.destroy(path);
  assert.equal(await vault.get(path), null);
  await assert.rejects(vault.get('../other'), PluginError);
  assert.equal(calls, 4);
});

test('a late write after disconnect never publishes or strands a secret', integration, async t => {
  const { post, vault, pool, links, storage } = await fixture(t);
  const put = vault.put;
  vault.put = async (path, secret) => {
    await links.unlink(alice);
    // Force recovery before receiving the delayed write acknowledgement.
    await pool.query('UPDATE plugin_secret_cleanup SET due=clock_timestamp()');
    await sweepLinks(pool, vault);
    await put(path, secret);
  };
  await post('perplexity', { key: 'pplx-' + random() });
  assert.equal((await pool.query('SELECT 1 FROM plugin_provider_links')).rowCount, 0);
  await pool.query('UPDATE plugin_secret_cleanup SET due=clock_timestamp()');
  await sweepLinks(pool, vault);
  assert.equal(storage.size, 0);
});

test('a missing path disables only its own source and requires a fresh preview', integration, async t => {
  const { links, storage, post, plan, pool, vault } = await fixture(t);
  await post('perplexity', { key: 'pplx-' + random() });
  const prior = await plan();
  // Soft deletion hides a value but leaves recoverable KV versions.
  vault.get = async () => null;
  await assert.rejects(links.open(alice, prior), { status: 503 });
  const caps = await links.capabilities(alice);
  assert.equal(caps.perplexity.available, false);
  assert.notEqual(caps.revision, prior.linkRevision);
  await sweepLinks(pool, vault);
  assert.equal(storage.size, 0);
  assert.deepEqual(await links.open(alice, await plan('seller')), {});
});

test('a revoked grant purges only the exact generation and client', integration, async t => {
  const { state, links, storage, post, pool, vault, grant, plan } = await fixture(t);
  const peer = { ...alice, clientId: 'second' };
  await grant(peer);
  await post('perplexity', { key: 'pplx-' + random() });
  state.actor = peer;
  const own = 'pplx-' + random();
  await post('perplexity', { key: own });
  assert.equal(storage.size, 2);
  await pool.query('INSERT INTO plugin_revocations VALUES ($1,$2,$3,$4)',
    [alice.tenant, alice.subject, alice.clientId, alice.grantVersion]);
  await sweepLinks(pool, vault);
  await assert.rejects(links.capabilities(alice), { status: 401 });
  assert.equal(storage.size, 1);
  assert.ok((await links.open(peer, await plan('perplexity', peer))).perplexity === own);
  assert.equal((await post('disconnect')).status, 200);
  assert.equal(storage.size, 0);
  await assert.rejects(links.settings(new Request(settings)), { status: 401 });
});

test('a grant cannot request merchant scope on Gemini', integration, async t => {
  const { state, create, start, grant } = await fixture(t);
  const actor = { ...alice, clientId: 'gemini', host: 'gemini' as const };
  await grant(actor);
  state.actor = actor;
  // Simulate a caller bypassing the typed startup settings.
  const links = create({ promotions: ['gemini'] as unknown as LinkConfig['promotions'] });
  await links.settings(await start(links));
  assert.equal(state.requested, 'truth');
  assert.equal((await links.capabilities(actor)).simplycodes.available, false);
});

test('a token response may omit scope when it grants exactly what was requested', integration, async t => {
  const { links, state, post, start } = await fixture(t);
  state.omitScope = true;
  await links.settings(await start());
  assert.equal((await links.capabilities(alice)).axioms.available, true);
  assert.equal((await links.capabilities(alice)).simplycodes.available, true);
  await post('refresh');
  assert.equal((await links.capabilities(alice)).simplycodes.available, true);
  // An explicit empty grant is not an omitted one.
  Object.assign(state, { omitScope: false, scopes: '' });
  await links.settings(await start());
  assert.equal((await links.capabilities(alice)).axioms.available, false);
});

test('failing to find the provider leaves the current connection in place', integration, async t => {
  const { links, state, plan, post, start, storage } = await fixture(t);
  await links.settings(await start());
  const approved = await plan('axioms');
  const calls = state.authCalls;
  state.offline = true;
  for (const action of ['refresh', 'axioms']) {
    const response = await post(action);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /connection has not changed/);
  }
  assert.equal(state.authCalls, calls);
  assert.equal(storage.size, 1);
  assert.equal((await links.capabilities(alice)).revision, approved.linkRevision);
  assert.ok((await links.open(alice, approved)).axioms === state.access);
  state.offline = false;
  assert.equal((await post('refresh')).status, 303);
  assert.equal((await links.capabilities(alice)).axioms.available, true);
  assert.equal(storage.size, 1);
});

test('settings forms preserve their origin and all redirects suppress referrers', integration, async t => {
  const { links, post, start } = await fixture(t);
  const page = await links.settings(new Request(settings));
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
  await assert.rejects(post('disconnect', {}, 'null'), { status: 403 });
  await assert.rejects(post('disconnect', { csrf: random() }), { status: 403 });
  const save = await post('perplexity', { key: 'pplx-' + random() });
  assert.equal(save.headers.get('referrer-policy'), 'no-referrer');
  const connect = await post('axioms');
  assert.equal(connect.headers.get('referrer-policy'), 'no-referrer');
  const complete = await links.settings(await start());
  assert.equal(complete.headers.get('referrer-policy'), 'no-referrer');
  const refresh = await post('refresh');
  assert.equal(refresh.headers.get('referrer-policy'), 'no-referrer');
});

test('a delayed destroy acknowledgement cannot erase cleanup for a later write', integration, async t => {
  const { post, vault, pool, links, storage } = await fixture(t);
  const put = vault.put;
  const destroyed = Promise.withResolvers<void>();
  const acknowledge = Promise.withResolvers<void>();
  let recovery: Promise<void> | undefined;
  let waiting = false;
  vault.destroy = async path => {
    if (waiting) throw new Error('Vault busy');
    storage.delete(path);
    waiting = true;
    destroyed.resolve();
    await acknowledge.promise;
    waiting = false;
  };
  vault.put = async (path, secret) => {
    await links.unlink(alice);
    await pool.query('UPDATE plugin_secret_cleanup SET due=clock_timestamp()');
    recovery = sweepLinks(pool, vault);
    await destroyed.promise;
    await put(path, secret);
  };
  try {
    await post('perplexity', { key: 'pplx-' + random() });
  } finally {
    acknowledge.resolve();
    await recovery;
  }
  assert.equal(storage.size, 1);
  assert.equal((await pool.query('SELECT 1 FROM plugin_secret_cleanup')).rowCount, 1);
  await sweepLinks(pool, vault);
  assert.equal(storage.size, 0);
  assert.equal((await pool.query('SELECT 1 FROM plugin_secret_cleanup')).rowCount, 0);
});

test('switching accounts cannot consume another login or revoke its links', integration, async t => {
  const { state, post, grant, start, links, plan, pool, vault } = await fixture(t);
  const second = { ...alice, subject: 'bob' };
  await grant(second);
  const key = 'pplx-' + random();
  await post('perplexity', { key });
  const pending = await start();
  state.actor = second;
  await assert.rejects(links.settings(pending), { status: 403 });
  assert.equal(state.authCalls, 0);
  await post('perplexity', { key: 'pplx-' + random() });
  await links.unlink(second);
  await sweepLinks(pool, vault);
  await assert.rejects(links.capabilities(second), { status: 401 });
  assert.ok((await links.open(alice, await plan())).perplexity === key);
});

test('merchant permission follows the registration through linking, refresh and credential access', integration, async t => {
  const { links, state, grant, plan, start, post } = await fixture(t);
  const rest: Actor = { ...alice, clientId: 'api', host: 'rest' };
  await grant(rest);
  for (const actor of [alice, rest]) {
    state.actor = actor;
    const approved = actor === alice;
    state.scopes = approved ? 'truth store' : 'truth';
    await links.settings(await start());
    assert.equal(state.requested, state.scopes);
    const page = await (await links.settings(new Request(settings))).text();
    assert.equal(page.includes('Store offers · Connected'), approved);
    assert.equal((await links.capabilities(actor)).simplycodes.available, approved);
    await post('refresh');
    assert.equal(state.refreshed, state.scopes);
    assert.ok((await links.open(actor, await plan('axioms', actor))).axioms === state.access);
    const store = await plan('simplycodes', actor);
    if (approved) assert.ok((await links.open(actor, store)).axioms === state.access);
    else {
      const before = state.reads;
      await assert.rejects(links.open(actor, store), { status: 403 });
      assert.equal(state.reads, before);
    }
  }
  // Even a misconfigured issuer must not broaden a REST grant.
  state.scopes = 'truth store';
  await post('refresh');
  assert.equal((await links.capabilities(rest)).axioms.available, false);
  await links.settings(await start());
  assert.equal((await links.capabilities(rest)).simplycodes.available, false);
});

test('removing merchant permission invalidates existing grants and pending callbacks', integration, async t => {
  const { state, links, create, post, start, plan } = await fixture(t);
  await post('perplexity', { key: 'pplx-' + random() });
  await links.settings(await start());
  const store = await plan('simplycodes');
  const before = state.reads;
  for (const promotions of [undefined, [], ['rest']] as const) {
    const restricted = create({ promotions });
    const caps = await restricted.capabilities(alice);
    assert.equal(caps.simplycodes.available, false);
    assert.equal(caps.perplexity.available, true);
    assert.notEqual(caps.revision, store.linkRevision);
    await assert.rejects(restricted.open(alice, store), { status: 409 });
    await assert.rejects(restricted.open(alice, { ...store, linkRevision: caps.revision }), { status: 403 });
    await assert.rejects(post('refresh', {}, origin, restricted), { status: 403 });
    const page = await (await restricted.settings(new Request(settings))).text();
    assert.ok(!page.includes('Store offers · Connected') && !page.includes('Renew Axioms access'));
  }
  assert.equal(state.reads, before);
  const pending = await start();
  const disabled = create({ promotions: undefined });
  await assert.rejects(disabled.settings(pending), { status: 403 });
  state.scopes = 'truth';
  await disabled.settings(await start(disabled));
  assert.equal(state.requested, 'truth');
  assert.equal((await disabled.capabilities(alice)).axioms.available, true);
  assert.equal((await disabled.capabilities(alice)).simplycodes.available, false);
});

test('service passes only approved registrations to provider authorization', integration, async t => {
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const { createService } = await import('../src/plugin/service.ts');
  const f = await pluginFixture();
  t.after(f.close);
  f.config.policy.promotions = ['claude'];
  f.config.policy.merchants = ['example.com'];
  f.config.providers.axioms = {
    issuer, clientId: 'provider', clientSecret: random(), redirectUri: f.origin + '/settings/providers/callback',
    scopes: ['truth'], merchantScopes: ['store'],
  };
  f.state.provider = async req => {
    assert.equal(req.url, issuer + '/.well-known/oauth-authorization-server');
    return Response.json({ issuer, authorization_endpoint: issuer + '/authorize',
      token_endpoint: issuer + '/token', code_challenge_methods_supported: ['S256'] });
  };
  const serve = createService(f.config, f.deps);
  const input = { item: { name: 'Camera', condition: 'new', market: 'US' }, sources: { search: true } };
  for (const host of ['rest', 'claude']) {
    const response = host === 'rest' ? await serve(f.request('/v1/previews', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + f.restToken },
      body: JSON.stringify(input),
    })) : await serve(f.rpc('tools/call', { name: 'commerce_preview', arguments: input }));
    const result = await response.json();
    const preview = host === 'rest' ? result : result.result.structuredContent;
    // Sign in via the actual preview and use that session to connect Axioms.
    const redirect = await f.review(async request => {
      if (request.method !== 'POST') return serve(request);
      const csrf = new URLSearchParams(await request.text()).get('csrf')!;
      return serve(f.request('/settings/providers', {
        method: 'POST', headers: { origin: f.origin, cookie: request.headers.get('cookie')! },
        body: new URLSearchParams({ csrf, action: 'axioms' }),
      }));
    }, preview.previewId);
    assert.equal(redirect.status, 303);
    const url = new URL(redirect.headers.get('location')!);
    assert.equal(url.searchParams.get('scope'), host === 'claude' ? 'truth store' : 'truth');
  }
});

test('settings identify the current signed-in host and escaped client above the forms', integration, async t => {
  const { state, links, grant } = await fixture(t);
  const second = { ...alice, clientId: 'Example <script>&"client"', host: 'chatgpt' as const };
  await grant(second);
  for (const [owner, label] of [[alice, 'chat'], [second, 'Example &lt;script&gt;&amp;&quot;client&quot;']] as const) {
    state.actor = owner;
    const html = await (await links.settings(new Request(settings))).text();
    const above = html.slice(0, html.indexOf('<form'));
    assert.ok(above.includes(owner.host) && above.includes(label));
    assert.ok(!html.includes(alice.subject) && !html.includes(state.access) && !html.includes('<script>'));
  }
});

test('final dispatch requires the active run, unexpired proof and original links under the grant lock', integration, async t => {
  const { links, pool, post, plan, state } = await fixture(t);
  await pool.query(await readFile(new URL('../src/plugin/sql/001-workspace.sql', import.meta.url), 'utf8'));
  await post('perplexity', { key: 'pplx-' + random() });
  const approved = await plan();
  const runId = random();
  await pool.query(`INSERT INTO plugin_previews
    (tenant,subject,client_id,grant_version,preview_id,plan,expires_at,run_id,run_deadline)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [alice.tenant, alice.subject, alice.clientId, alice.grantVersion, approved.previewId, approved,
    state.time + 1_800_000, runId, state.time + 300_000]);
  const dispatch = () => links.assertDispatch(alice, runId, approved, 'perplexity');
  await dispatch();
  await assert.rejects(links.assertDispatch(alice, random(), approved, 'perplexity'), PluginError);
  await pool.query("UPDATE plugin_previews SET result='{}'");
  await assert.rejects(dispatch(), PluginError);
  await pool.query('UPDATE plugin_previews SET result=NULL');
  state.time += 300_000;
  await assert.rejects(dispatch(), PluginError);
  state.time -= 300_000;
  await pool.query("UPDATE plugin_grants SET expires_at=clock_timestamp()");
  await assert.rejects(dispatch(), PluginError);
  await pool.query("UPDATE plugin_grants SET expires_at=clock_timestamp()+interval '1 hour'");
  await dispatch();
  await post('perplexity', { key: 'pplx-' + random() });
  await assert.rejects(dispatch(), PluginError);
  assert.equal(state.reads, 0);
});

test('public OAuth binds S256, token exchange and refresh to the same MCP resource without a secret', integration, async t => {
  const { links, state, start, post, plan } = await fixture(t, true);
  const callback = await start();
  await links.settings(callback);
  const oldPlan = await plan('axioms');
  assert.ok((await links.open(alice, oldPlan)).axioms === state.access);
  await assert.rejects(links.settings(callback), PluginError);
  state.access = random();
  assert.equal((await post('refresh')).status, 303);
  const reads = state.reads;
  await assert.rejects(links.open(alice, oldPlan), { status: 409 });
  assert.equal(state.reads, reads);
  assert.ok((await links.open(alice, await plan('axioms'))).axioms === state.access);
  assert.equal(state.authCalls, 2);
});

test('a provider method mismatch never triggers an authentication fallback', integration, async t => {
  for (const publicClient of [true, false]) {
    const { post, state } = await fixture(t, publicClient);
    state.methods = publicClient ? ['client_secret_basic'] : ['none'];
    const res = await post('axioms');
    assert.equal(res.status, 503);
    assert.equal(state.authCalls, 0);
  }
});

test('public grants bind to the dispatch origin even when bypassing startup settings', integration, async t => {
  const { create } = await fixture(t);
  assert.throws(() => create({ axioms: {
    issuer, clientId: 'client', tokenAuthMethod: 'none', resource: 'https://other.example',
    redirectUri: callback, scopes: ['truth'], merchantScopes: [],
  } }), /Invalid provider settings/);
});

test('malformed discovery or conflicting endpoint parameters cannot start a provider link', integration, async t => {
  for (const mode of [true, false]) {
    const { post, state } = await fixture(t, mode);
    for (const metadata of [
      { token_endpoint_auth_methods_supported: null },
      { token_endpoint_auth_methods_supported: [mode ? 'none' : 'client_secret_basic', null] },
      { code_challenge_methods_supported: 'NOT-S256' },
      { code_challenge_methods_supported: ['S256', false] },
      { authorization_endpoint: issuer + '/authorize?resource=other' },
      { authorization_endpoint: issuer + '/authorize?%73cope=store' },
      { token_endpoint: issuer + '/token?resource=other' },
    ]) {
      state.metadata = metadata;
      assert.equal((await post('axioms')).status, 503, Object.keys(metadata)[0]);
      assert.equal(state.authCalls, 0);
    }
  }
});
