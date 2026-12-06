import { AsyncLocalStorage } from 'node:async_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, ErrorCode, ListToolsResultSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { PilotBudget } from './budget.ts';
import { decodeResult, mapCheckout, projectCheckout, refusal, refusalError, retryDelay, verifyReceipt } from './result.ts';
import type { MerchantDeals } from './result.ts';

const endpoint = new URL('https://mcp.axioms.ai/mcp/deals');
const lookupTool = 'axioms_resolve_checkout';
const reportTool = 'report_code_outcome';
type Session = { client: Client; transport: StreamableHTTPClientTransport };

export function createLiveDeals(
  apiKey: string | undefined,
  { fetch: fetchProvider = globalThis.fetch, timeoutMs = 10_000, budget }:
    { fetch?: typeof fetch; timeoutMs?: number; budget?: PilotBudget } = {},
): MerchantDeals {
  const credential = apiKey?.trim();
  const deadlines = new AsyncLocalStorage<AbortSignal>();
  const feedbackDispatch = new AsyncLocalStorage<() => void>();
  let connection: Promise<Session> | undefined;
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

  function untilAborted<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
      if (signal.aborted) abort();
    });
  }

  async function releaseSession({ client, transport }: Session): Promise<void> {
    try {
      if (transport.sessionId) {
        await withDeadline(1000, signal => untilAborted(transport.terminateSession(), signal));
      }
    } catch {
      // Release local resources even if the remote session can't be terminated.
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
        // Attribute the outcome POST to its reservation. Other SDK requests
        // in this context, such as cancellation, use only the general limit.
        const markDispatched = feedbackDispatch.getStore();
        const message = markDispatched && init?.method === 'POST' && typeof init.body === 'string'
          ? JSON.parse(init.body) : undefined;
        budget?.dispatch();
        if (message?.method === 'tools/call' && message.params?.name === reportTool) markDispatched?.();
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
      // Use a separate deadline so an abandoned discovery can still send DELETE.
      // Return the discovery failure even if cleanup is slow or fails.
      void releaseSession({ client, transport });
      throw error;
    }
  }

  // The session is shared, so it opens under its own signal rather than the
  // deadline of whichever call started it: the SDK keeps using that signal (and
  // the deadline store) for requests it makes later, such as the standing GET
  // stream. Each call waits for the open only until its own deadline, and the
  // open is abandoned once no call is waiting for it.
  type Open = { controller: AbortController; waiters: number; session?: Promise<Session> };
  let opening: Open | undefined;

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
      return await untilAborted(session, signal);
    } finally {
      if (open && --open.waiters === 0 && opening === open) {
        // Detach the abandoned open before aborting it, so any call made from
        // here on, even one made while the abort is handled, opens afresh.
        opening = undefined;
        if (connection === open.session) connection = undefined;
        open.controller.abort();
      }
    }
  }

  async function call(name: string, args: Record<string, unknown>, markFeedbackDispatched?: () => void) {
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
        const request = () => client.request({ method: 'tools/call', params: { name, arguments: args } },
          CallToolResultSchema, { signal });
        const result = await (markFeedbackDispatched ? feedbackDispatch.run(markFeedbackDispatched, request) : request());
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

  async function lookupMerchant(merchant: string) {
    const result = await call(lookupTool, { merchant, limit: 3 });
    return mapCheckout(merchant, result.payload, result.isError);
  }

  return {
    lookupMerchant,
    async lookup(card) { return projectCheckout(card, await lookupMerchant(card.merchant)); },
    async report(merchant, codeRef, outcome) {
      async function submit(markDispatched?: () => void) {
        const { payload: receipt, isError } = await call(reportTool, { merchant, code_ref: codeRef, outcome }, markDispatched);
        if (isError) throw refusalError(refusal(receipt));
        verifyReceipt(receipt, merchant, codeRef, outcome);
      }
      return budget ? budget.withFeedback(submit) : submit();
    },
    async close() {
      closed = true;
      const pending = connection;
      connection = undefined;
      const session = await pending?.catch(() => undefined);
      if (session) await releaseSession(session);
    },
  };
}
