// Category guidance from the Axioms.ai Truth Graph: the three truth tools, with every answer
// validated before anything from it is used. Laws hold no live price, stock or product data.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { decodeResult } from '../deals/result.ts';
import { commerceInfo } from '../mcp-info.ts';

export type Law = { id: string; text: string; tier: 'forged' | 'probable'; layer: string };
export type Gate = { id: string; text: string; tier: 'forged' | 'probable' };
export type ShelfAnswer =
  | {
    status: 'ok'; category: string;
    // How the provider reached the shelf; null when it did not say. Only 'slug' is an exact match.
    resolvedBy: 'slug' | 'prefix' | 'alias' | 'retrieval' | null;
    packId: string; corpusEpoch: string;
    verification: 'forged_verified' | 'baseline_unverified' | null;
    laws: Law[]; gates: Gate[]; unaddressedTerms: string[]; liveKinds: string[];
  }
  | { status: 'not_covered'; reason: string | null; nearestShelves: string[] }
  | { status: 'refused'; reason: string | null };
export type ClaimState = 'verified' | 'failed_check' | 'not_checkable' | 'checked_not_settled' | 'not_covered';
export type GradedClaim = {
  index: number; text: string; state: ClaimState;
  plainTruth: string | null; whatWouldChange: string | null;
  // When the finding applies. A graded claim is never passed on without them.
  condition: string | null; qualifier: string | null;
  reason: string | null; reuseUntil: string;
};
export type ClaimAnswer =
  | { status: 'pending'; checkId: string; retryAfterMs: number }
  // reuseUntil is the answer's own reuse date, and unresolved counts statements the provider left ungraded.
  | { status: 'graded'; checkId: string | null; claims: GradedClaim[]; reuseUntil?: string; unresolved?: number }
  | { status: 'not_covered' | 'check_failed' | 'budget_deferred' | 'refused'; reason: string | null };
export class TruthError extends Error {
  code: 'access' | 'rate_limited' | 'unavailable';
  resetsAt?: string;
  constructor(code: TruthError['code'], resetsAt?: string) { super(code); this.code = code; this.resetsAt = resetsAt; }
}
export type TruthSource = {
  consult(category: string, question: string): Promise<ShelfAnswer>;
  ground(category: string): Promise<ShelfAnswer>;
  check(input: { claim: string; category?: string } | { checkId: string }, signal?: AbortSignal): Promise<ClaimAnswer>;
  close?(): Promise<void>;
};

export const shelfSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const checkIdPattern = /^chk_[0-9a-f]{32}$/;
const endpoint = new URL('https://mcp.axioms.ai/mcp');
const tiers = ['forged', 'probable'];
const resolutions = ['slug', 'prefix', 'alias', 'retrieval'];
const verifications = ['forged_verified', 'baseline_unverified'];
const claimStates = ['verified', 'failed_check', 'not_checkable', 'checked_not_settled', 'not_covered'];
const unavailable = () => new TruthError('unavailable');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw unavailable();
  return value;
}
function optionalText(value: unknown, max: number): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw unavailable();
  return value.slice(0, max);
}
function oneOf<T extends string>(value: unknown, allowed: string[]): T {
  if (typeof value !== 'string' || !allowed.includes(value)) throw unavailable();
  return value as T;
}
function strings(value: unknown, max: number): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) throw unavailable();
  return (value as string[]).slice(0, max).map(entry => entry.slice(0, 80));
}
function slug(value: unknown): string {
  const found = text(value, 80);
  if (!shelfSlug.test(found)) throw unavailable();
  return found;
}

/** The common envelope: the contract, a daily cap, and the status. */
function envelope(payload: unknown, isError: boolean): Record<string, unknown> {
  if (!isRecord(payload)) throw unavailable();
  if (payload.error === 'rate_capped') throw new TruthError('rate_limited', typeof payload.resets_at === 'string' ? payload.resets_at.slice(0, 40) : undefined);
  if (isError || payload.contract !== 'axioms/1') throw unavailable();
  return payload;
}

/** A consult or ground answer. The pack's `use` text is instructions for an assistant and is not kept. */
export function mapShelf(payload: unknown, isError: boolean): ShelfAnswer {
  const answer = envelope(payload, isError);
  const status = oneOf<'ok' | 'not_covered' | 'refused'>(answer.status, ['ok', 'not_covered', 'refused']);
  if (status === 'refused') return { status, reason: optionalText(answer.reason, 80) };
  if (status === 'not_covered') {
    return { status, reason: optionalText(answer.reason, 80), nearestShelves: strings(answer.nearest_deep_shelves, 5).filter(s => shelfSlug.test(s)) };
  }
  const pack = answer.pack;
  if (!isRecord(pack) || !Array.isArray(pack.laws) || !Array.isArray(pack.gates) || pack.laws.length > 20 || pack.gates.length > 20) throw unavailable();
  const entry = (value: unknown) => {
    if (!isRecord(value)) throw unavailable();
    return { id: text(value.id, 80), text: text(value.text, 4000), tier: oneOf<Law['tier']>(value.tier, tiers) };
  };
  const resolved = answer.resolved, provenance = answer.provenance, focus = answer.consultation_focus;
  if ((resolved != null && !isRecord(resolved)) || (provenance != null && !isRecord(provenance)) || (focus != null && !isRecord(focus))) throw unavailable();
  return {
    status, category: slug(pack.category),
    resolvedBy: resolved ? oneOf(resolved.by, resolutions) : null,
    packId: text(pack.pack_id, 120), corpusEpoch: text(pack.corpus_epoch, 40),
    verification: provenance?.verification_status == null ? null : oneOf(provenance.verification_status, verifications),
    laws: pack.laws.map(value => ({ ...entry(value), layer: text((value as Record<string, unknown>).layer, 40) })),
    gates: pack.gates.map(entry),
    unaddressedTerms: strings(focus?.unaddressed_terms, 20), liveKinds: strings(focus?.live_kinds, 20),
  };
}

/** A check answer: a transport status, and real grades only when it is graded. */
export function mapCheck(payload: unknown, isError: boolean): ClaimAnswer {
  const answer = envelope(payload, isError);
  const status = oneOf<ClaimAnswer['status']>(answer.status, ['graded', 'pending', 'not_covered', 'check_failed', 'budget_deferred', 'refused']);
  if (!Array.isArray(answer.claims) || answer.claims.length > 40) throw unavailable();
  const checkId = answer.check_id == null ? null : text(answer.check_id, 40);
  if (checkId && !checkIdPattern.test(checkId)) throw unavailable();
  if (status === 'pending') {
    if (!checkId) throw unavailable();
    const wait = typeof answer.retry_after_ms === 'number' && Number.isFinite(answer.retry_after_ms) ? answer.retry_after_ms : 3000;
    return { status, checkId, retryAfterMs: Math.min(120_000, Math.max(1000, Math.round(wait))) };
  }
  if (status !== 'graded') return { status, reason: optionalText(answer.reason, 200) };
  const reuseUntil = optionalText(answer.reuse_until, 40);
  return {
    status, checkId,
    ...(reuseUntil !== null && { reuseUntil }),
    ...(Array.isArray(answer.unresolved) && answer.unresolved.length > 0 && { unresolved: answer.unresolved.length }),
    claims: answer.claims.map(value => {
      if (!isRecord(value) || typeof value.index !== 'number' || !Number.isSafeInteger(value.index) || value.index < 0) throw unavailable();
      const reuseUntil = text(value.reuse_until, 40);
      if (Number.isNaN(Date.parse(reuseUntil))) throw unavailable();
      return {
        index: value.index, text: text(value.text, 6000), state: oneOf<ClaimState>(value.state, claimStates),
        plainTruth: optionalText(value.plain_truth, 2000), whatWouldChange: optionalText(value.what_would_change, 2000),
        condition: optionalText(value.condition, 2000), qualifier: optionalText(value.qualifier, 2000),
        reason: optionalText(value.reason, 200), reuseUntil,
      };
    }),
  };
}

// Axioms gives this kind of reason when it skipped a statement because it had not read a product record.
export const recordNotRead = (reason: string | null) => /\brecord not fetched\b|\bproduct_url\b/i.test(reason ?? '');

/** The provider's reason as an assistant may repeat it. An instruction meant for software is reworded. */
export const claimReason = (reason: string | null) => recordNotRead(reason)
  ? 'Axioms did not read a product page for this statement. Check it on the maker\'s or seller\'s own page.' : reason;

type Session = { client: Client; transport: StreamableHTTPClientTransport };

export function createLiveTruth(
  apiKey: string | undefined,
  { fetch: fetchProvider = globalThis.fetch, timeoutMs = 15_000 }: { fetch?: typeof fetch; timeoutMs?: number } = {},
): TruthSource & { close(): Promise<void> } {
  const credential = apiKey?.trim();
  let connection: Promise<Session> | undefined;

  async function open(signal?: AbortSignal): Promise<Session> {
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: `Bearer ${credential}` } },
      reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1 },
      fetch: async (url, init) => {
        // The standing GET stream is left to the session; every other request has its own deadline.
        const signals = [...(init?.signal ? [init.signal] : []), ...(init?.method === 'GET' ? [] : [AbortSignal.timeout(timeoutMs)])];
        const response = await fetchProvider(url, { ...init, redirect: 'error', ...(signals.length ? { signal: AbortSignal.any(signals) } : {}) });
        if (response.ok || (response.status === 405 && init?.method !== 'POST')) return response;
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new TruthError('access');
        if (response.status === 429) throw new TruthError('rate_limited');
        throw unavailable();
      },
    });
    const client = new Client(commerceInfo);
    try {
      await client.connect(transport, { timeout: timeoutMs, signal });
      return { client, transport };
    } catch (error) {
      await client.close().catch(() => {});
      throw error;
    }
  }

  async function release(session: Promise<Session> | undefined): Promise<void> {
    const opened = await session?.catch(() => undefined);
    if (!opened) return;
    if (opened.transport.sessionId) await opened.transport.terminateSession().catch(() => {});
    await opened.client.close().catch(() => {});
  }

  async function call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ payload: unknown; isError: boolean }> {
    if (!credential) throw new TruthError('access');
    signal?.throwIfAborted();
    const session = connection ??= open(signal);
    try {
      const { client } = await session;
      signal?.throwIfAborted();
      const result = await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema, { timeout: timeoutMs, signal });
      return { payload: decodeResult(result), isError: result.isError === true };
    } catch (error) {
      // Any transport failure retires the session, so the next call opens a fresh one.
      if (connection === session) connection = undefined;
      void release(session);
      throw error instanceof TruthError ? error : unavailable();
    }
  }

  return {
    async consult(category, question) {
      const { payload, isError } = await call('axioms_consult', { category, question });
      return mapShelf(payload, isError);
    },
    async ground(category) {
      const { payload, isError } = await call('axioms_ground', { category });
      return mapShelf(payload, isError);
    },
    async check(input, signal) {
      const args = 'checkId' in input ? { check_id: input.checkId } : { claim: input.claim, ...(input.category ? { category: input.category } : {}) };
      const { payload, isError } = await call('axioms_check', args, signal);
      return mapCheck(payload, isError);
    },
    async close() {
      const pending = connection;
      connection = undefined;
      await release(pending);
    },
  };
}
