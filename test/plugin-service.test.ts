import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { pluginSettings } from '../src/pilot.ts';
import { migrate } from '../src/plugin/migrate.ts';
import { createService } from '../src/plugin/service.ts';
import { bindDeployment, createProxyServer } from '../src/plugin/start.ts';
import { createMetrics } from '../src/plugin/metrics.ts';

// Example data. No external traffic, credentials or persistent identifiers.
const member = { tenant: 'example', subject: 'developer' };
const fresh = () => randomBytes(32).toString('base64url');
const origin = 'https://commerce.example';
const registration = { clientId: 'example-mcp', host: 'claude', scopes: ['commerce:read', 'commerce:preview'] };
function settings(): NodeJS.ProcessEnv {
  return {
    COMMERCE_PROFILE: 'managed', COMMERCE_ORIGIN: origin, COMMERCE_ISSUER: 'https://issuer.example',
    COMMERCE_DATABASE_URL: 'postgresql://127.0.0.1/example', COMMERCE_TRUSTED_PROXY: '127.0.0.1',
    COMMERCE_CLIENT_ID: 'browser', COMMERCE_CLIENT_SECRET: fresh(), COMMERCE_GRANT_KEY: fresh(),
    COMMERCE_REVOCATION_SECRET: fresh(), COMMERCE_CLIENTS: JSON.stringify([registration]),
    COMMERCE_MEMBERS: JSON.stringify([member]), COMMERCE_VAULT_ORIGIN: 'https://vault.example',
    COMMERCE_VAULT_MOUNT: 'commerce', COMMERCE_VAULT_TOKEN: fresh(), COMMERCE_POLICY_REVISION: 'v1',
    COMMERCE_DAILY_LIMITS: JSON.stringify({ axioms: 10, perplexity: 10, seller: 10, simplycodes: 0, ecb: 10 }),
  };
}

test('plugin startup pins eligibility and rejects insecure or ambiguous settings', () => {
  const env = settings();
  assert.equal(pluginSettings(env).providers.perplexityAllowed, false);
  for (const change of [
    { COMMERCE_PROFILE: 'fixture' }, { COMMERCE_ORIGIN: 'http://commerce.example' },
    { COMMERCE_ORIGIN: 'https://commerce.internal' }, { COMMERCE_ORIGIN: 'https://commerce.example:9443' },
    { COMMERCE_ISSUER: 'http://127.0.0.1' }, { COMMERCE_VAULT_ORIGIN: 'https://vault.example/path' },
    { COMMERCE_DATABASE_URL: 'postgresql://db.example/plugin' }, { COMMERCE_TRUSTED_PROXY: '*' },
    // The comparison ignores zone ids, so one would also trust the address on another interface.
    { COMMERCE_TRUSTED_PROXY: 'fe80::1%eth0' },
    { COMMERCE_GRANT_KEY: 'short' }, { COMMERCE_REVOCATION_SECRET: env.COMMERCE_CLIENT_SECRET },
    { COMMERCE_CLIENTS: JSON.stringify([registration, registration]) },
    { COMMERCE_CLIENTS: JSON.stringify([{ ...registration, scopes: ['commerce:admin'] }]) },
    { COMMERCE_DAILY_LIMITS: '{}' }, { COMMERCE_DAILY_LIMITS: env.COMMERCE_DAILY_LIMITS!.replace('10', '-1') },
    { COMMERCE_PROMOTION_HOSTS: 'gemini' }, { COMMERCE_OPERATOR_AXIOMS: fresh() },
  ]) assert.throws(() => pluginSettings({ ...env, ...change }));
  const single = { ...env, COMMERCE_OPERATOR: JSON.stringify(member), COMMERCE_OPERATOR_AXIOMS: fresh() };
  assert.throws(() => pluginSettings(single));
  const self = { ...single, COMMERCE_PROFILE: 'self-hosted' };
  assert.ok(pluginSettings(self).providers.operator);
  assert.throws(() => pluginSettings({ ...self, COMMERCE_MEMBERS: JSON.stringify([member, { ...member, subject: 'other' }]) }));
});

test('startup rejects duplicate JSON keys including escaped equivalents', () => {
  const env = settings();
  assert.throws(() => pluginSettings({ ...env,
    COMMERCE_DAILY_LIMITS: env.COMMERCE_DAILY_LIMITS!.replace('{', '{"ecb":0,') }));
  assert.throws(() => pluginSettings({ ...env,
    COMMERCE_CLIENTS: env.COMMERCE_CLIENTS!.replace('{', '{"\\u0068ost":"rest",') }));
});

test('a startup failure names the rejected setting and never its value', () => {
  const marker = 'proxy-' + fresh();
  const { status, stdout, stderr } = spawnSync(process.execPath, ['src/plugin/start.ts'],
    { env: { PATH: process.env.PATH, ...settings(), COMMERCE_TRUSTED_PROXY: marker }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(status, 1);
  assert.match(stderr, /Commerce startup failed\. Invalid COMMERCE_TRUSTED_PROXY\./);
  assert.ok(!(stdout + stderr).includes(marker));
});

if (process.env.TEST_DATABASE_URL) test('migrations serialize, replay safely and refuse changed history', async t => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  assert.ok(['postgres:', 'postgresql:'].includes(database.protocol) && database.hostname === '127.0.0.1'
    && database.username && !database.search && !database.hash && /^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(database.pathname));
  const schema = 'svc_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: database.href, options: '-c search_path=' + schema });
  t.after(async () => { try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await pool.end(); } });
  await pool.query('CREATE SCHEMA ' + schema);
  await Promise.all([migrate(pool), migrate(pool)]);
  const history = await pool.query('SELECT name FROM plugin_migrations ORDER BY name');
  assert.deepEqual(history.rows.map(r => r.name), ['001-workspace.sql', '002-sessions.sql', '003-links.sql', '004-allowance.sql']);
  const config = pluginSettings(settings());
  await Promise.all([bindDeployment(pool, config), bindDeployment(pool, config)]);
  await assert.rejects(bindDeployment(pool, { ...config, profile: 'self-hosted' }));
  await assert.rejects(bindDeployment(pool, { ...config, origin: 'https://other.example' }));
  await pool.query("UPDATE plugin_migrations SET digest='changed'");
  await assert.rejects(migrate(pool));
});

test('only plugin endpoints are reachable and rejected requests cannot leak into counters or errors', async t => {
  const config = pluginSettings(settings());
  const pool = new Pool();
  t.after(() => pool.end());
  const deps = { pool, id: randomUUID, now: Date.now, fetch: async () => { throw new Error('Unexpected network'); } };
  const serve = createService(config, deps);
  const marker = fresh();
  for (const [path, status] of [
    ['/api/metrics', 404], ['/cases', 404], ['/settings/providers', 401],
    ['/.well-known/oauth-protected-resource/mcp', 200], ['/.well-known/oauth-protected-resource/v1', 200],
    ['/mcp', 401], ['/v1/previews', 404],
  ] as const) {
    const response = await serve(new Request(origin + path));
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const request = (headers = {}, body = marker) => new Request(origin + '/v1/previews', { method: 'POST', headers, body });
  assert.equal((await serve(request({ origin: 'https://other.example' }))).status, 403);
  assert.equal((await serve(request({ host: 'other.example' }))).status, 403);
  const oversized = await serve(request({}, 'x'.repeat(65537)));
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: 'invalid_input' });
  const form = await serve(new Request(origin + '/settings/providers', { method: 'POST', body: 'x'.repeat(65537) }));
  assert.equal(form.status, 413);
  assert.match(form.headers.get('content-type')!, /^text\/html/);
  assert.equal((await serve(new Request('https://other.example/mcp'))).status, 403);
  const response = await serve(new Request(origin + '/auth/callback?code=' + marker));
  assert.equal(response.status, 401);
  assert.ok(!(await response.text()).includes(marker));
  assert.ok(!JSON.stringify(serve.metrics()).includes(marker));
  assert.ok(serve.metrics().requests > 0);
});

test('metrics count a completed run once and derive first and repeat comparisons from workspace state', () => {
  const metrics = createMetrics();
  metrics.run({ state: 'partial', summary: 'Example data', sources: [
    { key: 'seller:1', status: 'ok', evidence: [{ kind: 'seller' }], observedAt: null, limitations: [] },
    { key: 'seller:2', status: 'refused', evidence: [], observedAt: null, limitations: [] },
  ] });
  metrics.comparison(true, 100);
  metrics.comparison(false, 150);
  const result = metrics.snapshot();
  assert.equal(result.sources, 2);
  assert.equal(result.withEvidence, 1);
  assert.equal(result.firstComparisons, 1);
  assert.equal(result.repeatComparisons, 1);
  assert.equal(result.firstComparisonMs, 100);
  assert.equal(result.outcomes.refused, 1);
});

if (process.env.TEST_DATABASE_URL) test('issuer notification purges the originating grant and revokes access across replicas', async t => {
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const f = await pluginFixture();
  t.after(f.close);
  const serve = createService(f.config, f.deps);
  const preview = await serve(f.request('/v1/previews', {
    method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + f.restToken },
    body: JSON.stringify({ item: { name: 'Camera', condition: 'new', market: 'US' }, sources: { search: true } }),
  }));
  assert.equal(preview.status, 200);
  const { previewId } = await preview.json();
  const { tenant, subject } = f.config.identity.members[0];
  const revoke = (token: string) => serve(f.request('/auth/revocation', { method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ iss: f.config.identity.issuer, tenant, sub: subject, client_id: 'api', grant_version: 1 }) }));
  assert.equal((await revoke(f.restToken)).status, 401);
  assert.equal((await revoke(f.config.identity.revocationSecret)).status, 204);
  await serve.sweep();
  assert.equal((await f.deps.pool.query('SELECT 1 FROM plugin_previews')).rowCount, 0);
  const other = createService(f.config, f.deps);
  const read = await other(f.request('/v1/research', { method: 'POST', body: JSON.stringify({ previewId }),
    headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + f.restToken } }));
  assert.equal(read.status, 401);
  assert.equal(f.state.external, 0);
});

test('proxy boundary verifies peer, scheme, host and streaming size without logging request values', async t => {
  const { request } = await import('node:http');
  const marker = fresh();
  const config = pluginSettings(settings());
  const pool = new Pool();
  t.after(() => pool.end());
  const serve = createService(config, { pool, id: randomUUID, now: Date.now, fetch: async () => { throw new Error(marker); } });
  const proxy = createProxyServer(config, serve);
  const untrusted = createProxyServer({ ...config, trustedProxy: '192.0.2.1' }, serve);
  // Any spelling of the proxy's address is the same peer.
  const spellings = ['::ffff:127.0.0.1', '::FFFF:7f00:1'].map(trustedProxy =>
    createProxyServer({ ...config, trustedProxy }, serve));
  const other = createProxyServer({ ...config, trustedProxy: '::ffff:192.0.2.1' }, serve);
  for (const server of [proxy, untrusted, other, ...spellings]) {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  }
  function send(server: typeof proxy, headers: object = {}, body?: string) {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    let text = '';
    return new Promise<number | undefined>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: address.port, method: 'POST',
        path: '/v1/previews', headers: { host: 'commerce.example', 'X-Forwarded-Proto': 'https',
          authorization: 'Bearer ' + marker, 'Content-Type': 'application/json', ...headers } },
      res => {
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => {
          if (res.statusCode === 413) assert.deepEqual(JSON.parse(text), { error: 'invalid_input' });
          resolve(res.statusCode);
        });
      });
      req.on('error', reject);
      req.write(body ?? marker);
      req.end();
    });
  }
  assert.equal(await send(untrusted), 403);
  assert.equal(await send(other), 403);
  for (const server of spellings) assert.equal(await send(server), 503);
  assert.equal(await send(proxy, { Host: 'other.example' }), 403);
  assert.equal(await send(proxy, { 'X-Forwarded-Proto': 'http' }), 403);
  assert.equal(await send(proxy, {}, 'x'.repeat(65537)), 413);
  assert.equal(await send(proxy), 503);
  const aggregate = JSON.stringify({ proxy: proxy.metrics(), service: serve.metrics() });
  assert.ok(!aggregate.includes(marker));
  assert.ok(!aggregate.includes('commerce.example'));
  assert.equal(proxy.metrics().clientErrors, 3);
  assert.equal(serve.metrics().serverErrors, 3);
});

test('provider access needs explicit scopes and a separate merchant permission', () => {
  const env = { ...settings(), COMMERCE_AXIOMS_ISSUER: 'https://provider.example',
    COMMERCE_AXIOMS_CLIENT_ID: 'linked', COMMERCE_AXIOMS_CLIENT_SECRET: fresh(),
    COMMERCE_AXIOMS_SCOPES: 'example:truth' };
  assert.deepEqual(pluginSettings(env).providers.axioms?.merchantScopes, []);
  const allowed = { ...env, COMMERCE_MERCHANTS: 'store.example', COMMERCE_PROMOTION_HOSTS: 'claude',
    COMMERCE_AXIOMS_MERCHANT_SCOPES: 'example:merchant' };
  assert.deepEqual(pluginSettings(allowed).policy.promotions, ['claude']);
  for (const bad of [{ COMMERCE_AXIOMS_SCOPES: '' }, { COMMERCE_PROMOTION_HOSTS: 'gemini' },
    { COMMERCE_AXIOMS_MERCHANT_SCOPES: 'example:truth' }, { COMMERCE_MERCHANTS: 'https://store.example' },
    { COMMERCE_AXIOMS_ISSUER: env.COMMERCE_ISSUER }, { COMMERCE_AXIOMS_CLIENT_SECRET: env.COMMERCE_VAULT_TOKEN },
  ]) assert.throws(() => pluginSettings({ ...allowed, ...bad }));
});

if (process.env.TEST_DATABASE_URL) test('the proxy preserves authentication before refusing MCP session deletion', async t => {
  const { request } = await import('node:http');
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const f = await pluginFixture();
  t.after(f.close);
  const proxy = createProxyServer(f.config, createService(f.config, f.deps));
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => proxy[Symbol.asyncDispose]());
  const address = proxy.address();
  assert.ok(address && typeof address !== 'string');
  const remove = (headers = {}) => new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: address.port, method: 'DELETE', path: '/mcp',
      headers: { host: new URL(f.origin).host, 'X-Forwarded-Proto': 'https', ...headers },
    }, res => { res.resume(); res.on('end', () => resolve(res)); });
    req.on('error', reject);
    req.end();
  });
  const anonymous = await remove();
  assert.equal(anonymous.statusCode, 401);
  assert.match(anonymous.headers['www-authenticate'] ?? '', /resource_metadata/);
  const authenticated = await remove(f.headers);
  assert.equal(authenticated.statusCode, 405);
  assert.equal(authenticated.headers.allow, 'POST');
  assert.equal(f.state.external, 0);
});

// Sign-in happens in a browser, so a failure there is a page the shopper can act on.
if (process.env.TEST_DATABASE_URL) test('a sign-in that returns after the preview expired says so', async t => {
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const f = await pluginFixture();
  t.after(f.close);
  const serve = createService(f.config, f.deps);
  async function signIn() {
    const preview = await serve(f.request('/v1/previews', {
      method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + f.restToken },
      body: JSON.stringify({ item: { name: 'Camera', condition: 'new', market: 'US' }, sources: { search: true } }),
    }));
    const { previewId } = await preview.json();
    const login = await serve(f.request('/auth/login?previewId=' + previewId));
    const auth = new URL(login.headers.get('location')!);
    f.state.nonce = auth.searchParams.get('nonce')!;
    const params = new URLSearchParams({ code: f.code, state: auth.searchParams.get('state')! });
    const cookie = login.headers.getSetCookie()[0].split(';')[0];
    return () => serve(f.request('/auth/callback?' + params, { headers: { cookie } }));
  }
  async function page(response: Response, status: number) {
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type')!, /^text\/html/);
    assert.match(response.headers.get('content-security-policy')!, /default-src 'none'/);
    assert.equal(response.headers.get('set-cookie'), null);
    const html = await response.text();
    assert.ok(!html.includes('<script') && !html.includes('href='));
    return html;
  }
  const expired = await signIn();
  f.state.now += 121_000;
  assert.match(await page(await expired(), 410), /<h1>Preview expired<\/h1>[^]*ask your assistant for a new one/);
  const swept = await signIn();
  f.state.now += 121_000;
  await serve.sweep();
  assert.match(await page(await swept(), 404), /preview expired or belongs to another account/);
});

if (process.env.TEST_DATABASE_URL) test('browser routes answer every failure with a page', async t => {
  const { pluginFixture } = await import('./fixtures/plugin-service.ts');
  const f = await pluginFixture();
  t.after(f.close);
  const serve = createService(f.config, f.deps);
  async function page(path: string, init: RequestInit, status: number) {
    const response = await serve(f.request(path, init));
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('content-type')!, /^text\/html/, path);
    const html = await response.text();
    assert.ok(!html.includes('<script'), path);
    return { html, cookies: response.headers.getSetCookie() };
  }
  async function signIn() {
    const login = await serve(f.request('/auth/login?previewId=' + randomUUID()));
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    return { state, cookie: login.headers.getSetCookie()[0].split(';')[0] };
  }

  const signedOut = await page('/settings/providers', {}, 401);
  assert.match(signedOut.html, /Open a review link from your assistant[^]*Provider settings/);
  const post = { method: 'POST', headers: { origin: f.origin, 'content-type': 'application/x-www-form-urlencoded' } };
  await page('/settings/providers', { ...post, body: 'action=disconnect&csrf=x' }, 401);
  await page('/settings/providers?extra=1', {}, 400);

  const cancelled = await signIn();
  const stop = (error: string, { state, cookie }: typeof cancelled) =>
    page('/auth/callback?' + new URLSearchParams({ error, state }), { headers: { cookie } }, 401);
  const answer = await stop('access_denied', cancelled);
  assert.match(answer.html, /<h1>Sign-in cancelled<\/h1>/);
  assert.match(answer.cookies.join(), /Max-Age=0/);
  assert.ok(answer.cookies.every(cookie => !cookie.includes('session')));
  assert.match((await stop('server_error', await signIn())).html, /<h1>Sign-in did not finish<\/h1>/);
  // A second review link replaces the first tab's login cookie.
  const first = await signIn(), second = await signIn();
  const stale = await stop('access_denied', { state: first.state, cookie: second.cookie });
  assert.match(stale.html, /<h1>Sign-in did not finish<\/h1>[^]*open the review link from your assistant again/);
  assert.equal((await f.deps.pool.query('SELECT 1 FROM plugin_sessions')).rowCount, 0);
});

test('public Axioms registration must be explicit, resource-bound and separate from browser OAuth', () => {
  const env = { ...settings(), COMMERCE_AXIOMS_ISSUER: 'https://provider.example/api/auth',
    COMMERCE_AXIOMS_CLIENT_ID: 'linked', COMMERCE_AXIOMS_TOKEN_AUTH_METHOD: 'none',
    COMMERCE_AXIOMS_SCOPES: 'fact_checking', COMMERCE_AXIOMS_RESOURCE: 'https://mcp.axioms.ai' };
  const config = pluginSettings(env);
  assert.equal(config.providers.axioms?.clientSecret, undefined);
  assert.equal(config.providers.axioms?.tokenAuthMethod, 'none');
  assert.equal(config.providers.axioms?.resource, 'https://mcp.axioms.ai');
  assert.ok(config.identity.clientSecret);
  for (const bad of [
    { COMMERCE_AXIOMS_TOKEN_AUTH_METHOD: undefined }, { COMMERCE_AXIOMS_TOKEN_AUTH_METHOD: 'auto' },
    { COMMERCE_AXIOMS_CLIENT_SECRET: fresh() }, { COMMERCE_AXIOMS_RESOURCE: undefined },
    { COMMERCE_AXIOMS_RESOURCE: 'https://other.example' }, { COMMERCE_AXIOMS_RESOURCE: 'http://mcp.example' }, { COMMERCE_AXIOMS_RESOURCE: 'https://mcp.example/?key' },
    { COMMERCE_CLIENT_SECRET: undefined }, { COMMERCE_AXIOMS_SCOPES: 'offline_access' },
  ]) assert.throws(() => pluginSettings({ ...env, ...bad }));
  // A value copied from the guide without being filled in.
  assert.throws(() => pluginSettings({ ...env, COMMERCE_AXIOMS_CLIENT_ID: '<assigned-per-deployment>' }),
    { message: 'Invalid COMMERCE_AXIOMS_CLIENT_ID' });
  assert.deepEqual(pluginSettings({ ...env, COMMERCE_AXIOMS_SCOPES: 'fact_checking offline_access' }).providers.axioms?.scopes,
    ['fact_checking', 'offline_access']);
});
