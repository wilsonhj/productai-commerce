import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cards as defaultCards } from './cards.ts';
import { DealsError, type Card, type Deals, type Outcome, type SourceMode } from './contract.ts';
import { Feedback, type FeedbackReceipt } from './feedback.ts';
import { clickEvents, Metrics } from './metrics.ts';
import { renderIndex, renderReader } from './reader/page.ts';

const assets = new Map([
  ['/style.css', { type: 'text/css', data: readFileSync(new URL('./reader/style.css', import.meta.url)) }],
  ['/client.js', { type: 'text/javascript', data: readFileSync(new URL('./reader/client.js', import.meta.url)) }],
]);
const outcomes = new Set<Outcome>(['worked', 'failed', 'expired', 'not_applicable']);
const clicks = new Set<string>(clickEvents);
// Route to the operation name written to the log.
const postRoutes = new Map([['/api/offers/check', 'lookup'], ['/api/outcomes', 'feedback'], ['/api/events', 'event']]);
const operations = new Map([...postRoutes, ['/api/metrics', 'metrics']]);
const grantLifetime = 12 * 60 * 60_000;
const hostName = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
// A redirect after the access link stays on a plain path of this site.
const plainPath = /^(?:\/[A-Za-z0-9._~-]+)+$/;
// /style.css sits behind the same gate, so this page carries its own small stylesheet.
// It names neither the token nor the requested address. "Try again" reloads the current address.
const accessStyle = ':root{color-scheme:light dark;--canvas:#eef2f6;--paper:#fff;--ink:#182239;--muted:#4e5c70;' +
  '--line:#c8d1df;--blue:#27365e;--mark:#425a91;--focus:#374fc3;font:100%/1.55 system-ui,sans-serif;color:var(--ink);' +
  'background:var(--canvas)}*{box-sizing:border-box}@media (prefers-color-scheme:dark){:root{--canvas:#10151e;--paper:#18202c;--ink:#e7ecf4;' +
  '--muted:#a9b5c7;--line:#334055;--blue:#a8c0ff;--mark:#9db4ec;--focus:#8eaaff}}' +
  'body{display:grid;grid-template-rows:auto 1fr;min-height:100vh;min-height:100dvh;margin:0;padding:0 clamp(1rem,4vw,3rem)}' +
  'header{display:flex;align-items:center;min-height:4rem;border-bottom:1px solid var(--line)}' +
  '.wordmark{font-size:1.375rem;font-weight:750;letter-spacing:-.07em}.wordmark span{color:var(--mark)}' +
  'main{display:grid;place-items:center;padding:2rem 0 18vh}' +
  'section{width:100%;max-width:28rem;padding:clamp(1.5rem,5vw,2.25rem);border:1px solid var(--line);' +
  'border-radius:.85rem;background:var(--paper)}' +
  'h1{margin:0 0 .6rem;font:400 clamp(1.9rem,6vw,2.4rem)/1.1 Georgia,serif;letter-spacing:-.02em}' +
  'p{margin:0;color:var(--muted)}a{display:inline-flex;align-items:center;justify-content:center;min-height:3rem;' +
  'margin-top:1.4rem;padding:.5rem 1.1rem;border-radius:.35rem;background:var(--blue);color:var(--paper);' +
  'font-weight:650;text-decoration:none}a:hover{text-decoration:underline;text-underline-offset:.2em}' +
  ':focus-visible{outline:3px solid var(--focus);outline-offset:4px}';
const accessPage = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex">' +
  '<meta name="theme-color" content="#eef2f6" media="(prefers-color-scheme: light)">' +
  '<meta name="theme-color" content="#10151e" media="(prefers-color-scheme: dark)">' +
  '<title>Access required | Product.ai</title><style>' + accessStyle + '</style></head><body>' +
  '<header><span class="wordmark">Product<span>.ai</span></span></header>' +
  '<main><section aria-labelledby="access-heading"><h1 id="access-heading">Access required</h1>' +
  '<p>Open the access link you were sent. If you just did, choose Try again.</p>' +
  '<a href="">Try again</a></section></main></body></html>';

export type Hosted = { host: string; token: string };
type Input = Record<string, unknown>;
type Reply = (status: number, data: Record<string, unknown> | null, state?: unknown) => void;

class InputError extends Error {
  status: number;
  constructor(status: number) {
    super('Invalid request');
    this.status = status;
  }
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function html(res: ServerResponse, status: number, page: string) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page);
}

async function readInput(req: IncomingMessage): Promise<Input> {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new InputError(415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) {
      req.resume();
      throw new InputError(413);
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new InputError(400);
}

function catalogOf(cards: Card[]) {
  const catalog = new Map<string, Card>();
  for (const card of cards) {
    if (catalog.has(card.id)) throw new Error('Card id is used more than once: ' + card.id);
    catalog.set(card.id, card);
  }
  return catalog;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

// The access gate for hosted mode: one shared token, exchanged for a per-browser grant.
// The messages name the settings and never the token.
function createGate({ host: configured, token }: Hosted, now: () => number) {
  const host = configured.toLowerCase();
  if (!hostName.test(host)) throw new Error('PUBLIC_HOST must be a host name alone, with no scheme, port or path');
  if (token.length < 24) throw new Error('ACCESS_TOKEN must be at least 24 characters');
  const expected = digest(token);
  const grants = new Map<string, number>();
  return {
    host,
    origin: 'https://' + host,
    // Both sides are hashed first, so the comparison always runs over equal lengths.
    matches: (candidate: string) => timingSafeEqual(digest(candidate), expected),
    issue() {
      const id = randomBytes(32).toString('hex');
      grants.set(id, now() + grantLifetime);
      return 'access=' + id + '; Path=/; Max-Age=' + grantLifetime / 1000 + '; HttpOnly; Secure; SameSite=Strict';
    },
    admits(cookie: string | undefined) {
      const id = cookie?.match(/(?:^|;\s*)access=([0-9a-f]{64})(?:;|$)/)?.[1];
      return id !== undefined && (grants.get(id) ?? 0) > now();
    },
    purge() {
      for (const [id, expires] of grants) if (expires <= now()) grants.delete(id);
    },
  };
}

export function createApp({ mode, deals, cards = defaultCards, now = Date.now, metrics = new Metrics(now), hosted }: {
  mode: SourceMode;
  deals: Deals;
  cards?: Card[];
  now?: () => number;
  // Share one Metrics with the answer cache: pass its `reuse` as the cache's onReuse hook.
  metrics?: Metrics;
  // Off unless given. Expects a TLS-terminating proxy in front.
  hosted?: Hosted;
}) {
  const catalog = catalogOf(cards);
  const gate = hosted && createGate(hosted, now);
  const feedback = new Feedback(now);
  const cleanup = setInterval(() => {
    feedback.purge();
    gate?.purge();
  }, 60_000).unref();

  function allowedHost(req: IncomingMessage) {
    const host = req.headers.host;
    if (gate) return host?.toLowerCase() === gate.host;
    const port = req.socket.localPort;
    return host === '127.0.0.1:' + port || host === 'localhost:' + port ||
      (port === 80 && (host === '127.0.0.1' || host === 'localhost'));
  }

  function pageFor(path: string) {
    if (path === '/') return cards.length === 1 ? cards[0] : 'index';
    const id = /^\/cards\/([^/]+)$/.exec(path)?.[1];
    try {
      return id === undefined ? undefined : catalog.get(decodeURIComponent(id));
    } catch {
      return undefined;
    }
  }

  function renderPage(page: Card | 'index') {
    if (page === 'index') return renderIndex(cards, mode);
    return renderReader(page, mode, { index: cards.length > 1 });
  }

  async function checkOffers(input: Input, readerSession: () => string, reply: Reply) {
    if (Object.keys(input).length !== 1 || typeof input.cardId !== 'string') throw new InputError(400);
    const card = catalog.get(input.cardId);
    if (!card) throw new InputError(404);
    const session = readerSession();
    metrics.count(card.id, 'check');
    const result = await metrics.during(card.id, () => deals.lookup(card));
    if (result.mode !== mode) throw new DealsError(502, 'unavailable');
    const offers = result.offers.map(({ codeRef, ...offer }) => ({
      ...offer,
      feedbackToken: mode === 'live' && result.state === 'offers' && codeRef
        ? feedback.issue(session, card.id, card.merchant, codeRef) : null,
    }));
    reply(200, { ...result, offers, checkedAt: result.checkedAt ?? new Date(now()).toISOString() });
  }

  async function recordOutcome(input: Input, session: string | undefined, reply: Reply) {
    const { feedbackToken, outcome } = input;
    if (Object.keys(input).length !== 2 || typeof feedbackToken !== 'string' || !outcomes.has(outcome as Outcome)) {
      throw new InputError(400);
    }
    const receipt = await feedback.submit(session, feedbackToken, outcome as Outcome, deals);
    if (receipt.recordedFor !== null) metrics.count(receipt.recordedFor, 'feedback');
    reply(receiptHttpStatus(receipt.status), { status: receipt.status });
  }

  function receiptHttpStatus(status: FeedbackReceipt['status']) {
    switch (status) {
      case 'recorded': return 200;
      case 'access': return 403;
      case 'unknown': return 502;
      case 'unavailable': return 404;
      case 'conflict': return 409;
      default: {
        const unmapped: never = status;
        throw new Error(`feedback receipt without an HTTP status: ${unmapped}`);
      }
    }
  }

  function countClick(input: Input, reply: Reply) {
    const { cardId, event } = input;
    if (Object.keys(input).length !== 2 || typeof cardId !== 'string' || typeof event !== 'string' || !clicks.has(event)) {
      throw new InputError(400);
    }
    if (!catalog.has(cardId)) throw new InputError(404);
    metrics.count(cardId, event as typeof clickEvents[number]);
    reply(204, null, 'counted');
  }

  const server = createServer(async (req, res) => {
    const [path = '', query = ''] = req.url?.split('?', 2) ?? [];
    const readable = req.method === 'GET' || req.method === 'HEAD';
    const posting = postRoutes.has(path);
    const operation = operations.get(path);
    const session = req.headers.cookie?.match(/(?:^|;\s*)reader=([0-9a-f-]{36})(?:;|$)/)?.[1];
    function readerSession() {
      if (session) return session;
      const id = randomUUID();
      res.appendHeader('Set-Cookie', 'reader=' + id + '; Path=/; HttpOnly; SameSite=Strict' + (gate ? '; Secure' : ''));
      return id;
    }
    const started = performance.now();
    const reply: Reply = (status, data, state = data?.state ?? data?.status ?? data?.error) => {
      if (operation) {
        console.info(JSON.stringify({ operation, durationMs: Math.round(performance.now() - started), state, status }));
      }
      if (data) return json(res, status, data);
      res.writeHead(status, { 'Cache-Control': 'no-store' });
      res.end();
    };
    try {
      if (!allowedHost(req)) throw new InputError(403);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (gate) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      if (posting ? req.method !== 'POST' : !readable) {
        res.setHeader('Allow', posting ? 'POST' : 'GET, HEAD');
        if (posting) throw new InputError(405);
        res.writeHead(405);
        res.end('Method not allowed');
        return;
      }
      if (path === '/health') return reply(200, { status: 'ok' });

      if (gate) {
        const offered = operation ? null : new URLSearchParams(query).get('access');
        if (offered !== null && gate.matches(offered)) {
          res.writeHead(303, { 'Set-Cookie': gate.issue(), Location: plainPath.test(path) ? path : '/', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (!gate.admits(req.headers.cookie)) {
          if (operation) return reply(401, { mode, error: 'access' });
          return html(res, 401, accessPage);
        }
      }

      if (path === '/api/metrics') return reply(200, metrics.snapshot(), 'ok');
      if (!posting) {
        const page = pageFor(path);
        if (page) {
          readerSession();
          return html(res, 200, renderPage(page));
        }
        const asset = assets.get(path);
        if (asset) {
          res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
          res.end(asset.data);
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      if (req.headers.origin !== (gate ? gate.origin : 'http://' + req.headers.host)) throw new InputError(403);
      const input = await readInput(req);
      if (path === '/api/offers/check') return await checkOffers(input, readerSession, reply);
      if (path === '/api/outcomes') return await recordOutcome(input, session, reply);
      return countClick(input, reply);
    } catch (error) {
      if (error instanceof InputError) return reply(error.status, { mode, error: 'invalid_request' });
      if (error instanceof DealsError) {
        if (error.retryAfterSeconds !== undefined) res.setHeader('Retry-After', error.retryAfterSeconds);
        return reply(error.status, { mode, error: error.code, retryAfterSeconds: error.retryAfterSeconds });
      }
      return reply(502, { mode, error: 'unavailable' });
    }
  });
  server.on('close', () => clearInterval(cleanup));
  return server;
}
