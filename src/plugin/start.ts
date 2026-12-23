import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { Pool } from 'pg';
import { pluginSettings } from '../pilot.ts';
import { createMetrics } from './metrics.ts';
import type { ServiceConfig } from './ports.ts';
import { createService, maxRequestBytes, oversize } from './service.ts';

// The TLS terminator is the only trusted hop. Neither forwarded addresses nor
// user-provided URLs select an origin. Keep access logs free of request data.
export function createProxyServer(config: ServiceConfig, serve: (request: Request) => Promise<Response>) {
  const metrics = createMetrics();
  const expected = new URL(config.origin).host;
  // BlockList compares addresses, not text, so ::ffff:127.0.0.1 and 127.0.0.1 are one peer.
  const family = (ip: string) => isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  const proxy = new BlockList();
  proxy.addAddress(config.trustedProxy, family(config.trustedProxy));
  const server = createServer({ maxHeaderSize: 16_384, headersTimeout: 10_000, requestTimeout: 30_000 },
    async (req, res) => {
      const start = performance.now();
      res.on('finish', () => metrics.response(res.statusCode, performance.now() - start));
      const reject = (status: number) => {
        req.resume();
        res.writeHead(status, { Connection: 'close', 'Cache-Control': 'no-store' }).end();
      };
      const tooLarge = async () => {
        const response = oversize(new URL(config.origin + req.url).pathname);
        req.resume();
        res.writeHead(413, { ...Object.fromEntries(response.headers), Connection: 'close', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff' }).end(Buffer.from(await response.arrayBuffer()));
      };
      try {
        const peer = req.socket.remoteAddress ?? '';
        const fields = req.headersDistinct;
        if (!proxy.check(peer, family(peer)) || req.headers.host !== expected ||
            req.headers['x-forwarded-proto'] !== 'https' || fields.forwarded || fields['x-forwarded-host'] ||
            ['host', 'authorization', 'content-type', 'origin', 'cookie'].some(key => (fields[key]?.length ?? 0) > 1)) {
          return reject(403);
        }
        const { method, url } = req;
        if (!url || url.length > 8192 || !/^\/(?!\/)/.test(url) || /[\\#]/.test(url) ||
            URL.parse(config.origin + url)?.href !== config.origin + url) return reject(400);
        // Stateless MCP authenticates session deletion before replying with Allow: POST.
        if (method !== 'GET' && method !== 'POST' && !(method === 'DELETE' && url === '/mcp')) return reject(405);
        if (Number(req.headers['content-length']) > maxRequestBytes) return await tooLarge();
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > maxRequestBytes) return await tooLarge();
          chunks.push(chunk);
        }
        if (method !== 'POST' && size) return reject(400);
        const headers = new Headers();
        for (const [key, values] of Object.entries(fields)) {
          if (values) for (const value of values) headers.append(key, value);
        }
        const request = new Request(config.origin + url, { method, headers,
          body: method === 'POST' ? Buffer.concat(chunks) : undefined });
        const response = await serve(request);
        res.statusCode = response.status;
        for (const [key, value] of response.headers) {
          if (key !== 'set-cookie') res.setHeader(key, value);
        }
        const cookies = response.headers.getSetCookie();
        if (cookies.length) res.setHeader('Set-Cookie', cookies);
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        reject(503);
      }
    });
  server.maxConnections = 128;
  return Object.assign(server, { metrics: metrics.snapshot });
}

export async function bindDeployment(pool: Pool, config: ServiceConfig) {
  const binding = JSON.stringify([config.profile, config.origin, config.identity.issuer, config.vault.origin, config.vault.mount]);
  const result = await pool.query(`INSERT INTO plugin_deployment VALUES (true, $1)
    ON CONFLICT (singleton) DO UPDATE SET binding=EXCLUDED.binding
    WHERE plugin_deployment.binding=EXCLUDED.binding`, [binding]);
  if (!result.rowCount) throw new Error('Commerce deployment mismatch');
}

async function start() {
  const config = pluginSettings(process.env);
  const pool = new Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 15_000 });
  pool.on('error', () => console.error('Commerce database error'));
  try {
    const serve = createService(config, { pool, now: Date.now, id: randomUUID, fetch });
    await bindDeployment(pool, config);
    await serve.sweep();
    const server = createProxyServer(config, serve);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(3000, () => { server.off('error', reject); resolve(); });
    });
    let running = false;
    const interval = setInterval(async () => {
      if (running) return;
      running = true;
      try { await serve.sweep(); }
      catch { console.error('Commerce cleanup failed'); }
      finally { running = false; }
      console.info(JSON.stringify({ proxy: server.metrics(), service: serve.metrics() }));
    }, 60_000);
    const stop = () => {
      clearInterval(interval);
      server.close(() => { void pool.end().catch(() => { process.exitCode = 1; }); });
    };
    server.on('error', () => { process.exitCode = 1; stop(); });
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  } catch (error) {
    await pool.end();
    throw error;
  }
}

if (import.meta.main) {
  start().catch((error: unknown) => {
    // Settings errors name the variable and never carry its value. Print nothing else.
    const setting = error instanceof Error ? /^Invalid COMMERCE_[A-Z_]+$/.exec(error.message)?.[0] : undefined;
    console.error(`Commerce startup failed. ${setting ? setting + '. ' : ''}Check configuration and migrations.`);
    process.exitCode = 1;
  });
}
