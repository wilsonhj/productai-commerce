import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { commerceInfo } from '../mcp-info.ts';
import { refusal, retryDelay } from '../deals/result.ts';
import { axiomsResource } from './axioms.ts';
import { PluginError } from './contract.ts';
import type {
  Actor, Allowance, Clock, Debit, Identity, Links, OperationSpec, Plan, Provider, Store,
} from './ports.ts';

type Options = {
  fetch?: typeof fetch; now?: Clock; pool?: Pool;
  identity?: Pick<Identity, 'active'>; links?: Pick<Links, 'capabilities'> & Partial<Pick<Links, 'assertDispatch'>>;
};
type Mcp = 'axioms' | 'simplycodes';
const endpoints = {
  perplexity: 'https://api.perplexity.ai/search',
  ecb: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  axioms: axiomsResource + '/mcp', simplycodes: axiomsResource + '/mcp/deals',
};
const tools = {
  guidance: 'axioms_ground', claim: 'axioms_check', follow_up: 'axioms_check',
  merchant: 'axioms_resolve_checkout', verification: 'get_merchant_verification',
} as const;
const initialize = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: commerceInfo };

// Requests needed to reach one check's answer. An MCP session sends initialize, initialized
// and the standing stream before the call, and store checks also discover tools.
const checkCost = { perplexity: 1, seller: 1, ecb: 1, axioms: 4, simplycodes: 5 } as const;

function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new PluginError('forbidden');
}

function account(actor: Actor) {
  return createHash('sha256').update(JSON.stringify([actor.tenant, actor.subject])).digest();
}

// A single conditional upsert serializes the last remaining request across clients.
// The store commits the debit together with the operation reservation, before I/O.
// It takes one request, and only while the day has room for `room` of them.
function debit(actor: Actor, provider: Provider, max: number, room: number, now: Clock, onHold: () => void): Debit {
  return async tx => {
    const result = await tx.query(`WITH stamp AS (
        SELECT COALESCE($4::bigint, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) AS ms)
      INSERT INTO plugin_allowance AS a (account_hash, provider, usage_day, used)
        SELECT $1, $2, ms / 86400000, 1 FROM stamp WHERE $5::int <= $3::int
      ON CONFLICT (account_hash, provider) DO UPDATE
        SET usage_day = excluded.usage_day,
            used = CASE WHEN a.usage_day < excluded.usage_day THEN 1 ELSE a.used + 1 END
        WHERE a.held_until <= (SELECT ms FROM stamp)
          AND (a.usage_day < excluded.usage_day OR (a.usage_day = excluded.usage_day AND a.used + $5::int <= $3))`,
    [account(actor), provider, max, now === Date.now ? null : now(), room]);
    if (result.rowCount === 1) return true;
    const hold = await tx.query(`SELECT 1 FROM plugin_allowance
      WHERE account_hash = $1 AND provider = $2 AND held_until > $3`, [account(actor), provider, now()]);
    if (hold.rowCount) onHold();
    return false;
  };
}

export async function sweepAllowance(pool: Pool, now: Clock = Date.now) {
  await pool.query(`WITH stamp AS (
      SELECT COALESCE($1::bigint, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) AS ms)
    DELETE FROM plugin_allowance USING stamp WHERE usage_day < ms / 86400000 AND held_until <= ms`,
  [now === Date.now ? null : now()]);
}

// True when the plan has checks to run and none of them can run today.
export function exhausted(operations: readonly Pick<OperationSpec, 'available' | 'provider'>[], spent: Provider[]) {
  const runnable = operations.filter(op => op.available);
  return runnable.length > 0 && runnable.every(op => spent.includes(op.provider));
}

type RecordValue = Record<string, unknown>;
function object(value: unknown): value is RecordValue {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Inspect only this request's JSON-RPC response. The SDK consumes the original
// body, including any streaming notifications. Never buffer a standing GET.
async function rpcResult(response: Response, id: number, signal: AbortSignal) {
  const reader = response.clone().body?.getReader();
  requireMatch(reader);
  const decoder = new TextDecoder();
  const events = response.headers.get('content-type')?.startsWith('text/event-stream');
  let text = '', bytes = 0;
  function match(raw: string) {
    const msg: unknown = JSON.parse(raw);
    if (object(msg) && msg.id === id && msg.jsonrpc === '2.0') {
      if (object(msg.error)) return { error: msg.error };
      if (object(msg.result)) return msg.result;
    }
  }
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      bytes += value?.byteLength ?? 0;
      requireMatch(bytes <= 2_000_000);
      text += decoder.decode(value, { stream: !done });
      if (events) {
        const chunks = text.split(/\r?\n\r?\n/);
        text = done ? '' : chunks.pop()!;
        for (const chunk of chunks) {
          const data = chunk.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
          const result = data && match(data);
          if (result) return result;
        }
      }
      if (done) return events ? undefined : match(text);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function delay(result: RecordValue, now: number) {
  let data = result.structuredContent ?? result.error;
  if (!data && Array.isArray(result.content) && result.content.length === 1) {
    const text = result.content[0]?.text;
    try { data = JSON.parse(text); } catch { data = text; }
  }
  const detail = refusal(data) ?? (object(data) && refusal(data.message));
  if (!detail || !['rate_limited', 'rate_capped'].includes(detail.reason)) return;
  const reset = object(data) && typeof data.resets_at === 'string' ? Date.parse(data.resets_at) : NaN;
  return Number.isFinite(reset) && reset > now ? Math.ceil((reset - now) / 1000) : detail.retryAfterSeconds ?? 30;
}

type Dispatch = { key: string; opens?: boolean;
  receive?: (response: Response, signal: AbortSignal) => Promise<number | undefined> };

function session(provider: Mcp, plan: Plan, operations: OperationSpec[], now: Clock) {
  const setup = plan.limits.setup.find(s => s.provider === provider);
  const advertised = new Set<string>(), cursors = new Set<string>();
  let nextId = 0, pages = 0, ready = false, closed = false, lookup = false;
  let sessionId: string | null = null, protocol: string | undefined, cursor: string | undefined;
  return (method: string, headers: Headers, body: unknown): Dispatch => {
    requireMatch(setup && !closed);
    requireMatch(headers.get('mcp-session-id') === sessionId && headers.get('mcp-protocol-version') === (protocol ?? null));
    const control = (action: string, n = 1) => 'setup:' + provider + ':' + action + ':' + n;
    if (method === 'DELETE') {
      requireMatch(sessionId && !body);
      closed = true;
      return { key: control('cleanup') };
    }
    if (method === 'GET') {
      requireMatch(ready && !body);
      return { key: control('stream') };
    }
    requireMatch(method === 'POST' && object(body));
    if (body.method === 'notifications/initialized') {
      requireMatch(protocol && !ready && isDeepStrictEqual(body, { method: body.method, jsonrpc: '2.0' }));
      return { key: control('initialized'), async receive(response) {
        ready = response.ok;
        return undefined;
      } };
    }
    const id = nextId;
    const base = { id, method: body.method, jsonrpc: '2.0' };
    let key: string;
    if (body.method === 'initialize') {
      requireMatch(id === 0 && isDeepStrictEqual(body, { ...base, params: initialize }));
      key = control('initialize');
    } else if (body.method === 'tools/list') {
      requireMatch(ready && provider === 'simplycodes' && pages < Math.min(setup.discovery, 10));
      requireMatch(!pages || cursor && !cursors.has(cursor));
      requireMatch(isDeepStrictEqual(body, cursor ? { ...base, params: { cursor } } : base));
      if (cursor) cursors.add(cursor);
      cursor = undefined;
      key = control('discovery', ++pages);
    } else {
      requireMatch(ready && body.method === 'tools/call' && object(body.params));
      const name = body.params.name;
      const op = operations.find(o => o.provider === provider && o.action in tools
        && tools[o.action as keyof typeof tools] === name);
      requireMatch(op && op.method === method);
      if (provider === 'simplycodes') {
        requireMatch(typeof name === 'string' && advertised.has(name) && (op.action === 'merchant' || lookup));
      }
      if (op.action === 'follow_up') {
        requireMatch(plan.followUp && plan.followUp.readyAt <= now() && plan.followUp.optionId === op.fields.ref?.optionId);
      }
      const args = op.action === 'follow_up' ? { check_id: plan.followUp!.checkId } : op.fields;
      requireMatch(isDeepStrictEqual(body, { ...base, params: { name, arguments: args } }));
      key = op.key;
    }
    nextId++;
    return { key, opens: body.method === 'initialize', async receive(response, signal) {
      if (!response.ok) return;
      const result = await rpcResult(response, id, signal);
      requireMatch(result);
      const hold = delay(result, now());
      if (hold !== undefined) return hold;
      if (body.method === 'initialize') {
        requireMatch(typeof result.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(result.protocolVersion));
        protocol = result.protocolVersion;
        sessionId = response.headers.get('mcp-session-id');
      } else if (body.method === 'tools/list') {
        requireMatch(Array.isArray(result.tools));
        for (const tool of result.tools) if (typeof tool?.name === 'string') advertised.add(tool.name);
        if (typeof result.nextCursor === 'string' && result.nextCursor) cursor = result.nextCursor;
      } else if (key === 'merchant' && !result.error && !result.isError) lookup = true;
    } };
  };
}

function validateHeaders(headers: Headers, provider: Provider, method: string, token?: string) {
  const mcp = provider === 'axioms' || provider === 'simplycodes';
  const expected = new Headers();
  if (provider !== 'seller' && provider !== 'ecb') {
    requireMatch(token);
    expected.set('authorization', 'Bearer ' + token);
  }
  if (method === 'POST') expected.set('content-type', 'application/json');
  if (provider === 'seller') expected.set('accept', 'text/html');
  if (provider === 'ecb') expected.set('accept', 'application/xml, text/xml');
  if (mcp) {
    if (method === 'POST') expected.set('accept', 'application/json, text/event-stream');
    if (method === 'GET') expected.set('accept', 'text/event-stream');
    for (const name of ['mcp-session-id', 'mcp-protocol-version']) {
      if (headers.has(name)) expected.set(name, headers.get(name)!);
    }
  }
  requireMatch(isDeepStrictEqual([...headers], [...expected]));
}

export function createAllowance(store: Store, options: Options = {}): Allowance {
  const { pool, identity, links, now = Date.now, fetch: send = globalThis.fetch } = options;
  const holds = new Map<string, number>();
  return {
    // Only advice for the review page. The debit at dispatch still decides.
    async spent(actor, plan) {
      if (!pool) return [];
      const { rows } = await pool.query<{ provider: Provider; used: number }>(`SELECT provider, used::float8 AS used
        FROM plugin_allowance WHERE account_hash=$1 AND usage_day =
          COALESCE($2::bigint, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) / 86400000`,
      [account(actor), now === Date.now ? null : now()]);
      const used = new Map(rows.map(row => [row.provider, row.used]));
      const providers = new Set(plan.operations.filter(op => op.available).map(op => op.provider));
      return [...providers].filter(p => (used.get(p) ?? 0) + checkCost[p] > plan.limits.daily[p]);
    },
    authorize(actor, runId, approved, credentials) {
      requireMatch(isDeepStrictEqual(actor, approved.actor) && actor.scopes.includes('commerce:preview'));
      const plan = structuredClone(approved);
      const operations = plan.operations.filter(op => op.available && op.cap === 1 && op.remaining !== 0);
      const used = new Set<string>();
      const sessions = { axioms: session('axioms', plan, operations, now),
        simplycodes: session('simplycodes', plan, operations, now) };
      function credential(provider: Provider) {
        if (!operations.some(op => op.provider === provider)) return;
        if (provider === 'perplexity') return credentials.perplexity?.trim();
        if (provider === 'axioms' || provider === 'simplycodes' && actor.host !== 'gemini') return credentials.axioms?.trim();
      }
      return {
        credential,
        async fetch(target, init) {
          requireMatch(typeof target === 'string' || target instanceof URL);
          const url = String(target);
          const op = operations.find(o => o.url === url);
          requireMatch(op && init?.redirect === 'error' && (!init.credentials || init.credentials === 'omit'));
          const { provider } = op;
          requireMatch(provider === 'seller' ? /^https:\/\//.test(url) : url === endpoints[provider]);
          const method = init.method ?? 'GET';
          const headers = new Headers(init.headers);
          validateHeaders(headers, provider, method, credential(provider));
          let body: unknown;
          if (method === 'POST') {
            requireMatch(typeof init.body === 'string');
            body = JSON.parse(init.body);
            requireMatch(JSON.stringify(body) === init.body);
          } else requireMatch(init.body == null);
          let request: Dispatch;
          if (provider === 'axioms' || provider === 'simplycodes') {
            request = sessions[provider](method, headers, body);
          } else {
            requireMatch(method === op.method && (provider === 'perplexity'
              ? method === 'POST' && isDeepStrictEqual(body, op.fields)
              : method === 'GET' && isDeepStrictEqual(op.fields, {})));
            request = { key: op.key };
          }
          const max = plan.limits.daily[provider];
          requireMatch(Number.isSafeInteger(max) && max > 0 && !used.has(request.key));
          used.add(request.key);
          const holdKey = account(actor).toString('hex') + provider;
          if ((holds.get(holdKey) ?? 0) > now()) return new Response(null, { status: 429 });
          holds.delete(holdKey);
          const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(init.signal ? [init.signal] : [])]);
          signal.throwIfAborted();
          let held = false;
          // A session that cannot reach its check today is not opened.
          const charge = debit(actor, provider, max, request.opens ? checkCost[provider] : 1, now, () => { held = true; });
          if (!await store.reserve(actor, runId, request.key, charge)) {
            if (held) return new Response(null, { status: 429 });
            throw new PluginError('rate_limited');
          }
          // Never wait on an issuer or provider while holding a database lock.
          if (send === globalThis.fetch) requireMatch(identity && links?.assertDispatch && pool);
          if (identity) requireMatch(await identity.active(actor));
          if (links?.assertDispatch) {
            await links.assertDispatch(actor, runId, plan, provider);
          } else if (links) {
            // Injected in-memory transports can supply separate read hooks.
            if (identity) {
              const current = await store.status(actor, plan.previewId);
              requireMatch(current.state === 'running' && current.runId === runId);
            }
            const caps = await links.capabilities(actor);
            requireMatch(caps.revision === plan.linkRevision);
            if (provider !== 'seller' && provider !== 'ecb') requireMatch(caps[provider].available);
          }
          signal.throwIfAborted();
          const response = await send(url, { method, headers, signal, credentials: 'omit', redirect: 'error',
            ...(method === 'POST' && { body: JSON.stringify(body) }) });
          requireMatch(!response.redirected && (!response.url || response.url === url));
          const hold = response.status === 429 ? retryDelay(response.headers.get('retry-after')) ?? 30
            : await request.receive?.(response, signal);
          if (hold !== undefined) {
            const at = now(), until = at + hold * 1000;
            holds.set(holdKey, Math.max(until, holds.get(holdKey) ?? 0));
            // Midnight maintenance can remove yesterday's debit while the request
            // is in flight. Restore only the hold and preserve any new day's usage.
            await pool?.query(`INSERT INTO plugin_allowance AS a (account_hash, provider, usage_day, used, held_until)
              VALUES ($1, $2, $3::bigint / 86400000, 0, $4)
              ON CONFLICT (account_hash, provider) DO UPDATE
                SET held_until = greatest(a.held_until, excluded.held_until)`, [account(actor), provider, at, until]);
            if (pool && holds.get(holdKey) === until) holds.delete(holdKey);
          }
          return response;
        },
      };
    },
  };
}
