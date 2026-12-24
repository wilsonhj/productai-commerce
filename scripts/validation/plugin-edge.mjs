// Example data. Only the loopback adapter, Caddy and disposable PostgreSQL use sockets.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createService } from '../../src/plugin/service.ts';
import { createProxyServer } from '../../src/plugin/start.ts';
import { pluginFixture } from '../../test/fixtures/plugin-service.ts';

const loopback = '127.0.0.1';
const queryMarker = 'edge-query-canary';
const authMarker = 'edge-authorization-canary';
const failurePath = '/mcp?probe=' + queryMarker;

async function listen(server, address) {
  server.listen(0, address);
  await once(server, 'listening');
  return server.address().port;
}

async function send(options, path, method = 'GET', headers = {}, body) {
  const client = options.ca ? https : http;
  const request = client.request({ ...options, agent: false, path, method, headers: { host: options.servername, ...headers },
    signal: AbortSignal.timeout(5000) });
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
    assert.ok(!logs.includes(queryMarker) && !logs.includes(authMarker), 'Caddy logged request data');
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
  await stop();
  assert.fail('Caddy did not serve local TLS. Check the pinned binary and Caddyfile.');
}

test('the TLS edge preserves Commerce discovery after restart', async t => {
  const f = await pluginFixture();
  t.after(f.close);
  const { origin, config } = f;
  const issuer = config.identity.issuer;
  const serve = createService(config, f.deps);
  const dir = mkdtempSync(join(tmpdir(), 'commerce-edge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(new URL('../../deploy/pilot/Caddyfile', import.meta.url), 'utf8');
  const listener = createServer();
  const port = await listen(listener, loopback);
  await new Promise(resolve => listener.close(resolve));

  let postAttempts = 0;
  let sawAuthorization = false;
  let dropConnection;
  const upstream = createProxyServer(config, async request => {
    if (request.method === 'POST' && request.url === origin + failurePath) {
      postAttempts++;
      sawAuthorization = request.headers.get('authorization') === 'Bearer ' + authMarker;
      dropConnection(); // Simulate a lost response after dispatch.
      return new Response(null, { status: 503 });
    }
    return serve(request);
  });
  upstream.on('request', (req, res) => {
    if (req.url === failurePath) dropConnection = () => res.destroy();
  });
  const upstreamPort = await listen(upstream, loopback);
  t.after(() => upstream.close());

  // Same adapter and trust rule, reached directly from the IPv6 loopback peer.
  const direct = createProxyServer(config, serve);
  const directPort = await listen(direct, '::1');
  t.after(() => direct.close());

  // Override only listeners, certificate issuance and the Docker DNS address.
  assert.ok(source.startsWith('{\n') && source.includes('plugin:3000') && source.includes('auto_https disable_redirects'));
  const local = `{
    local_certs
    skip_install_trust
    default_bind 127.0.0.1
    https_port ${port}
` + source.slice(2).replace('plugin:3000', loopback + ':' + upstreamPort);
  const metadataPath = '/.well-known/oauth-protected-resource/mcp';
  let firstCA;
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
      const untrustedPeer = await send({ host: '::1', port: directPort, servername: options.servername },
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

      postAttempts = 0;
      const failure = await send(options, failurePath, 'POST', { authorization: 'Bearer ' + authMarker });
      assert.equal(failure.status, 502);
      assert.equal(failure.headers.get('cache-control'), 'no-store');
      assert.equal(postAttempts, 1);
      assert.ok(sawAuthorization);
      const metrics = JSON.stringify([upstream.metrics(), serve.metrics()]);
      assert.ok(!metrics.includes(queryMarker) && !metrics.includes(authMarker));
      assert.equal(f.state.external, 0);
    } finally {
      await stop();
    }
  }
});
