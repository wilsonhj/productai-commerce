import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { calculatePKCECodeChallenge } from 'openid-client';
import { Pool } from 'pg';
import { createIdentity } from '../src/plugin/identity.ts';
import { createSessions, sweepSessions } from '../src/plugin/sessions.ts';
import { PluginError } from '../src/plugin/contract.ts';
import type { Actor, IdentityConfig, Sessions } from '../src/plugin/ports.ts';

// Example data. All protocol credentials are disposable and generated in memory.
const random = () => randomBytes(32).toString('base64url');
const origin = 'https://commerce.example';
const alice = { tenant: 'pilot', subject: 'alice' };
const all = ['commerce:preview', 'commerce:read', 'commerce:compare'] as const;
const previewId = random();
const path = '/review/' + previewId;
const login = '/auth/login?previewId=' + previewId;
const callback = '/auth/callback';
const request = (path: string, cookie = '', base = origin) => new Request(base + path, { headers: { cookie } });
const database = process.env.TEST_DATABASE_URL;
const integration = { skip: !database && 'requires loopback TEST_DATABASE_URL' };

async function fixture(t: TestContext, deployment = origin) {
  const url = new URL(database!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.search);
  const schema = 'auth_' + randomBytes(10).toString('hex');
  const pool = new Pool({ connectionString: database, options: '-c search_path=' + schema });
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  });
  await pool.query(await readFile(new URL('../src/plugin/sql/002-sessions.sql', import.meta.url), 'utf8'));

  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const older = random();
  const now = Math.floor(Date.now() / 1000);
  const data = {
    claims: {} as Record<string, unknown>, subject: alice.subject, nonce: '', corrupt: false,
    challenge: '', introspections: 0, code: random(), bearer: random(),
  };
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const json = (body: unknown) => res.end(JSON.stringify(body));
    if (req.url === '/.well-known/openid-configuration') return json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      introspection_endpoint: issuer + '/introspect', jwks_uri: issuer + '/keys',
      code_challenge_methods_supported: ['S256'],
    });
    if (req.url === '/keys') return json({ keys: [keys.publicKey.export({ format: 'jwk' })] });
    let body = '';
    for await (const part of req) body += part;
    const form = new URLSearchParams(body);
    const auth = Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64');
    if (req.headers.authorization !== 'Basic ' + auth) return res.writeHead(401).end();
    if (req.url === '/introspect') {
      data.introspections++;
      const token = form.get('token');
      return json(token === data.bearer || token === older ? {
        active: true, token_type: 'Bearer', iss: issuer, aud: deployment + '/mcp',
        tenant: alice.tenant, sub: alice.subject, client_id: 'chat', scope: all.join(' '),
        grant_version: 1, iat: now, exp: now + 300, ...data.claims,
        ...(token === older ? { iat: now - 120, exp: now + 180 } : {}),
      } : { active: false });
    }
    if (req.url !== '/token' || form.get('redirect_uri') !== config.redirectUri ||
      form.get('code') !== data.code || form.get('grant_type') !== 'authorization_code' ||
      await calculatePKCECodeChallenge(form.get('code_verifier')!) !== data.challenge) return res.writeHead(400).end();
    const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const payload = encode({ alg: 'RS256' }) + '.' + encode({
      iss: issuer, aud: config.clientId, nonce: data.nonce, sub: data.subject, tenant: alice.tenant, iat: now, exp: now + 300,
    });
    const signature = sign('sha256', Buffer.from(payload), keys.privateKey);
    if (data.corrupt) signature[0] ^= 1;
    return json({ access_token: random(), token_type: 'Bearer', id_token: payload + '.' + signature.toString('base64url') });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const issuer = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const config: IdentityConfig = {
    protectionKey: random(),
    issuer, clientId: 'browser', clientSecret: randomBytes(32).toString('hex'), redirectUri: deployment + callback, origin: deployment,
    revocationSecret: random(), maxTokenAgeSeconds: 600,
    clients: [{ clientId: 'chat', host: 'gemini', scopes: all }, { clientId: 'api', host: 'rest', scopes: all }],
    members: [alice, { ...alice, subject: 'bob' }],
  };
  const identity = createIdentity(config, pool);
  const authenticate = (path = '/mcp') => identity.authenticate(new Request(deployment + path, {
    headers: { authorization: 'Bearer ' + data.bearer, 'x-client-name': 'claude' },
  }));
  function cookie(response: Response) {
    const value = response.headers.getSetCookie().find(c => c.startsWith('__Host-') && !c.includes('Max-Age=0'))!;
    assert.ok(value && ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/'].every(flag => value.includes(flag)));
    return value.split(';')[0];
  }
  async function startLogin(sessions: Sessions, previous = '') {
    const start = await sessions.signIn(request(login, previous, deployment));
    const url = new URL(start.headers.get('location')!);
    assert.equal(url.origin, config.issuer);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
    data.challenge = url.searchParams.get('code_challenge')!;
    data.nonce = url.searchParams.get('nonce')!;
    data.code = random();
    const route = callback + '?code=' + data.code + '&state=' + url.searchParams.get('state');
    const cookies = [cookie(start), previous].filter(Boolean).join('; ');
    return request(route, cookies, deployment);
  }
  return { data, config, pool, authenticate, identity, older, now, cookie, startLogin };
}

test('wrong resource or client', integration, async t => {
  const { data, config, authenticate, identity } = await fixture(t);
  for (const resource of ['/mcp', '/v1']) {
    const metadata = '/.well-known/oauth-protected-resource' + resource;
    const challenge = identity.challenge(request(resource === '/mcp' ? resource : '/v1/research'));
    assert.equal(challenge.status, 401);
    assert.match(challenge.headers.get('www-authenticate')!, /resource_metadata/);
    assert.ok(challenge.headers.get('www-authenticate')!.includes(origin + metadata));
    const description = await identity.metadata(request(metadata)).json();
    assert.equal(description.resource, origin + resource);
    assert.deepEqual(description.authorization_servers, [config.issuer]);
    assert.deepEqual(description.scopes_supported.toSorted(), all.toSorted());
  }
  assert.equal(identity.metadata(request('/.well-known/oauth-protected-resource/other')).status, 404);
  await assert.rejects(identity.authenticate(request('/mcp')), { status: 401 });
  for (const claims of [
    { iss: 'https://untrusted.example' }, { aud: origin + '/v1' }, { aud: [origin + '/mcp', 'other'] },
    { client_id: 'claude' }, { client_id: 'api' }, { sub: 'eve' }, { tenant: 'outsider' },
    { nbf: 9999999999 }, { azp: 'api' }, { token_use: 'refresh' }, { cnf: {} }, { exp: 1 }, { exp: 9999999999 }, { active: false }, { grant_version: null }, { token_type: 'refresh_token' },
  ]) {
    data.claims = claims;
    await assert.rejects(authenticate(), { status: 401 });
  }
  data.claims = {};
  assert.equal((await authenticate()).host, 'gemini');
  await assert.rejects(authenticate('/v1/briefs'), PluginError);
  data.claims = { client_id: 'api', aud: origin + '/v1', scope: 'commerce:read' };
  const denied = await authenticate('/v1/previews').catch(error => error);
  assert.equal(denied.status, 403);
  await assert.rejects(authenticate('/v1/comparisons'), { status: 403 });
  assert.equal((await authenticate('/v1/research')).host, 'rest');
  assert.equal((await authenticate('/v1/briefs')).host, 'rest');
});

test('each deployment rejects the other MCP audience even when member and client IDs match', integration, async t => {
  const managed = await fixture(t);
  const selfHosted = await fixture(t, 'https://other-installation.example');
  assert.deepEqual(await managed.authenticate(), await selfHosted.authenticate());
  // Keep the local issuer, member and client valid. Change only the audience.
  for (const [local, other] of [[managed, selfHosted], [selfHosted, managed]]) {
    local.data.claims = { aud: other.config.origin + '/mcp' };
    await assert.rejects(local.authenticate(), { status: 401 });
  }
});

test('local revocation and live introspection protect dispatch on another replica', integration, async t => {
  const { data, config, pool, authenticate, identity } = await fixture(t);
  const peer = createIdentity(config, pool);
  const actor = await authenticate();
  assert.equal(await peer.active(actor), true);
  assert.equal(data.introspections, 2);
  for (const patch of [{ clientId: 'api' }, { host: 'claude' }, { scopes: ['commerce:read'] }, { grantVersion: 2 }]) {
    assert.equal(await peer.active({ ...actor, ...patch } as Actor), false);
  }
  data.claims = { scope: all.toReversed().join(' ') };
  assert.deepEqual(await authenticate(), actor);
  data.claims = { scope: 'commerce:read' };
  assert.equal(await peer.active(actor), false);
  await assert.rejects(authenticate(), { status: 401 });
  data.claims = { active: false };
  assert.equal(await peer.active(actor), false);
  data.claims = {};
  const notice = (authorization: string) => new Request(origin + '/auth/revocation', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ iss: config.issuer, tenant: 'pilot', sub: 'alice', client_id: 'chat', grant_version: 1 }),
  });
  await assert.rejects(identity.revocation(notice('Bearer ' + random())), { status: 401 });
  const original = notice('Bearer ' + config.revocationSecret);
  const ambiguous = new Request(original.url, {
    method: 'POST', headers: original.headers,
    body: (await original.text()).replace('{', '{"grant_version":2,'),
  });
  await assert.rejects(identity.revocation(ambiguous), { status: 401 });
  const revoked = await identity.revocation(notice('Bearer ' + config.revocationSecret));
  assert.deepEqual(revoked, actor);
  const concurrent = createIdentity({ ...config, fetch: async (url, init) => {
    const response = await fetch(url, init);
    if (String(url).endsWith('/introspect')) await identity.revoke(revoked);
    return response;
  } }, pool);
  assert.equal(await concurrent.active(actor), false);
  assert.equal(await peer.active(actor), false);
  await assert.rejects(authenticate(), PluginError);
  // Even a freshly issued bearer cannot reconnect a retired grant.
  const retiredVersion = revoked.grantVersion;
  data.bearer = random();
  data.claims = { grant_version: retiredVersion };
  await assert.rejects(authenticate(), { status: 401 });
  data.bearer = random();
  data.claims = { grant_version: retiredVersion + 1 };
  const next = await authenticate();
  assert.equal(next.grantVersion, retiredVersion + 1);
  await identity.revoke(revoked);
  assert.equal(await peer.active(next), true);
  data.claims = { grant_version: next.grantVersion + 1 };
  await authenticate();
  data.claims = { grant_version: next.grantVersion };
  await assert.rejects(authenticate(), PluginError);
  assert.equal(await peer.active(next), false);
  // A version that was skipped has no revocation record, and is still too old.
  data.claims = { grant_version: next.grantVersion + 3 };
  await authenticate();
  data.claims = { grant_version: next.grantVersion + 2 };
  await assert.rejects(authenticate(), { status: 401 });
});

test('login binds the browser to the originating owner, client, grant and single-use state', integration, async t => {
  const { data, pool, authenticate, identity, cookie, startLogin } = await fixture(t);
  const actor = await authenticate();
  let owner = actor;
  const sessions = createSessions(identity, pool, async (tenant, subject, id) => {
    if (tenant !== alice.tenant || subject !== alice.subject || id !== previewId) throw new PluginError('not_found');
    return owner;
  });
  await assert.rejects(sessions.reviewer(request(path), previewId), { status: 401 });
  await assert.rejects(sessions.signIn(request(login + '&returnTo=https://other.example')), PluginError);
  await assert.rejects(sessions.signIn(request('/auth/login?client_id=chat')), PluginError);

  const begin = (previous = '') => startLogin(sessions, previous);
  const initial = await begin();
  await assert.rejects(sessions.callback(new Request(initial.url)), PluginError);
  const redirected = await begin();
  await assert.rejects(sessions.callback(new Request(redirected.url.replace(origin, 'https://wrong.example'),
    { headers: redirected.headers })), { status: 401 });
  await assert.rejects(sessions.callback(new Request(initial.url + 'x', { headers: initial.headers })), PluginError);
  data.subject = 'bob';
  await assert.rejects(sessions.callback(await begin()), { status: 404 });
  data.subject = 'alice';
  const stale = await begin();
  data.nonce = random();
  await assert.rejects(sessions.callback(stale), PluginError);
  data.corrupt = true;
  await assert.rejects(sessions.callback(await begin()), PluginError);
  data.corrupt = false;
  const valid = await begin();
  const complete = await sessions.callback(valid);
  await assert.rejects(sessions.callback(valid), PluginError);
  assert.equal(complete.headers.get('location'), path);
  const previous = cookie(complete);
  const token = await sessions.csrf(request(path, previous));
  await sessions.verifyCsrf(request(path, previous), token);
  const current = cookie(await sessions.callback(await begin(previous)));
  await assert.rejects(sessions.actor(request(path, previous)), PluginError);
  const review = request(path, current);
  assert.deepEqual(await sessions.reviewer(review, previewId), actor);
  assert.deepEqual(await sessions.actor(request('/settings/providers', current)), actor);
  await assert.rejects(sessions.verifyCsrf(review, token), { status: 403 });
  owner = { ...actor, clientId: 'api', host: 'rest' };
  await assert.rejects(sessions.reviewer(review, previewId), PluginError);
  owner = { ...actor, grantVersion: 2 };
  await assert.rejects(sessions.reviewer(review, previewId), PluginError);
  owner = actor;
  await pool.query("UPDATE plugin_sessions SET expires_at=clock_timestamp()");
  await assert.rejects(sessions.actor(review), { status: 401 });
  const next = request(path, cookie(await sessions.callback(await begin())));
  await sessions.terminate(actor);
  await assert.rejects(sessions.actor(next), { status: 401 });
  await assert.rejects(sessions.actor(review), PluginError);
  const last = request(path, cookie(await sessions.callback(await begin())));
  await identity.revoke(actor);
  await assert.rejects(sessions.reviewer(last, previewId), { status: 401 });
});

test('expired grants and pending logins fail closed before cleanup', integration, async t => {
  const { config, pool, authenticate, identity, data } = await fixture(t);
  const actor = await authenticate();
  const sessions = createSessions(identity, pool, async () => actor);
  const signIn = await sessions.signIn(request(login));
  const state = new URL(signIn.headers.get('location')!).searchParams.get('state');
  const browser = signIn.headers.get('set-cookie')!.split(';')[0];
  await pool.query("UPDATE plugin_logins SET expires_at=clock_timestamp()");
  await assert.rejects(sessions.callback(request(callback + '?code=' + random() + '&state=' + state, browser)), { status: 401 });
  await pool.query("UPDATE plugin_grants SET expires_at=clock_timestamp()");
  assert.equal(await identity.active(actor), false);
  assert.equal(data.introspections, 1);
  await sweepSessions(pool);
  assert.equal((await pool.query('SELECT 1 FROM plugin_logins')).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM plugin_grants WHERE proof IS NOT NULL OR iv IS NOT NULL')).rowCount, 0);
  await authenticate();
  assert.equal(await createIdentity({ ...config, protectionKey: random() }, pool).active(actor), false);
});

test('issuer can withdraw the grant while the first introspection is in flight', integration, async t => {
  const { config, identity, authenticate } = await fixture(t);
  const notice = new Request(origin + '/auth/revocation', {
    method: 'POST', headers: { authorization: 'Bearer ' + config.revocationSecret },
    body: JSON.stringify({ iss: config.issuer, tenant: 'pilot', sub: 'alice', client_id: 'chat', grant_version: 1 }),
  });
  const actor = await identity.revocation(notice);
  await identity.revoke(actor);
  await assert.rejects(authenticate(), { status: 401 });
});

test('a callback cannot recreate a session after revocation or expiry', integration, async t => {
  const { pool, authenticate, identity, startLogin } = await fixture(t);
  const actor = await authenticate();
  const race = async (afterCheck: () => Promise<unknown>) => {
    const sessions = createSessions({
      ...identity,
      async active(subject) {
        assert.ok(await identity.active(subject));
        await afterCheck();
        return true;
      },
    }, pool, async () => actor);
    await assert.rejects(sessions.callback(await startLogin(sessions)), { status: 401 });
    assert.equal((await pool.query('SELECT 1 FROM plugin_sessions')).rowCount, 0);
  };
  await race(() => pool.query('UPDATE plugin_grants SET expires_at=clock_timestamp()'));
  await authenticate();
  await race(() => identity.revoke(actor));
});

test('a session terminated or rotated during introspection is no longer usable', integration, async t => {
  const { pool, authenticate, identity, startLogin, cookie } = await fixture(t);
  const actor = await authenticate();
  const owner = async () => actor;
  const peer = createSessions(identity, pool, owner);
  const check = async (change: (browser: string) => Promise<unknown>) => {
    const browser = cookie(await peer.callback(await startLogin(peer)));
    const sessions = createSessions({
      ...identity,
      async active(subject) {
        assert.ok(await identity.active(subject));
        await change(browser);
        return true;
      },
    }, pool, owner);
    await assert.rejects(sessions.actor(request(path, browser)), { status: 401 });
  };
  await check(() => peer.terminate(actor));
  await check(async browser => peer.callback(await startLogin(peer, browser)));
});

test('an older token finishing last cannot displace the fresh grant proof', integration, async t => {
  const { pool, config, authenticate, older, now } = await fixture(t);
  // Hold the first response while a second replica authenticates the newer token.
  const slow = createIdentity({ ...config, fetch: async (url, init) => {
    const response = await fetch(url, init);
    if (String(url).endsWith('/introspect')) await authenticate();
    return response;
  } }, pool);
  const actor = await slow.authenticate(new Request(origin + '/mcp', {
    headers: { authorization: 'Bearer ' + older },
  }));
  const later = createIdentity({ ...config, now: () => (now + 200) * 1000 }, pool);
  assert.equal(await later.active(actor), true);
});

test('a current token can replace an expired newer proof before the next sweep', integration, async t => {
  const { pool, config, authenticate, data, older, now } = await fixture(t);
  data.claims.exp = now + 60;
  const actor = await authenticate();
  const later = createIdentity({ ...config, now: () => (now + 90) * 1000 }, pool);
  assert.equal(await later.active(actor), false);
  await later.authenticate(new Request(origin + '/mcp', {
    headers: { authorization: 'Bearer ' + older },
  }));
  assert.equal(await later.active(actor), true);
});
