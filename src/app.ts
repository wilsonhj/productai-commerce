import { referenceRates } from './reference-rates.ts';
import type { SellerSettings } from './discovery-sellers.ts';
import { createDiscovery } from './discovery.ts';
import type { OfferSource } from './engine/offers.ts';
import { renderDiscovery } from './reader/discovery.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClaimCheck, type ClaimSource } from './claims.ts';
import { hasRetailerLookup } from './retailer-snapshots.ts';
import type { RetailerSnapshot } from './retailer-snapshots.ts';
import { cards as defaultCards } from './cards.ts';
import { DealsError, type Card, type ComparisonRequest, type Deals, type Outcome, type SourceMode } from './contract.ts';
import { Feedback, type FeedbackReceipt } from './feedback.ts';
import { clickEvents, Metrics } from './metrics.ts';
import { renderComparison, renderIndex, renderReader } from './reader/page.ts';
import type { ComparisonAdapter } from './comparison.ts';
import type { createComparisonAdvisor } from './comparison-ai.ts';
import { caseStore } from './cases.ts';
import type { CaseSettings } from './case-settings.ts';
import { createShortlistChecks } from './shortlist/checks.ts';
import { liveCatalog } from './shortlist/catalog.ts';
import { assessQuotes } from './shortlist/quotes.ts';
import { renderShortlist } from './reader/shortlist.ts';
import { photoAssets } from './reader/photos.ts';
import { renderCaseRequest } from './reader/case.ts';

const assets = new Map([
  ...photoAssets,
  ['/jakarta.woff2', { type: 'font/woff2', data: readFileSync(new URL('./reader/jakarta.woff2', import.meta.url)) }],
  ['/style.css', { type: 'text/css', data: readFileSync(new URL('./reader/style.css', import.meta.url)) }],
  ['/stock.js', { type: 'text/javascript', data: readFileSync(new URL('./reader/stock.js', import.meta.url)) }],
  ['/compare.js', { type: 'text/javascript', data: readFileSync(new URL('./reader/compare.js', import.meta.url)) }],
  ['/client.js', { type: 'text/javascript', data: readFileSync(new URL('./reader/client.js', import.meta.url)) }],
]);
// Hash the bytes once at startup so a replacement photo always has a new validator.
const validators = new Map<string, string>();
for (const [path, asset] of assets) {
  if (photoAssets.has(path) || path === '/jakarta.woff2') {
    validators.set(path, '"' + createHash('sha256').update(asset.data).digest('base64url') + '"');
  }
}
// Use only these fixed paths. The browser loads the pure comparison model directly.
const shortlistAssets = new Map([
  '/reader/shortlist-live.js', '/reader/shortlist-live.css', '/reader/stock.js',
  '/reader/shortlist-quotes.js', '/reader/shortlist-quotes.css',
  '/reader/shortlist.js', '/reader/shortlist.css', '/shortlist/model.js',
  '/shortlist/link.js', '/shortlist/examples.js',
].map(path => [path, {
  type: path.endsWith('.css') ? 'text/css' : 'text/javascript',
  data: readFileSync(new URL('.' + path, import.meta.url)),
}]));
const discoveryAssets = new Map([
  '/reader/discovery.js', '/reader/discovery-stock.js', '/reader/discovery.css',
  '/reader/cross-border.js', '/reader/cross-border.css', '/reader/rate-window.js',
  '/reader/landed-costs.js', '/reader/landed-costs.css',
].map(path => [path, {
  type: path.endsWith('.css') ? 'text/css' : 'text/javascript',
  data: readFileSync(new URL('.' + path, import.meta.url)),
}]));
const outcomes = new Set<Outcome>(['worked', 'failed', 'expired', 'not_applicable']);
const clicks = new Set<string>(clickEvents);
// Route to the operation name written to the log.
const postRoutes = new Map([
  ['/api/discovery/preview', 'discovery_preview'], ['/api/discovery/search', 'discovery_search'],
  ['/api/discovery/cancel', 'discovery_cancel'], ['/api/discovery/rates', 'discovery_rates'],
  ['/api/shortlist/quotes', 'shortlist_quotes'],
  ['/api/shortlist/preview', 'shortlist_preview'], ['/api/shortlist/check', 'shortlist_check'],
  ['/api/shortlist/cancel', 'shortlist_cancel'],
  ['/api/offers/check', 'lookup'], ['/api/outcomes', 'feedback'], ['/api/events', 'event'],
  ['/api/comparison', 'comparison'], ['/api/retailers/check', 'retailers'], ['/api/claims/check', 'claim'],
]);
const operations = new Map([...postRoutes, ['/api/metrics', 'metrics']]);
const grantLifetime = 12 * 60 * 60_000;
const writeWindow = 60_000;
const writeLimit = 30;
const hostName = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
// A redirect after the access link stays on a plain path of this site.
const plainPath = /^(?:\/[A-Za-z0-9._~-]+)+$/;
// /style.css sits behind the same gate, so this page carries its own small stylesheet.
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
  'p{margin:0;color:var(--muted)}a,button{display:inline-flex;align-items:center;justify-content:center;min-height:3rem;' +
  'margin-top:1.4rem;padding:.5rem 1.1rem;border-radius:.35rem;background:var(--blue);color:var(--paper);' +
  'font-weight:650;text-decoration:none}a:hover,button:hover{text-decoration:underline;text-underline-offset:.2em}' +
  'form{margin-top:1rem}label{display:block;font-weight:650}input{width:100%;padding:.65rem;border:1px solid var(--line);' +
  'border-radius:.35rem;background:var(--paper);color:var(--ink);font:inherit}button{border:0;font:inherit;font-weight:650;cursor:pointer}' +
  ':focus-visible{outline:3px solid var(--focus);outline-offset:4px}';

function accessDocument(heading: string, content: string) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex">' +
    '<meta name="theme-color" content="#eef2f6" media="(prefers-color-scheme: light)">' +
    '<meta name="theme-color" content="#10151e" media="(prefers-color-scheme: dark)">' +
    `<title>${heading} | Product.ai</title><style>${accessStyle}</style></head><body>` +
    '<header><span class="wordmark">Product<span>.ai</span></span></header>' +
    `<main><section aria-labelledby="access-heading"><h1 id="access-heading">${heading}</h1>` +
    `${content}</section></main></body></html>`;
}

const accessPage = accessDocument('Access required',
  '<p>Open the access link you were sent. If you just did, choose Try again.</p><a href="">Try again</a>');
const pilotFullPage = accessDocument('Pilot session is full', '<p>Ask the organizer when you can try again.</p>');

// What a browser shows for a mistyped page address. It repeats nothing from the address.
const notFoundPage = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' +
  '<title>Page not found | Product.ai</title><link rel="stylesheet" href="/style.css"></head><body><div class="layout">' +
  '<header class="masthead"><a class="wordmark" href="/">Product<span>.ai</span></a></header>' +
  '<main><h1>Page not found</h1><p>There is no page at this address.</p>' +
  '<nav class="index-nav"><a class="index-link" href="/">Go to the home page</a></nav></main></div></body></html>';

function showPilotAccess(res: ServerResponse, returnTo: string, incorrect = false) {
  res.setHeader('Referrer-Policy', 'same-origin');
  // The return path was built from the catalog, with its card ID URL-encoded.
  return html(res, 401, accessDocument('Access required',
    `<p>${incorrect ? 'That passphrase did not match. Try again.' : 'Enter the passphrase the organizer shared with you.'}</p>` +
    '<form method="post" action="/pilot/access"><label for="passphrase">Passphrase</label>' +
    '<input id="passphrase" name="passphrase" type="password" required autocapitalize="off" autocorrect="off" spellcheck="false">' +
    `<input type="hidden" name="returnTo" value="${returnTo}"><button type="submit">Continue</button></form>`));
}

export type Hosted = { host: string; token: string };
// Buying-options research for a server on this computer only.
export type LocalComparison = {
  mode: SourceMode;
  lookup: ComparisonAdapter;
  offers?: OfferSource;
  sellers?: SellerSettings;
  rateFetch?: typeof fetch;
  provider?: 'perplexity' | 'serper';
  snapshots?: (cardId: string) => Promise<RetailerSnapshot[]>;
  recommend?: ReturnType<typeof createComparisonAdvisor>;
};
export type Pilot = {
  operatorToken: string;
  grantLimit: number;
  feedbackEnabled: boolean;
  budgetSnapshot?: () => { limit: number; dispatched: number; remaining: number; feedbackLimit: number; feedbackDispatched: number };
};
type Grant = { expires: number; writes?: number[] };
type Input = Record<string, unknown>;
type Reply = (status: number, data: Record<string, unknown> | null, state?: unknown) => void;

class InputError extends Error {
  status: number;
  constructor(status: number) {
    super('Invalid request');
    this.status = status;
  }
}

// The shopper's words and ZIP code for a research run, and nothing else.
function researchRequest({ cardId, prompt, zip, ...others }: Input): { cardId: string; request: ComparisonRequest } {
  if (Object.keys(others).length || typeof cardId !== 'string') throw new InputError(400);
  if (typeof prompt !== 'string' || prompt.length > 600 || !prompt.trim()) throw new InputError(400);
  const request: ComparisonRequest = { prompt: prompt.trim() };
  if (zip !== undefined) {
    if (typeof zip !== 'string' || !/^\d{5}$/.test(zip)) throw new InputError(400);
    request.zip = zip;
  }
  return { cardId, request };
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function html(res: ServerResponse, status: number, page: string) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page);
}

async function readBody(req: IncomingMessage, contentType: string, limit = 4096) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== contentType) throw new InputError(415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new InputError(413);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readInput(req: IncomingMessage, limit?: number): Promise<Input> {
  const body = await readBody(req, 'application/json', limit);
  try {
    const value = JSON.parse(body);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new InputError(400);
}

const sellerModels = new Set(liveCatalog.flatMap(group => group.create().hardwareGroups.map(({ id }) => id)));
const cardPath = (card: Card) => `/cards/${encodeURIComponent(card.id)}`;

function catalogOf(cards: Card[]) {
  const catalog = new Map<string, Card>();
  for (const card of cards) {
    if (catalog.has(card.id)) throw new Error('Card id is used more than once: ' + card.id);
    catalog.set(card.id, card);
  }
  return catalog;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

function redirectWithGrant(res: ServerResponse, location: string, cookie: string) {
  res.writeHead(303, { 'Set-Cookie': cookie, Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function delayForWrite(grant: Grant, time: number) {
  const writes = grant.writes ??= [];
  while (writes.length && writes[0] + writeWindow <= time) writes.shift();
  if (writes.length >= writeLimit) return Math.ceil((writes[0] + writeWindow - time) / 1000);
  writes.push(time);
}

// The access gate for hosted mode: one shared token, exchanged for a per-browser grant.
// The messages name the settings and never the token.
function createGate({ host: configured, token }: Hosted, now: () => number, sameSite: 'Strict' | 'Lax') {
  const host = configured.toLowerCase();
  if (!hostName.test(host)) throw new Error('PUBLIC_HOST must be a host name alone, with no scheme, port or path');
  if (token.length < 24) throw new Error('ACCESS_TOKEN must be at least 24 characters');
  const expected = digest(token);
  const grants = new Map<string, Grant>();
  return {
    host,
    origin: 'https://' + host,
    // Both sides are hashed first, so the comparison always runs over equal lengths.
    matches: (candidate: string) => timingSafeEqual(digest(candidate), expected),
    issue() {
      const id = randomBytes(32).toString('hex');
      grants.set(id, { expires: now() + grantLifetime });
      return `access=${id}; Path=/; Max-Age=${grantLifetime / 1000}; HttpOnly; Secure; SameSite=${sameSite}`;
    },
    admittedGrant(cookie: string | undefined) {
      const id = cookie?.match(/(?:^|;\s*)access=([0-9a-f]{64})(?:;|$)/)?.[1];
      const grant = id && grants.get(id);
      return grant && grant.expires > now() ? grant : undefined;
    },
    purge() {
      const time = now();
      for (const [id, grant] of grants) if (grant.expires <= time) grants.delete(id);
    },
  };
}

type AppOptions = {
  mode: SourceMode;
  claims?: ClaimSource;
  deals: Deals;
  cards?: Card[];
  now?: () => number;
  // Share one Metrics with the answer cache: have its onReuse hook count 'cache_reuse' for the card it names.
  metrics?: Metrics;
  // Off unless given. Expects a TLS-terminating proxy in front.
  hosted?: Hosted;
  pilot?: Pilot;
  // Local buying-options research. Off unless given.
  comparison?: LocalComparison;
  shortlistResearch?: Pick<Parameters<typeof createShortlistChecks>[0], 'apiKey' | 'fetch' | 'timeoutMs'>;
  // Local case pages, read from case files on this computer. Off unless given.
  cases?: CaseSettings;
};

export function createApp(options: AppOptions) {
  const { mode, deals, cards = defaultCards, now = Date.now, metrics = new Metrics(now), hosted, pilot, comparison } = options;
  const { claims } = options;

  if (claims && (hosted || pilot || mode !== 'live')) throw new Error('Claim checks require local live mode');
  const checkClaim = claims && createClaimCheck(claims, now);
  const { shortlistResearch } = options;
  if (shortlistResearch && (hosted || pilot || mode !== 'live' || comparison?.provider !== 'perplexity')) {
    throw new Error('Shortlist research requires local Perplexity research');
  }
  const checks = shortlistResearch && createShortlistChecks({ ...shortlistResearch, now, checkClaim });
  const shortlist = Boolean(checks) || (mode === 'fixture' && !hosted && !pilot);
  const catalog = catalogOf(cards);
  if (comparison && (hosted || pilot || comparison.mode !== mode ||
    (comparison.mode === 'fixture' && comparison.recommend))) {
    throw new Error('Buying-options research requires the matching local comparison and deals mode');
  }
  const discovery = mode === 'live' && comparison?.provider && comparison.offers
    ? createDiscovery(comparison.provider, comparison.offers, now, comparison.sellers) : undefined;
  const getRates = referenceRates(now, comparison?.rateFetch);
  const { cases } = options;
  if (cases && (hosted || pilot)) throw new Error('Case pages run on a local server only');
  const caseFiles = cases && caseStore(cases.dir);
  let researchActive = false;
  let liveResearchRuns = 0;
  let retailerRuns = 0;
  let checkingRetailers = false;
  const sameSite = pilot ? 'Lax' : 'Strict';
  const gate = hosted && createGate(hosted, now, sameSite);
  if (pilot && !gate) throw new Error('Pilot mode requires PUBLIC_HOST and ACCESS_TOKEN');
  const pilotOperator = pilot && digest('Bearer ' + pilot.operatorToken);
  const pilotPaths = new Set(pilot ? ['/', ...cards.flatMap(card => [cardPath(card), cardPath(card) + '/compare'])] : []);
  let pilotGrantsIssued = 0;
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
    if (path === '/') return cards.length === 1 ? { card: cards[0], comparison: false } : 'index';
    const match = /^\/cards\/([^/]+)(\/compare)?$/.exec(path);
    if (!match) return undefined;
    try {
      const card = catalog.get(decodeURIComponent(match[1]));
      return card && { card, comparison: Boolean(match[2]) };
    } catch {
      return undefined;
    }
  }

  function cardForCheck(input: Input) {
    if (Object.keys(input).length !== 1 || typeof input.cardId !== 'string') throw new InputError(400);
    const card = catalog.get(input.cardId);
    if (!card) throw new InputError(404);
    return card;
  }

  async function checkOffers(input: Input, readerSession: () => string, reply: Reply) {
    const card = cardForCheck(input);
    const session = readerSession();
    metrics.count(card.id, 'check');
    const result = await deals.lookup(card);
    if (result.mode !== mode) throw new DealsError(502, 'unavailable');
    const offers = result.offers.map(({ codeRef, ...offer }) => ({
      ...offer,
      feedbackToken: mode === 'live' && pilot?.feedbackEnabled !== false && result.state === 'offers' && codeRef
        ? feedback.issue(session, card.id, card.merchant, codeRef) : null,
    }));
    reply(200, { ...result, offers, checkedAt: result.checkedAt ?? new Date(now()).toISOString() });
  }

  async function researchOptions({ mode: source, lookup, recommend }: LocalComparison, input: Input, reply: Reply) {
    const { cardId, request } = researchRequest(input);
    const card = catalog.get(cardId);
    if (!card) throw new InputError(404);
    const research = async () => {
      const result = await lookup(card, request);
      if (result.mode !== source) throw new Error('Research answered in another mode');
      // The listings stand on their own, so a failed advisor only leaves out the shortlist.
      const decision = await recommend?.(card, request, result).catch(() => undefined);
      reply(200, { ...result, ...(decision && { decision }) }, 'ok');
    };
    if (source !== 'live') return research();
    // Two different refusals: a run in progress clears on its own, a used-up allowance lasts until restart.
    if (liveResearchRuns >= 20) return reply(429, { mode, error: 'allowance_used' });
    if (researchActive) return reply(429, { mode, error: 'busy' });
    researchActive = true;
    liveResearchRuns++;
    return research().finally(() => { researchActive = false; });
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
      case 'not_sent': return 429;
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
    const pilotEntry = pilot && path === '/pilot/access';
    const posting = pilotEntry || postRoutes.has(path);
    const operation = operations.get(path);
    const session = req.headers.cookie?.match(/(?:^|;\s*)reader=([0-9a-f-]{36})(?:;|$)/)?.[1];
    function readerSession() {
      if (session) return session;
      const id = randomUUID();
      res.appendHeader('Set-Cookie', `reader=${id}; Path=/; HttpOnly; SameSite=${sameSite}` + (gate ? '; Secure' : ''));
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
      // Reopening the entry address after a wrong passphrase returns to the gate.
      if (pilotEntry && readable) {
        res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (posting ? req.method !== 'POST' : !readable) {
        res.setHeader('Allow', pilotEntry ? 'GET, HEAD, POST' : posting ? 'POST' : 'GET, HEAD');
        if (posting) throw new InputError(405);
        res.writeHead(405);
        res.end('Method not allowed');
        return;
      }
      if (path === '/health') return reply(200, { status: 'ok' });

      if (pilotEntry && gate) {
        if (req.headers.origin !== gate.origin) throw new InputError(403);
        const form = new URLSearchParams(await readBody(req, 'application/x-www-form-urlencoded'));
        const passphrase = form.get('passphrase');
        const returnTo = form.get('returnTo');
        if (form.size !== 2 || passphrase === null || returnTo === null || !pilotPaths.has(returnTo)) throw new InputError(400);
        if (!gate.matches(passphrase.trim())) return showPilotAccess(res, returnTo, true);
        // A repeated submission from an admitted browser keeps its grant and spends none of the cap.
        if (gate.admittedGrant(req.headers.cookie)) {
          res.writeHead(303, { Location: returnTo, 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (pilotGrantsIssued >= pilot.grantLimit) return html(res, 503, pilotFullPage);
        const cookie = gate.issue();
        pilotGrantsIssued++;
        return redirectWithGrant(res, returnTo, cookie);
      }

      if (path === '/api/metrics' && pilotOperator) {
        const authorization = req.headers.authorization?.replace(/^Bearer /i, 'Bearer ') ?? '';
        if (!timingSafeEqual(digest(authorization), pilotOperator)) return reply(401, { mode, error: 'access' });
        const pilotBudget = pilot?.budgetSnapshot?.();
        return reply(200, { ...metrics.snapshot(), pilotBudget }, 'ok');
      }

      const grant = gate?.admittedGrant(req.headers.cookie);
      if (gate) {
        const offered = operation || pilot ? null : new URLSearchParams(query).get('access');
        if (offered !== null && gate.matches(offered)) {
          return redirectWithGrant(res, plainPath.test(path) ? path : '/', gate.issue());
        }
        if (!grant) {
          if (operation) return reply(401, { mode, error: 'access' });
          if (pilot) {
            const page = pageFor(path);
            return showPilotAccess(res, path !== '/' && page && page !== 'index' ? cardPath(page.card) + (page.comparison ? '/compare' : '') : '/');
          }
          return html(res, 401, accessPage);
        }
      }

      if (path === '/api/metrics') return reply(200, metrics.snapshot(), 'ok');
      if (!posting) {
        const page = pageFor(path);
        if (page) {
          readerSession();
          if (page === 'index') return html(res, 200, renderIndex(cards, mode, { shortlist, discovery: Boolean(discovery), claims: Boolean(checkClaim) }));
          if (page.comparison) return html(res, 200, renderComparison(page.card, mode, {
            automatic: Boolean(comparison), provider: comparison?.provider, advisor: Boolean(comparison?.recommend),
            retailers: Boolean(comparison?.snapshots) && hasRetailerLookup(page.card.id),
          }));
          return html(res, 200, renderReader(page.card, mode, { catalog: cards, index: cards.length > 1, pilot: Boolean(pilot), claims: Boolean(checkClaim),
            sellers: Boolean(checks) && sellerModels.has(page.card.id) }));
        }
        if (caseFiles && (path === '/cases' || path.startsWith('/cases/'))) {
          const casePage = await renderCaseRequest(caseFiles, path, now());
          if (casePage) return html(res, casePage.status, casePage.html);
        }
        if (discovery && path === '/discover') {
          res.setHeader('Content-Security-Policy', "default-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
          readerSession();
          return html(res, 200, renderDiscovery(discovery.provider, shortlist));
        }
        if (shortlist && path === '/shortlist') {
          res.setHeader('Content-Security-Policy', "connect-src 'self'; form-action 'none'; base-uri 'none'");
          if (checks) readerSession();
          return html(res, 200, renderShortlist(Boolean(checks), Boolean(discovery)));
        }
        const allowed = checks ? path !== '/shortlist/examples.js' : !path.startsWith('/reader/shortlist-live.');
        const asset = assets.get(path) ?? (discovery && discoveryAssets.get(path)) ?? (shortlist && allowed ? shortlistAssets.get(path) : undefined);
        if (asset) {
          const tag = validators.get(path);
          if (tag) {
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', tag);
            const condition = req.headers['if-none-match'];
            if (condition === '*' || condition?.split(',').some(value => value.trim().replace(/^W\//, '') === tag)) {
              res.writeHead(304);
              res.end();
              return;
            }
          }
          if (shortlistAssets.has(path) || discoveryAssets.has(path)) res.setHeader('Cache-Control', 'no-store');
          res.writeHead(200, { 'Content-Type': asset.type.startsWith('text/') ? asset.type + '; charset=utf-8' : asset.type });
          res.end(asset.data);
          return;
        }
        // Someone opening an address gets a page. Scripts, assets and API callers keep the plain answer.
        if (req.headers.accept?.includes('text/html') && !path.startsWith('/api/') && !/\.[a-z0-9]+$/i.test(path)) {
          return html(res, 404, notFoundPage);
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const expectedOrigin = gate?.origin ?? ('http://' + req.headers.host);
      if (req.headers.origin !== expectedOrigin) throw new InputError(403);
      if (path.startsWith('/api/discovery/')) {
        if (!discovery) throw new InputError(404);
        if (!session) throw new InputError(403);
        const input = await readInput(req);
        if (path === '/api/discovery/rates') {
          if (Object.keys(input).length) throw new InputError(400);
          const result = await getRates();
          return typeof result === 'string' ? reply(502, { error: 'unavailable' }, result) : reply(200, result, 'ok');
        }
        if (path === '/api/discovery/cancel') {
          if (Object.keys(input).length !== 1 || typeof input.approval !== 'string') throw new InputError(400);
          discovery.cancel(session, input.approval);
          return reply(204, null, 'cancelled');
        }
        const result = path === '/api/discovery/preview'
          ? discovery.preview(session, input) : await discovery.search(session, input);
        if ('error' in result) {
          const code = result.error === 'invalid' ? 400 : result.error === 'expired' ? 409
            : result.error === 'access' ? 403 : result.error === 'unavailable' ? 502 : 429;
          return reply(code, { error: result.error });
        }
        return reply(200, result, 'ok');
      }
      if (path === '/api/shortlist/quotes') {
        if (!shortlist) throw new InputError(404);
        if (checks && !session) throw new InputError(403);
        const input = await readInput(req, 32 * 1024);
        try {
          const result = checks && session
            ? assessQuotes(input, now(), liveCatalog, checks.stockForReader(session))
            : assessQuotes(input, now());
          return reply(200, result, 'assessed');
        } catch {
          throw new InputError(400);
        }
      }
      if (path.startsWith('/api/shortlist/')) {
        if (!checks) throw new InputError(404);
        if (!session) throw new InputError(403);
        const input = await readInput(req);
        if (path === '/api/shortlist/cancel') {
          if (Object.keys(input).length !== 1 || typeof input.approval !== 'string') throw new InputError(400);
          checks.cancel(session, input.approval);
          return reply(204, null, 'cancelled');
        }
        const result = path === '/api/shortlist/preview'
          ? checks.preview(session, input) : await checks.execute(session, input);
        if ('error' in result) {
          const code = result.error === 'invalid' ? 400 : result.error === 'expired' ? 409 : 429;
          return reply(code, { error: result.error });
        }
        return reply(200, result, 'ok');
      }
      if (path === '/api/claims/check') {
        if (!checkClaim) throw new InputError(404);
        const result = await checkClaim(cardForCheck(await readInput(req)));
        if (result.retryAfterSeconds !== undefined) res.setHeader('Retry-After', result.retryAfterSeconds);
        const status = result.error === 'access' ? 403 : result.error === 'unavailable' ? 502
          : result.error ? 429 : result.status === 'pending' ? 202 : 200;
        return reply(status, { mode, ...result });
      }
      if (path === '/api/retailers/check') {
        if (mode !== 'live' || !comparison?.snapshots) throw new InputError(404);
        const card = cardForCheck(await readInput(req));
        if (!hasRetailerLookup(card.id)) throw new InputError(404);
        if (checkingRetailers) return reply(429, { mode, error: 'busy' });
        if (retailerRuns >= 20) return reply(429, { mode, error: 'allowance_used' });
        retailerRuns++;
        checkingRetailers = true;
        try {
          const retailers = await comparison.snapshots(card.id);
          return reply(200, { mode, retailers }, 'ok');
        } finally {
          checkingRetailers = false;
        }
      }
      if (path === '/api/comparison') {
        if (!comparison) throw new InputError(404);
        return await researchOptions(comparison, await readInput(req), reply);
      }
      if (pilot && grant) {
        const retryAfterSeconds = delayForWrite(grant, now());
        if (retryAfterSeconds !== undefined) {
          res.setHeader('Retry-After', retryAfterSeconds);
          return reply(429, { mode, error: 'too_many_requests', retryAfterSeconds });
        }
      }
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
