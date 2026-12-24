import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js';
import { createAllowance, sweepAllowance } from './allowance.ts';
import { createClaims } from './claims.ts';
import { PluginError } from './contract.ts';
import { decide, summarize } from './decision.ts';
import { createIdentity } from './identity.ts';
import { createLinks, sweepLinks } from './links.ts';
import { createMarket } from './market.ts';
import { createMcp } from './mcp.ts';
import { createMetrics } from './metrics.ts';
import type { ServiceConfig, ServiceDependencies, Store } from './ports.ts';
import { createRest, isJson } from './rest.ts';
import { browserFailure, createReview, notice } from './review.ts';
import { createRuns } from './runs.ts';
import { createSessions, sweepSessions } from './sessions.ts';
import { createStore } from './store.ts';
import { createVault } from './vault.ts';

export const maxRequestBytes = 64 * 1024;

// Routes whose errors the shopper reads in a browser. The review page renders its own.
const account = (path: string) => path === '/auth/login' || path === '/auth/callback' || path.startsWith('/settings/');

export function oversize(path: string) {
  return account(path) || path.startsWith('/review/')
    ? notice('Request too large', 'Return to chat and open the original link again.', 413)
    : Response.json({ error: 'invalid_input' }, { status: 413 });
}

export function createService(config: ServiceConfig, deps: ServiceDependencies) {
  const { origin, profile, providers, limits, policy } = config;
  const { pool, now, fetch, id } = deps;
  const { members } = config.identity;
  if (config.identity.origin !== origin || (providers.operator && (profile !== 'self-hosted' ||
    members.length !== 1 || members[0].tenant !== providers.operator.tenant ||
    members[0].subject !== providers.operator.subject))) throw new Error('Invalid Commerce deployment binding');

  const metrics = createMetrics();
  const ledger = createStore(pool, now, metrics.comparison);
  const store: Store = {
    ...ledger,
    async finish(actor, runId, result) {
      await ledger.finish(actor, runId, result);
      metrics.run(result);
    },
  };
  const identity = createIdentity({ ...config.identity, now, fetch }, pool);
  const sessions = createSessions(identity, pool, store.owner);
  const vault = createVault({ ...config.vault, fetch });
  const links = createLinks(sessions, store, vault, {
    ...providers, profile, pool, now, fetch, origin, promotions: policy.promotions,
  });
  const allowance = createAllowance(store, { pool, identity, links, now, fetch });
  const dependencies = { origin, now, id, store, identity, links, allowance, policy, limits,
    market: createMarket(now), claims: createClaims(policy, now), decide, summarize };
  const runs = createRuns(dependencies);
  const review = createReview(sessions, runs, store.time ?? now);
  const rest = createRest(runs, identity);
  const mcp = createMcp(runs, identity);

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname, host } = url;
    const { headers, method } = request;
    if (url.origin !== origin || (headers.has('host') && headers.get('host') !== host)
        || (headers.has('origin') && headers.get('origin') !== origin)) throw new PluginError('forbidden');
    if (request.url.length > 8192 || url.hash || headers.has('content-encoding')) throw new PluginError('invalid_input');
    if (url.search && !['/auth/login', '/auth/callback', '/settings/providers/callback'].includes(pathname)) {
      throw new PluginError('invalid_input');
    }
    if (request.body || headers.has('content-length')) {
      const body = await readRequestBody(request, maxRequestBytes);
      if (body.tooLarge) return oversize(pathname);
      if (method !== 'GET' && method !== 'HEAD') {
        request = new Request(request.url, { method, headers, body: body.text, signal: request.signal });
      }
    }
    if (pathname === '/mcp') return mcp(request);
    if (pathname.startsWith('/v1/')) return rest(request);
    if (pathname.startsWith('/review/')) return review(request);
    if (pathname === '/auth/revocation' && method === 'POST' && isJson(request)) {
      await links.unlink(await identity.revocation(request));
      return new Response(null, { status: 204 });
    }
    if (headers.has('authorization')) throw new PluginError('forbidden');
    if (pathname === '/settings/providers' || pathname === '/settings/providers/callback') return links.settings(request);
    if (method === 'GET') {
      if (pathname === '/auth/login') return sessions.signIn(request);
      if (pathname === '/auth/callback') return sessions.callback(request);
      if (pathname.startsWith('/.well-known/oauth-protected-resource/')) return identity.metadata(request);
    }
    throw new PluginError('not_found');
  }

  async function serve(request: Request): Promise<Response> {
    const start = performance.now();
    let response: Response;
    try { response = await route(request); }
    catch (error) {
      const safe = error instanceof PluginError ? error : new PluginError('unavailable');
      const { pathname } = new URL(request.url);
      response = account(pathname) ? browserFailure(pathname, safe.code)
        : Response.json({ error: safe.code }, { status: safe.status });
    }
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('X-Frame-Options', 'DENY');
    if (!response.headers.has('referrer-policy')) response.headers.set('Referrer-Policy', 'no-referrer');
    metrics.response(response.status, performance.now() - start);
    return response;
  }

  async function sweep() {
    await store.sweep();
    await sweepSessions(pool);
    await sweepAllowance(pool, now);
    await sweepLinks(pool, vault);
  }
  return Object.assign(serve, { metrics: metrics.snapshot, sweep });
}
