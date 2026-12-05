import { AsyncLocalStorage } from 'node:async_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, ErrorCode, ListToolsResultSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { Deals } from '../contract.ts';
import { decodeResult, mapCheckout, refusal, refusalError, retryDelay, verifyReceipt } from './result.ts';

const endpoint = new URL('https://mcp.axioms.ai/mcp/deals');
const lookupTool = 'axioms_resolve_checkout';
const reportTool = 'report_code_outcome';
type Session = { client: Client; transport: StreamableHTTPClientTransport };
type Open = { controller: AbortController; waiters: number; session?: Promise<Session> };

async function waitWithSignal<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const abort = () => reject(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export function createLiveDeals(
  apiKey: string | undefined,
  { fetch: fetchProvider = globalThis.fetch, timeoutMs = 10_000 }: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Deals {
  const credential = apiKey?.trim();
  const deadlines = new AsyncLocalStorage<AbortSignal>();
  let connection: Promise<Session> | undefined;
  let opening: Open | undefined;
  let closed = false;

  // SDK request cancellation and the HTTP request need the same deadline. The
  // transport's own signal also aborts all HTTP requests when its session closes.
  async function withDeadline<T>(milliseconds: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), milliseconds);
    try {
      return await deadlines.run(controller.signal, run, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  async function closeSession({ client, transport }: Session): Promise<void> {
    try {
      if (transport.sessionId) {
        await withDeadline(1000, signal => waitWithSignal(transport.terminateSession(), signal));
      }
    } catch {
      // The transport still releases its local resources if DELETE fails.
    } finally {
      await client.close().catch(() => {});
    }
  }

  async function openSession(signal: AbortSignal): Promise<Session> {
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: `Bearer ${credential}` } },
      reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1 },
      fetch: async (url, init) => {
        const deadline = deadlines.getStore();
        const signals = [deadline, init?.signal].filter(s => s != null);
        const requestSignal = AbortSignal.any(signals);
        requestSignal.throwIfAborted();
        const response = await fetchProvider(url, { ...init, signal: requestSignal, redirect: 'error' });
        if (response.ok || (response.status === 405 && init?.method !== 'POST')) return response;
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new DealsError(403, 'access');
        if (response.status === 429) {
          throw new DealsError(429, 'rate_limited', retryDelay(response.headers.get('retry-after')));
        }
        if (response.status === 408 || response.status === 504) throw new DealsError(504, 'unavailable');
        if (response.status === 404 && init?.method === 'POST') throw new StreamableHTTPError(404, 'Session unavailable');
        throw new DealsError(502, 'unavailable');
      },
    });
    const client = new Client({ name: 'productai-commerce', version: '0.1.0' });
    try {
      await client.connect(transport, { signal });
      if (!transport.sessionId) throw new DealsError(502, 'unavailable');
      const tools = new Set<string>();
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await client.request({ method: 'tools/list', params: cursor ? { cursor } : undefined },
          ListToolsResultSchema, { signal });
        for (const tool of page.tools) tools.add(tool.name);
        if (tools.has(lookupTool) && tools.has(reportTool)) return { client, transport };
        cursor = page.nextCursor;
        if (cursor && seenCursors.has(cursor)) throw new DealsError(502, 'unavailable');
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
      throw new DealsError(403, 'access');
    } catch (error) {
      // Terminate independently so a slow DELETE cannot mask the discovery error.
      void closeSession({ client, transport });
      throw error;
    }
  }

  // The SDK's standing GET stream inherits the signal from session startup.
  // Give the shared session its own signal and let each caller wait on its deadline.
  function startOpen(): Promise<Session> {
    const open: Open = { controller: new AbortController(), waiters: 0 };
    opening = open;
    open.session = deadlines.run(open.controller.signal, openSession, open.controller.signal).finally(() => {
      if (opening === open) opening = undefined;
    }).catch(error => {
      if (connection === open.session) connection = undefined;
      throw error;
    });
    return open.session;
  }

  async function waitForSession(session: Promise<Session>, signal: AbortSignal): Promise<Session> {
    const open = opening;
    if (open) open.waiters++;
    try {
      return await waitWithSignal(session, signal);
    } finally {
      if (open && --open.waiters === 0 && opening === open) {
        // Detach the abandoned open before aborting it so the next caller can start afresh.
        opening = undefined;
        if (connection === open.session) connection = undefined;
        open.controller.abort();
      }
    }
  }

  async function call(name: string, args: Record<string, unknown>) {
    if (!credential) throw new DealsError(403, 'access');
    return withDeadline(timeoutMs, async signal => {
      if (closed) throw new DealsError(502, 'unavailable');
      const session = connection ??= startOpen();
      try {
        const { client } = await waitForSession(session, signal);
        signal.throwIfAborted();
        if (closed) throw new DealsError(502, 'unavailable');
        // Validate the application payload locally, including the documented
        // JSON-text fallback when structuredContent is absent.
        const result = await client.request({ method: 'tools/call', params: { name, arguments: args } },
          CallToolResultSchema, { signal });
        return { payload: decodeResult(result), isError: result.isError === true };
      } catch (error) {
        if (signal.aborted) {
          throw new DealsError(504, 'unavailable');
        }
        if (error instanceof DealsError) throw error;
        if (error instanceof McpError) {
          const detail = refusal(error.data) ?? refusal(error.message);
          if (name === lookupTool && detail?.reason === 'merchant_not_found') {
            return { payload: detail, isError: true };
          }
          if (detail) throw refusalError(detail);
          // The provider also uses the SDK's timeout code for named access refusals.
          if (error.code === ErrorCode.RequestTimeout && error.message.endsWith(': Request timed out')) {
            throw new DealsError(504, 'unavailable');
          }
        }
        if (error instanceof StreamableHTTPError && error.code === 404 && connection === session) {
          connection = undefined;
          const expired = await session.catch(() => undefined);
          await expired?.client.close().catch(() => {});
        }
        throw new DealsError(502, 'unavailable');
      }
    });
  }

  return {
    async lookup(card) {
      const result = await call(lookupTool, { merchant: card.merchant, limit: 3 });
      return mapCheckout(card, result.payload, result.isError);
    },
    async report(merchant, codeRef, outcome) {
      const { payload: receipt, isError } = await call(reportTool, { merchant, code_ref: codeRef, outcome });
      if (isError) throw refusalError(refusal(receipt));
      verifyReceipt(receipt, merchant, codeRef, outcome);
    },
    async close() {
      closed = true;
      const pending = connection;
      connection = undefined;
      const session = await pending?.catch(() => undefined);
      if (session) await closeSession(session);
    },
  };
}
