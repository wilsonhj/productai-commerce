import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUIDE } from './guide.ts';
import { renderPage } from './page.ts';
import { SimplyCodesClient } from './simplycodes/mcp-client.ts';
import { ISSUES, OUTCOMES, SavingsService, normalizeMerchantQuery, type Mode } from './simplycodes/service.ts';

const MAX_BODY = 4096;
const LOOKUPS_PER_MINUTE = 30;

export function createApp(service: SavingsService) {
  const page = renderPage(GUIDE, service.mode);
  const hits = new Map<string, number[]>();

  const throttled = (req: IncomingMessage): boolean => {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    recent.push(now);
    hits.set(ip, recent);
    return recent.length > LOOKUPS_PER_MINUTE;
  };

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const readJson = async (req: IncomingMessage): Promise<Record<string, unknown> | null> => {
    if (!req.headers['content-type']?.startsWith('application/json')) return null;
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return null;
      chunks.push(chunk);
    }
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };

  const tooMany = (res: ServerResponse) =>
    json(res, 429, {
      ok: false,
      mode: service.mode,
      error: { kind: 'rate_limited', reason: 'Slow down a little.', retryAfterSeconds: 60, applyUrl: null },
    });

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const route = `${req.method} ${url.pathname}`;

    try {
      switch (route) {
        case 'GET /':
        case 'HEAD /':
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'",
            'Referrer-Policy': 'strict-origin-when-cross-origin',
          });
          res.end(req.method === 'HEAD' ? undefined : page);
          return;

        case 'GET /health':
          return json(res, 200, { status: 'ok', mode: service.mode });

        case 'GET /api/offers': {
          const merchant = normalizeMerchantQuery(url.searchParams.get('merchant'));
          if (!merchant) return json(res, 400, { ok: false, reason: 'Enter a store name or domain.' });
          if (throttled(req)) return tooMany(res);
          const result = await service.lookup(merchant);
          console.log(`[lookup] mode=${service.mode} ok=${result.ok} ${result.ok ? `state=${result.result.state} offers=${result.result.offers.length} ms=${result.elapsedMs}` : `kind=${result.error.kind}`}`);
          return json(res, 200, result);
        }

        case 'POST /api/check-code': {
          const body = await readJson(req);
          const merchant = normalizeMerchantQuery(body?.merchant);
          const code = typeof body?.code === 'string' ? body.code.trim() : '';
          if (!merchant || code.length < 1 || code.length > 64) {
            return json(res, 400, { ok: false, reason: 'Enter a store and a code.' });
          }
          if (throttled(req)) return tooMany(res);
          const result = await service.checkCode(merchant, code);
          // The code itself is never logged.
          console.log(`[check-code] mode=${service.mode} ok=${result.ok} ${result.ok ? `verdict=${result.result.verdict}` : `kind=${result.error.kind}`}`);
          return json(res, 200, result);
        }

        case 'POST /api/outcome': {
          const body = await readJson(req);
          const { lookupId, codeRef, outcome, issue } = body ?? {};
          if (
            typeof lookupId !== 'string' ||
            typeof codeRef !== 'string' ||
            !OUTCOMES.includes(outcome as any) ||
            (issue !== undefined && !ISSUES.includes(issue as any))
          ) {
            return json(res, 400, { ok: false, reason: 'Malformed outcome.' });
          }
          const result = await service.reportOutcome({ lookupId, codeRef, outcome: outcome as any, issue: issue as any });
          console.log(`[outcome] ok=${result.ok} ${result.ok ? `forwarded=${result.forwarded}` : `status=${result.status}`}`);
          return result.ok ? json(res, 200, result) : json(res, result.status, result);
        }

        default:
          if (['/', '/health', '/api/offers', '/api/check-code', '/api/outcome'].includes(url.pathname)) {
            res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Method not allowed');
            return;
          }
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
      }
    } catch (err) {
      console.error('[server] unhandled', err instanceof Error ? err.name : 'error');
      if (!res.headersSent) json(res, 500, { ok: false, reason: 'Internal error.' });
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError('PORT must be an integer from 1 to 65535');
  }
  const client = new SimplyCodesClient({ apiKey: process.env.SIMPLYCODES_API_KEY });
  const forced = process.env.SIMPLYCODES_MODE;
  const mode: Mode | undefined = forced === 'replay' || forced === 'live' ? forced : undefined;
  const service = new SavingsService(client, mode);
  createServer(createApp(service)).listen(port, process.env.HOST ?? '127.0.0.1', () => {
    console.log(`Listening on http://${process.env.HOST ?? '127.0.0.1'}:${port} (mode: ${service.mode})`);
  });
}
