// Example data. Chromium reaches only the ephemeral HTTPS server on loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sellerPlan } from '../../src/discovery-sellers.ts';
import { createService } from '../../src/plugin/service.ts';
import { pluginFixture } from '../../test/fixtures/plugin-service.ts';
import { html, ld, product } from '../../test/fixtures/retailer-metadata.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const item = { name: 'Sony a7 V body only', market: 'US', condition: 'new' };
const pages = sellerPlan({ ...item, currency: 'USD' }, {}).pages;

async function launch(t, handler) {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'key.pem');
  const cert = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-subj', '/CN=commerce.example', '-days', '1', '-keyout', file], { stdio: ['ignore', 'pipe', 'ignore'] });
  const server = createServer({ key: readFileSync(file), cert }, async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await handler(new Request('https://' + req.headers.host + req.url, {
        headers: req.headers, method: req.method, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      const headers = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP *.example 127.0.0.1:' + server.address().port + ', MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  return browser.newContext({ javaScriptEnabled: false, ignoreHTTPSErrors: true });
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
    const context = await launch(t, async req => {
      const url = new URL(req.url);
      if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
      if (url.origin === 'https://chat.example') {
        return html('<p>Example data</p><a target="_blank" rel="noreferrer" href="' + link + '">Review</a>');
      }
      if (url.origin === f.config.identity.issuer && url.pathname === '/authorize') {
        assert.ok(!req.headers.has('referer'));
        f.state.nonce = url.searchParams.get('nonce');
        return Response.redirect(f.origin + '/auth/callback?' + new URLSearchParams({
          state: url.searchParams.get('state'), code: f.code,
        }), 303);
      }
      assert.equal(url.origin, f.origin);
      if (req.method === 'POST') {
        assert.ok(req.headers.get('referer') === f.origin + '/');
        assert.equal(req.headers.get('origin'), f.origin);
        posts.push(url.pathname.startsWith('/review/') ? 'review' : 'settings');
      }
      return serve(req);
    });
    const call = async (name, args) => {
      const res = await serve(f.rpc('tools/call', { name: 'commerce_' + name, arguments: args }));
      assert.equal(res.status, 200);
      const { result } = await res.json();
      assert.ok(!result.isError);
      return result.structuredContent;
    };
    const chat = await context.newPage();
    for (const action of ['cancel', 'confirm']) {
      const plan = await call('preview', { item, sources: { sellers: true } });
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
      const result = await call('research', refs);
      assert.equal(result.state, action === 'cancel' ? 'cancelled' : 'complete');
      assert.deepEqual(await call('research', refs), result);
      assert.equal(f.state.external, action === 'cancel' ? 0 : pages.length);
      await tab.close();
      await chat.bringToFront();
    }
    const settings = await context.newPage();
    await settings.goto(f.origin + '/settings/providers');
    await settings.locator('input[name=key]').fill('pplx-' + randomBytes(16).toString('hex'));
    await settings.locator('button[value=perplexity]').click();
    assert.equal(f.state.secrets.size, 1);
    await settings.locator('button[value=disconnect]').click();
    assert.equal(f.state.secrets.size, 0);
    assert.equal((await serve(f.rpc('tools/list'))).status, 401);
    assert.deepEqual(posts, ['review', 'review', 'settings', 'settings']);
    assert.equal(f.state.external, pages.length);
  });
}
