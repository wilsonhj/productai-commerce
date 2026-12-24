// Example data. Only the loopback adapter, Caddy and disposable PostgreSQL use sockets.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createService, maxRequestBytes } from '../../src/plugin/service.ts';
import { createProxyServer } from '../../src/plugin/start.ts';
import { pluginFixture } from '../../test/fixtures/plugin-service.ts';

const loopback = '127.0.0.1';
const queryMarker = 'edge-query-canary';
const authMarker = 'edge-authorization-canary';
const source = readFileSync(new URL('../../deploy/pilot/Caddyfile', import.meta.url), 'utf8');

// Replace exactly one passage, so a changed Caddyfile cannot turn an override into a no-op.
function replace(text, from, to) {
  assert.equal(text.split(from).length, 2, 'Update the edge test for the changed Caddyfile: ' + from);
  return text.replace(from, () => to);
}

async function listen(server, address) {
  server.listen(0, address);
  await once(server, 'listening');
  return server.address().port;
}

async function send(options, path, method = 'GET', headers = {}, body) {
  const client = options.ca ? https : http;
  const request = client.request({ ...options, agent: false, path, method, headers: { host: options.servername, ...headers },
    signal: AbortSignal.any([AbortSignal.timeout(5000), options.signal].filter(Boolean)) });
  request.end(body ?? (method === 'POST' ? '{}' : undefined));
  const [res] = await once(request, 'response');
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  const pairs = Object.entries(res.headersDistinct).flatMap(([key, values]) => values.map(value => [key, value]));
  return new Response(Buffer.concat(chunks), { status: res.statusCode, headers: pairs });
}

async function startProxy(dir, config, origin, port) {
  const child = spawn('caddy', ['run', '--adapter', 'caddyfile', '--config', '-'], {
    cwd: dir, env: { PATH: process.env.PATH, HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir, COMMERCE_ORIGIN: origin },
  });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { logs += data; });
  await once(child, 'spawn');
  const closed = once(child, 'close');
  child.stdin.end(config);
  async function stop() {
    child.kill();
    await closed;
    return logs;
  }

  // Trust only this temporary CA. Never install it or disable certificate verification.
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    await delay(50);
    try {
      const ca = readFileSync(join(dir, 'caddy/pki/authorities/local/root.crt'));
      const options = { ca, host: loopback, port, servername: new URL(origin).hostname };
      await send(options, '/');
      return { options, stop };
    } catch (error) {
      if (!['ENOENT', 'ECONNREFUSED', 'EPROTO'].includes(error.code)) {
        await stop();
        throw error;
      }
    }
  }
  assert.fail('Caddy did not serve local TLS. Check the pinned binary and Caddyfile.\n' + await stop());
}

test('the deployed Caddy settings fit a private, slow research call', () => {
  const { admin, logging, apps: { http: { servers }, tls } } = JSON.parse(execFileSync('caddy',
    ['adapt', '--adapter', 'caddyfile', '--config', '-'],
    { input: source, env: { PATH: process.env.PATH, HOME: tmpdir(), COMMERCE_ORIGIN: 'https://managed.commerce.example' } }));
  assert.equal(admin.disabled, true);
  assert.deepEqual(logging, { logs: { default: { exclude: ['http.log', 'http.handlers'] } } });
  assert.deepEqual(tls.automation.policies.map(policy => policy.issuers),
    [[{ module: 'acme', challenges: { http: { disabled: true } } }]]);
  const [server, ...others] = Object.values(servers);
  assert.equal(others.length, 0);
  assert.deepEqual(server.listen, [':443']);
  assert.deepEqual(server.automatic_https, { disable_redirects: true });
  assert.equal(server.logs, undefined, 'Access logs contain request data');
  assert.ok(server.write_timeout > 180e9, 'A research call can take three minutes');
  assert.equal(server.max_header_bytes, 16 * 1024);
  const handlers = server.routes.flatMap(site => site.handle).flatMap(site => site.routes).flatMap(route => route.handle);
  assert.equal(handlers.find(h => h.handler === 'request_body').max_size, maxRequestBytes);
  // No response timeout, connection reuse or retry between Caddy and the plugin.
  const proxy = handlers.find(h => h.handler === 'reverse_proxy');
  assert.deepEqual(proxy.transport, { protocol: 'http', keep_alive: { enabled: false } });
  assert.deepEqual(proxy.load_balancing, {});
});

test('the TLS edge preserves Commerce discovery after restart', async t => {
  const f = await pluginFixture();
  t.after(f.close);
  const { origin, config } = f;
  const issuer = config.identity.issuer;
  const serve = createService(config, f.deps);
  const dir = mkdtempSync(join(tmpdir(), 'commerce-edge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const listener = createServer();
  const port = await listen(listener, loopback);
  await new Promise(resolve => listener.close(resolve));

  let attempts, response, fail;
  const upstream = createProxyServer(config, async request => {
    if (!request.url.includes(queryMarker)) return serve(request);
    attempts++;
    assert.equal(request.headers.get('authorization'), 'Bearer ' + authMarker);
    fail();
    return new Promise(() => {}); // The fault already ended this response.
  });
  upstream.on('request', (req, res) => { if (req.url.includes(queryMarker)) response = res; });
  const upstreamPort = await listen(upstream, loopback);
  t.after(() => upstream.close());

  // Break requests after dispatch. Each must reach the plugin once.
  async function breakRequests(options) {
    const headers = { authorization: 'Bearer ' + authMarker };
    for (const [method, path] of [['POST', '/mcp?probe='], ['GET', '/auth/callback?code=']]) {
      attempts = 0;
      fail = () => response.destroy();
      const lost = await send(options, path + queryMarker, method, headers);
      assert.equal(lost.status, 502);
      assert.equal(lost.headers.get('cache-control'), 'no-store');
      assert.equal(attempts, 1);

      fail = () => response.writeHead(200, { 'Content-Length': 2 }).write('x', () => response.destroy());
      await assert.rejects(send(options, path + queryMarker, method, headers));
      assert.equal(attempts, 2);

      const caller = new AbortController();
      let closed;
      fail = () => { closed = once(response, 'close'); caller.abort(); };
      await assert.rejects(send({ ...options, signal: caller.signal }, path + queryMarker, method, headers));
      await closed;
      assert.equal(attempts, 3);
    }
  }

  // Same adapter and trust rule, with a different trusted proxy than this peer.
  const direct = createProxyServer({ ...config, trustedProxy: '127.0.0.2' }, serve);
  const directPort = await listen(direct, loopback);
  t.after(() => direct.close());

  // Override only listeners, certificate issuance and the Docker DNS address.
  const local = replace(replace(source, 'plugin:3000', loopback + ':' + upstreamPort),
    'cert_issuer acme {\n\t\tdisable_http_challenge\n\t}', `local_certs
    skip_install_trust
    default_bind 127.0.0.1
    https_port ${port}`);
  const metadataPath = '/.well-known/oauth-protected-resource/mcp';
  let firstCA, logs = '';
  for (let pass = 0; pass < 2; pass++) {
    const { options, stop } = await startProxy(dir, local, origin, port);
    try {
      firstCA ??= options.ca;
      assert.ok(firstCA.equals(options.ca), 'Caddy lost certificate storage on restart');
      const challenge = await send(options, '/mcp', 'POST', {
        forwarded: 'proto=http', 'x-forwarded-host': 'wrong.example', 'x-forwarded-proto': ['http', 'http'],
      });
      assert.equal(challenge.status, 401);
      assert.ok(challenge.headers.get('www-authenticate')?.includes(origin + metadataPath));
      assert.equal(challenge.headers.get('cache-control'), 'no-store');
      const discovery = await send(options, metadataPath);
      assert.equal(discovery.status, 200);
      const metadata = await discovery.json();
      assert.equal(metadata.resource, origin + '/mcp');
      assert.deepEqual(metadata.authorization_servers, [issuer]);
      const untrustedPeer = await send({ host: loopback, port: directPort, servername: options.servername },
        metadataPath, 'GET', { 'x-forwarded-proto': 'https' });
      assert.equal(untrustedPeer.status, 403);
      assert.equal((await send(options, metadataPath, 'GET', { host: 'wrong.example' })).status, 421);
      assert.equal((await send(options, metadataPath, 'GET', { origin: 'https://wrong.example' })).status, 403);
      const oversized = await send(options, '/' + 'x'.repeat(8192));
      assert.equal(oversized.status, 414);
      assert.equal(oversized.headers.get('cache-control'), 'no-store');

      // Exercise authorization, both session cookies, Origin and redirects through Caddy.
      const viaEdge = async request => send(options, request.url.slice(origin.length), request.method,
        Object.fromEntries(request.headers), Buffer.from(await request.arrayBuffer()));
      const preview = await viaEdge(f.rpc('tools/call', { name: 'commerce_preview', arguments: {
        item: { name: 'Camera', condition: 'new', market: 'US' }, sources: { search: true },
      } }));
      assert.equal(preview.status, 200);
      const { result } = await preview.json();
      assert.ok(result.structuredContent?.previewId);
      assert.equal((await f.review(viaEdge, result.structuredContent.previewId, 'cancel')).status, 200);

      await breakRequests(options);
      const metrics = JSON.stringify([upstream.metrics(), serve.metrics()]);
      assert.ok(!metrics.includes(queryMarker) && !metrics.includes(authMarker));
      assert.equal(f.state.external, 0);
    } finally {
      logs += await stop();
    }
  }
  assert.ok(!logs.includes(queryMarker) && !logs.includes(authMarker), 'Caddy logged request data');
  assert.ok(logs.includes('certificate obtained successfully'), 'Caddy hid certificate events');

  // Control: without the exclusion, the same faults must expose the query.
  const { options, stop } = await startProxy(dir, replace(local, 'exclude http.log http.handlers', ''), origin, port);
  try { await breakRequests(options); } finally { logs = await stop(); }
  assert.ok(logs.includes(queryMarker), 'The log check cannot detect a leak');
});
