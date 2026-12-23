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

async function fixture(t: TestContext) {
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
    expiredRefresh: false, refresh: random(), access: random(), afterRead: async () => {},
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
    pool, origin, profile: 'managed', now: () => state.time, perplexityAllowed: true,
    axioms: {
      clientId: 'provider', clientSecret: random(), redirectUri: callback, issuer,
      scopes: ['truth'], merchantScopes: ['store'],
    },
    fetch: async (url, init) => {
      assert.equal(init?.redirect, 'error');
      if (String(url) === issuer + '/.well-known/oauth-authorization-server') {
        return Response.json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
          code_challenge_methods_supported: ['S256'] });
      }
      assert.equal(String(url), issuer + '/token');
      assert.ok(new Headers(init?.headers).get('authorization') === 'Basic ' +
        Buffer.from('provider:' + config.axioms!.clientSecret).toString('base64'));
      state.authCalls++;
      const form = new URLSearchParams(String(init?.body));
      if (form.get('grant_type') === 'refresh_token') {
        assert.ok(form.get('refresh_token') === state.refresh);
        if (state.expiredRefresh) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      } else {
        assert.ok(form.get('code') === state.code);
        assert.equal(form.get('redirect_uri'), callback);
        assert.ok(await calculatePKCECodeChallenge(form.get('code_verifier')!) === state.challenge);
      }
      return Response.json({ access_token: state.access, refresh_token: state.refresh, expires_in: 300,
        token_type: 'Bearer', scope: state.scopes });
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
  const post = (action: string, fields = {}, source = origin) => links.settings(new Request(settings, {
    method: 'POST', headers: { origin: source }, body: new URLSearchParams({ csrf: state.csrf, action, ...fields }),
  }));
  async function start() {
    const response = await post('axioms');
    const url = new URL(response.headers.get('location')!);
    assert.equal(url.origin, issuer);
    assert.equal(url.searchParams.get('redirect_uri'), callback);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    state.challenge = url.searchParams.get('code_challenge')!;
    state.code = random();
    return new Request(callback + '?code=' + state.code + '&state=' + url.searchParams.get('state'));
  }
  async function plan(provider = 'perplexity', actor = alice) {
    const { revision } = await links.capabilities(actor);
    return { actor, linkRevision: revision, expiresAt: state.time + 120_000,
      operations: [{ provider, available: true, cap: 1 }] } as Plan;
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
  assert.ok((await links.open(alice, await plan('axioms'))).axioms === state.access);
  await assert.rejects(links.open(alice, initial), PluginError);
  state.expiredRefresh = true;
  await post('refresh');
  assert.equal((await links.capabilities(alice)).axioms.available, false);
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
  const { state, links, post, grant } = await fixture(t);
  const actor = { ...alice, clientId: 'gemini', host: 'gemini' as const };
  await grant(actor);
  state.actor = actor;
  const url = new URL((await post('axioms')).headers.get('location')!);
  assert.equal(url.searchParams.get('scope'), 'truth');
  assert.equal((await links.capabilities(actor)).simplycodes.available, false);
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
