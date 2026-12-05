import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { card } from './card.ts';
import { DealsError, type Deals, type Outcome, type SourceMode } from './contract.ts';
import { Feedback } from './feedback.ts';
import { renderReader } from './reader/page.ts';

const assets = new Map([
  ['/style.css', { type: 'text/css', data: readFileSync(new URL('./reader/style.css', import.meta.url)) }],
  ['/client.js', { type: 'text/javascript', data: readFileSync(new URL('./reader/client.js', import.meta.url)) }],
]);
const outcomes = new Set<Outcome>(['worked', 'failed', 'expired', 'not_applicable']);

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

class InputError extends Error {
  status: number;
  constructor(status: number) {
    super('Invalid request');
    this.status = status;
  }
}

async function readInput(req: IncomingMessage): Promise<Record<string, unknown>> {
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

export function createApp({ mode, deals, now = Date.now }: { mode: SourceMode; deals: Deals; now?: () => number }) {
  const feedback = new Feedback(now);
  const cleanup = setInterval(() => feedback.purge(), 60_000).unref();
  const server = createServer(async (req, res) => {
    const path = req.url?.split('?')[0];
    const readable = req.method === 'GET' || req.method === 'HEAD';
    const api = path === '/api/offers/check' || path === '/api/outcomes';
    const host = req.headers.host;
    const port = req.socket.localPort;
    const local = host === '127.0.0.1:' + port || host === 'localhost:' + port ||
      (port === 80 && (host === '127.0.0.1' || host === 'localhost'));
    const session = req.headers.cookie?.match(/(?:^|;\s*)reader=([0-9a-f-]{36})(?:;|$)/)?.[1];
    function readerSession() {
      if (session) return session;
      const id = randomUUID();
      res.setHeader('Set-Cookie', 'reader=' + id + '; Path=/; HttpOnly; SameSite=Strict');
      return id;
    }
    const started = performance.now();
    function reply(status: number, data: Record<string, unknown>) {
      if (api) {
        const operation = path === '/api/offers/check' ? 'lookup' : 'feedback';
        const state = data.state ?? data.status ?? data.error;
        console.info(JSON.stringify({ operation, durationMs: Math.round(performance.now() - started), state, status }));
      }
      json(res, status, data);
    }
    try {
      if (!local) throw new InputError(403);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (api ? req.method !== 'POST' : !readable) {
        res.setHeader('Allow', api ? 'POST' : 'GET, HEAD');
        if (api) throw new InputError(405);
        res.writeHead(405);
        res.end('Method not allowed');
        return;
      }
      if (!api) {
        if (path === '/health') return reply(200, { status: 'ok' });
        if (path === '/') {
          readerSession();
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(renderReader(card, mode));
          return;
        }
        const asset = assets.get(path ?? '');
        if (asset) {
          res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
          res.end(asset.data);
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      if (req.headers.origin !== 'http://' + host) throw new InputError(403);
      const input = await readInput(req);
      if (path === '/api/offers/check') {
        if (Object.keys(input).length !== 1 || typeof input.cardId !== 'string') throw new InputError(400);
        if (input.cardId !== card.id) throw new InputError(404);
        const id = readerSession();
        const result = await deals.lookup(card);
        if (result.mode !== mode) throw new DealsError(502, 'unavailable');
        const offers = result.offers.map(({ codeRef, ...offer }) => ({
          ...offer,
          feedbackToken: mode === 'live' && result.state === 'offers' && codeRef
            ? feedback.issue(id, card.merchant, codeRef) : null,
        }));
        return reply(200, { ...result, offers, checkedAt: result.checkedAt ?? new Date(now()).toISOString() });
      }
      const { feedbackToken, outcome } = input;
      if (Object.keys(input).length !== 2 || typeof feedbackToken !== 'string' || !outcomes.has(outcome as Outcome)) {
        throw new InputError(400);
      }
      const receipt = await feedback.submit(session, feedbackToken, outcome as Outcome, deals);
      return reply(receipt.http, { status: receipt.status });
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
