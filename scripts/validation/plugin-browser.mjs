// Example data. Chromium reaches only the ephemeral HTTPS server on loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { calculatePKCECodeChallenge } from 'openid-client';
import { sellerPlan } from '../../src/discovery-sellers.ts';
import { createService } from '../../src/plugin/service.ts';
import { createProxyServer } from '../../src/plugin/start.ts';
import { pluginFixture } from '../../test/fixtures/plugin-service.ts';
import { html, ld, product } from '../../test/fixtures/retailer-metadata.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const item = { name: 'Sony a7 V body only', market: 'US', condition: 'new' };
const pages = sellerPlan({ ...item, currency: 'USD' }, {}).pages;
const provider = 'https://provider.example';
// A provider may sign people in on another site.
const signIn = 'https://login.example/start';

async function launch(t, f, serve, posts, { link, authorize }) {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'key.pem');
  const cert = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-subj', '/CN=commerce.example', '-days', '1', '-keyout', file], { stdio: ['ignore', 'pipe', 'ignore'] });
  const upstream = createProxyServer(f.config, serve);
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const server = createServer({ key: readFileSync(file), cert }, (req, res) => {
    const url = new URL('https://' + req.headers.host + req.url);
    if (url.pathname === '/favicon.ico') return res.writeHead(204).end();
    if (link && url.origin === 'https://chat.example') {
      return res.writeHead(200, { 'Content-Type': 'text/html' })
        .end('<p>Example data</p><a target="_blank" rel="noreferrer" href="' + link() + '">Review</a>');
    }
    if (url.origin === f.config.identity.issuer && url.pathname === '/authorize') {
      assert.ok(!req.headers.referer);
      f.state.nonce = url.searchParams.get('nonce');
      const params = new URLSearchParams({ state: url.searchParams.get('state'), code: f.code });
      return res.writeHead(303, { location: f.origin + '/auth/callback?' + params }).end();
    }
    if (authorize && url.origin === provider && url.pathname === '/authorize') {
      assert.ok(req.method === 'GET' && !req.headers.referer);
      return res.writeHead(303, { location: signIn + url.search }).end();
    }
    if (authorize && url.origin + url.pathname === signIn) {
      assert.ok(req.method === 'GET' && !req.headers.referer);
      return res.writeHead(303, { location: authorize(url.searchParams) }).end();
    }
    assert.equal(url.origin, f.origin);
    if (req.method === 'POST') {
      assert.ok(req.headers.referer === f.origin + '/');
      assert.equal(req.headers.origin, f.origin);
      posts.push(url.pathname.startsWith('/review/') ? 'review' : 'settings');
    }
    const proxy = request({
      host: '127.0.0.1', port: upstream.address().port, path: req.url, method: req.method,
      headers: { ...req.headers, 'x-forwarded-proto': 'https' },
    }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    proxy.on('error', () => res.writeHead(502).end());
    req.pipe(proxy);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP *.example 127.0.0.1:' + server.address().port + ', MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  return browser.newContext({ javaScriptEnabled: false, ignoreHTTPSErrors: true });
}

async function call(f, serve, name, args) {
  const res = await serve(f.rpc('tools/call', { name: 'commerce_' + name, arguments: args }));
  assert.equal(res.status, 200);
  const { result } = await res.json();
  assert.ok(!result.isError);
  return result.structuredContent;
}

// Only the authorization redirect goes through Chromium. The fixture handles discovery
// and token requests in memory. The MCP resource is an identifier and is never fetched.
function axiomsFixture(f, method) {
  const publicClient = method === 'none';
  const resource = 'https://mcp.axioms.ai';
  const issuer = provider + '/api/auth';
  const redirectUri = f.origin + '/settings/providers/callback';
  const random = () => randomBytes(32).toString('hex');
  const clientSecret = random(), code = random();
  const grants = [];
  let challenge, access, refresh;
  f.config.providers.axioms = {
    issuer, redirectUri, clientId: 'provider', scopes: ['fact_checking'], merchantScopes: [],
    ...(publicClient ? { tokenAuthMethod: method, resource } : { clientSecret }),
  };
  function checkResource(params) {
    assert.ok(publicClient ? params.getAll('resource').length === 1 && params.get('resource') === resource
      : !params.has('resource'));
    assert.ok(!params.has('client_secret'));
  }
  function authorize(params) {
    checkResource(params);
    assert.ok(params.get('client_id') === 'provider' && params.get('redirect_uri') === redirectUri);
    assert.ok(params.get('scope') === 'fact_checking' && params.get('response_type') === 'code');
    assert.ok(params.get('code_challenge_method') === 'S256' && params.get('state'));
    challenge = params.get('code_challenge');
    return redirectUri + '?' + new URLSearchParams({ code, state: params.get('state') });
  }
  f.state.provider = async req => {
    if (req.url === provider + '/.well-known/oauth-authorization-server/api/auth') {
      return Response.json({ issuer, authorization_endpoint: provider + '/authorize', token_endpoint: provider + '/token',
        code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: [method] });
    }
    assert.ok(req.method === 'POST' && req.url === provider + '/token');
    const form = new URLSearchParams(await req.text());
    checkResource(form);
    const auth = req.headers.get('authorization');
    if (publicClient) assert.ok(auth === null && form.get('client_id') === 'provider');
    else assert.ok(auth === 'Basic ' + Buffer.from('provider:' + clientSecret).toString('base64'));
    if (form.get('grant_type') === 'authorization_code') {
      assert.ok(form.get('code') === code && form.get('redirect_uri') === redirectUri);
      assert.ok(challenge && await calculatePKCECodeChallenge(form.get('code_verifier')) === challenge);
    } else {
      assert.ok(form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === refresh);
      assert.ok(form.get('scope') === 'fact_checking');
    }
    grants.push(form.get('grant_type'));
    access = random();
    refresh = random();
    return Response.json({ access_token: access, refresh_token: refresh, expires_in: 300, token_type: 'Bearer' });
  };
  async function checkConnected(page) {
    assert.ok(page.url() === f.origin + '/settings/providers');
    assert.ok(await page.getByText('Connected', { exact: true }).isVisible());
    assert.equal(f.state.secrets.size, 1);
    const [saved] = f.state.secrets.values();
    assert.ok(saved.value === access && saved.refreshToken === refresh);
  }
  return { authorize, grants, checkConnected };
}

for (const profile of ['managed', 'self-hosted']) {
  test('Chromium review, cancellation and disconnect with example data on ' + profile, async t => {
    const f = await pluginFixture(profile);
    t.after(f.close);
    const serve = createService(f.config, f.deps);
    f.state.provider = async req => {
      const page = pages.find(p => p.url === req.url);
      assert.ok(page && req.method === 'GET');
      return html(ld(product(page.sku, { itemCondition: 'https://schema.org/NewCondition' })));
    };
    let link;
    const posts = [];
    const context = await launch(t, f, serve, posts, { link: () => link });
    const chat = await context.newPage();
    for (const action of ['cancel', 'confirm']) {
      const plan = await call(f, serve, 'preview', { item, sources: { sellers: true } });
      link = plan.reviewUrl;
      await chat.goto('https://chat.example/');
      const [tab] = await Promise.all([context.waitForEvent('page'), chat.getByRole('link').press('Enter')]);
      tab.setDefaultTimeout(5000);
      await tab.locator('button[value=confirm]').waitFor();
      assert.equal(f.state.external, 0);
      await tab.keyboard.press('Tab');
      if (action === 'cancel') await tab.keyboard.press('Tab');
      assert.ok(await tab.locator('button[value=' + action + ']:focus').count());
      await Promise.all([tab.waitForNavigation(), tab.keyboard.press('Enter')]);
      const refs = { previewId: plan.previewId };
      const result = await call(f, serve, 'research', refs);
      assert.equal(result.state, action === 'cancel' ? 'cancelled' : 'complete');
      assert.deepEqual(await call(f, serve, 'research', refs), result);
      assert.equal(f.state.external, action === 'cancel' ? 0 : pages.length);
      await tab.close();
      await chat.bringToFront();
    }
    const settings = await context.newPage();
    await settings.setViewportSize({ width: 390, height: 844 });
    await settings.goto(f.origin + '/settings/providers');
    const [field, column] = await Promise.all(['input[name=key]', 'main'].map(s => settings.locator(s).boundingBox()));
    assert.ok(field.x >= column.x && field.x + field.width <= column.x + column.width, 'key field leaves the column');
    await settings.locator('input[name=key]').fill('pplx-' + randomBytes(16).toString('hex'));
    await settings.locator('button[value=perplexity]').click();
    assert.equal(f.state.secrets.size, 1);
    await settings.locator('button[value=disconnect]').click();
    assert.equal(f.state.secrets.size, 0);
    assert.equal((await serve(f.rpc('tools/list'))).status, 401);
    assert.deepEqual(posts, ['review', 'review', 'settings', 'settings']);
    assert.equal(f.state.external, pages.length);
  });

  for (const method of ['none', 'client_secret_basic']) {
    test(`Chromium connects, renews and disconnects Axioms on ${profile} with ${method}`, async t => {
      const f = await pluginFixture(profile);
      t.after(f.close);
      const { authorize, grants, checkConnected } = axiomsFixture(f, method);
      const serve = createService(f.config, f.deps);
      const posts = [];
      const context = await launch(t, f, serve, posts, { authorize });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const plan = await call(f, serve, 'preview', { item, sources: { sellers: true } });
      await page.goto(plan.reviewUrl);
      await page.getByRole('link', { name: 'Provider settings' }).click();
      assert.equal(f.state.external, 0);
      await page.locator('button[value=axioms]').click();
      await page.getByText('Connected', { exact: true }).waitFor();
      assert.deepEqual(grants, ['authorization_code']);
      await checkConnected(page);
      await page.locator('button[value=refresh]').click();
      assert.deepEqual(grants, ['authorization_code', 'refresh_token']);
      await checkConnected(page);
      await page.locator('button[value=disconnect]').click();
      assert.ok(await page.getByRole('heading', { name: 'Disconnected' }).isVisible());
      // Initial authorization, callback and renewal each discover the issuer. Only the last two exchange tokens.
      assert.equal(f.state.external, 5);
      assert.equal(f.state.secrets.size, 0);
      assert.equal((await serve(f.rpc('tools/list'))).status, 401);
      assert.deepEqual(posts, ['settings', 'settings', 'settings']);
    });
  }
}
