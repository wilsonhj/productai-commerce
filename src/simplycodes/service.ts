// The one place the app talks to SimplyCodes. It chooses live or offline replay, validates
// answers, remembers which code_refs it served so outcomes can be bound to them, and refuses
// to forward any outcome that was not served live for that merchant.

import { randomUUID } from 'node:crypto';
import { SimplyCodesClient, failure, type ProviderFailure } from './mcp-client.ts';
import { normalizeCodeCheck, normalizeMerchantCodes, type CodeCheckView, type MerchantCodesView } from './offers.ts';
import { replayCodeCheck, replayMerchantCodes } from './fixtures.ts';

export type Mode = 'live' | 'replay';

export type LookupResponse =
  | { ok: true; mode: Mode; lookupId: string; result: MerchantCodesView; elapsedMs: number }
  | { ok: false; mode: Mode; error: ProviderFailure };

export type CodeCheckResponse =
  | { ok: true; mode: Mode; lookupId: string; result: CodeCheckView }
  | { ok: false; mode: Mode; error: ProviderFailure };

export const OUTCOMES = ['worked', 'failed', 'expired', 'not_applicable'] as const;
export const ISSUES = ['expired', 'minimum_not_met', 'excluded_items', 'invalid', 'other'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type Issue = (typeof ISSUES)[number];

export type OutcomeRequest = { lookupId: string; codeRef: string; outcome: Outcome; issue?: Issue };
export type OutcomeResponse =
  | { ok: true; forwarded: boolean; note: string }
  | { ok: false; status: number; reason: string };

type ServedLookup = { merchantQuery: string; codeRefs: Set<string>; live: boolean; createdAt: number };

const LOOKUP_TTL_MS = 60 * 60 * 1000;
const MAX_LOOKUPS = 5000;
const CACHE_MS = 60 * 1000;

export function normalizeMerchantQuery(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let q = input.trim();
  // Accept pasted store URLs and reduce them to a bare domain: we never fetch them.
  if (/^https?:\/\//i.test(q)) {
    try {
      q = new URL(q).hostname;
    } catch {
      return null;
    }
  }
  q = q.replace(/^www\./i, '');
  if (q.length < 2 || q.length > 120) return null;
  if (!/^[\p{L}\p{N} .&'’\-]+$/u.test(q)) return null;
  return q;
}

export class SavingsService {
  readonly mode: Mode;
  #client: SimplyCodesClient;
  #lookups = new Map<string, ServedLookup>();
  #cache = new Map<string, { at: number; value: LookupResponse }>();
  #reported = new Set<string>();

  constructor(client: SimplyCodesClient, mode?: Mode) {
    this.#client = client;
    this.mode = mode ?? (client.configured ? 'live' : 'replay');
  }

  #remember(merchantQuery: string, codeRefs: (string | null)[], live: boolean): string {
    const now = Date.now();
    // Maps iterate in insertion order, so the first keys are the oldest lookups.
    for (const id of this.#lookups.keys()) {
      if (this.#lookups.size < MAX_LOOKUPS) break;
      this.#lookups.delete(id);
    }
    const id = randomUUID();
    const refs = new Set(codeRefs.filter((r): r is string => typeof r === 'string'));
    this.#lookups.set(id, { merchantQuery, codeRefs: refs, live, createdAt: now });
    return id;
  }

  async lookup(merchantQuery: string): Promise<LookupResponse> {
    const key = merchantQuery.toLowerCase();
    const cached = this.#cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_MS && cached.value.ok) {
      // Re-issue a fresh lookup id bound to the same served refs.
      const v = cached.value;
      const lookupId = this.#remember(merchantQuery, v.result.offers.map((o) => o.codeRef), this.mode === 'live');
      return { ...v, lookupId };
    }

    const raw =
      this.mode === 'live'
        ? await this.#client.callTool('get_merchant_codes', { merchant: merchantQuery, limit: 10 })
        : replayMerchantCodes(merchantQuery);
    if (!raw.ok) return { ok: false, mode: this.mode, error: raw };
    const elapsedMs = 'elapsedMs' in raw ? raw.elapsedMs : 0;

    const result = normalizeMerchantCodes(raw.structured);
    if ('invalid' in result) {
      console.warn(`[simplycodes] get_merchant_codes schema rejected: ${result.reason}`);
      return {
        ok: false,
        mode: this.mode,
        error: failure('invalid_response', 'SimplyCodes sent an answer this app does not understand yet.', {
          code: result.reason,
        }),
      };
    }

    const lookupId = this.#remember(merchantQuery, result.offers.map((o) => o.codeRef), this.mode === 'live');
    const value: LookupResponse = { ok: true, mode: this.mode, lookupId, result, elapsedMs };
    this.#cache.set(key, { at: Date.now(), value });
    return value;
  }

  async checkCode(merchantQuery: string, code: string): Promise<CodeCheckResponse> {
    const raw =
      this.mode === 'live'
        ? await this.#client.callTool('verify_promo_code', { merchant: merchantQuery, promo_code: code })
        : replayCodeCheck(merchantQuery, code);
    if (!raw.ok) return { ok: false, mode: this.mode, error: raw };
    const result = normalizeCodeCheck(raw.structured);
    if ('invalid' in result) {
      console.warn(`[simplycodes] verify_promo_code schema rejected: ${result.reason}`);
      return {
        ok: false,
        mode: this.mode,
        error: failure('invalid_response', 'SimplyCodes sent an answer this app does not understand yet.'),
      };
    }
    const lookupId = this.#remember(merchantQuery, [result.codeRef], this.mode === 'live');
    return { ok: true, mode: this.mode, lookupId, result };
  }

  // Forward a shopper-confirmed outcome only when it is bound to a code_ref this server
  // served live for this lookup. Fixtures, unknown lookups and unknown refs write nothing.
  async reportOutcome(req: OutcomeRequest): Promise<OutcomeResponse> {
    if (!OUTCOMES.includes(req.outcome)) return { ok: false, status: 400, reason: 'Unknown outcome.' };
    if (req.issue !== undefined && (req.outcome !== 'failed' || !ISSUES.includes(req.issue))) {
      return { ok: false, status: 400, reason: 'An issue can only accompany a failed outcome.' };
    }
    const served = this.#lookups.get(req.lookupId);
    if (!served || Date.now() - served.createdAt > LOOKUP_TTL_MS) {
      return { ok: false, status: 404, reason: 'That lookup has expired. Check the store again.' };
    }
    if (!served.codeRefs.has(req.codeRef)) {
      return { ok: false, status: 409, reason: 'That offer was not part of this lookup.' };
    }
    const dedupeKey = `${req.lookupId}:${req.codeRef}`;
    if (this.#reported.has(dedupeKey)) return { ok: true, forwarded: false, note: 'Already recorded. Thanks!' };
    this.#reported.add(dedupeKey);

    if (!served.live) {
      return { ok: true, forwarded: false, note: 'Offline sample: nothing was sent to SimplyCodes.' };
    }
    const res = await this.#client.callTool('report_code_outcome', {
      merchant: served.merchantQuery,
      code_ref: req.codeRef,
      outcome: req.outcome,
      ...(req.issue ? { issue: req.issue } : {}),
    });
    if (!res.ok) {
      this.#reported.delete(dedupeKey);
      return { ok: false, status: 502, reason: res.reason };
    }
    return { ok: true, forwarded: true, note: 'Thanks. SimplyCodes recorded what happened.' };
  }
}
