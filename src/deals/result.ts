import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { Card, Deal, Outcome, ProviderLookup } from '../contract.ts';

const accessReasons = new Set(['developer_access_required', 'access_pending', 'insufficient_scope', 'keyed_only', 'principal_suspended']);
const rateReasons = new Set(['rate_capped', 'rate_limited']);
const merchantTiers = new Set<unknown>(['unauthenticated', 'explorer', 'builder', 'pro', 'scale', 'enterprise']);
type Refusal = { reason: string; retryAfterSeconds?: number };

type Data = Record<string, unknown>;
function isRecord(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function decodeResult(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  if (result.content.length !== 1 || result.content[0].type !== 'text') return undefined;
  const { text } = result.content[0];
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function knownReason(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const reason = value.trim().replace(/^MCP error -?\d+:\s*/, '').match(/^([a-z_]+)(?:$|[:\s])/i)?.[1];
  return reason && (accessReasons.has(reason) || rateReasons.has(reason)
    || reason === 'merchant_not_found' || reason === 'retrieval_failure') ? reason : undefined;
}

export function refusal(value: unknown): Refusal | undefined {
  if (!isRecord(value)) {
    const reason = knownReason(value);
    return reason ? { reason } : undefined;
  }
  const error = isRecord(value.error) ? value.error : {};
  const reason = [value.reason, value.error, value.code, error.reason, error.code].map(knownReason).find(Boolean);
  if (!reason) return undefined;
  return {
    reason,
    retryAfterSeconds: retryDelay(value.retry_after_seconds ?? value.retry_after ?? error.retry_after_seconds ?? error.retry_after),
  };
}

export function retryDelay(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
  if (typeof value === 'string' && /^[A-Z][a-z]{2}, .+ GMT$/.test(value)) {
    value = Math.max(0, Math.ceil((Date.parse(value) - Date.now()) / 1000));
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function refusalError(detail?: Refusal): DealsError {
  if (detail && accessReasons.has(detail.reason)) return new DealsError(403, 'access');
  if (detail && rateReasons.has(detail.reason)) return new DealsError(429, 'rate_limited', detail.retryAfterSeconds);
  return new DealsError(502, 'unavailable');
}

function invalidResponse(): never {
  throw new DealsError(502, 'unavailable');
}

function nullableText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') return invalidResponse();
  return value;
}

function isTimestamp(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(?:T.+(?:Z|[+-]\d{2}:?\d{2}))?$/.test(date) || !Number.isFinite(Date.parse(date))) return false;
  const day = new Date(date.slice(0, 10));
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date.slice(0, 10);
}

function timestamp(value: unknown): string | null {
  const date = nullableText(value);
  if (date !== null && !isTimestamp(date)) return invalidResponse();
  return date;
}

// Optional display terms fail soft: an absent or malformed value is null and nothing is thrown.
function softPercent(value: unknown): number | null {
  return typeof value === 'number' && value > 0 && value <= 100 ? value : null;
}

function softCents(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function softDate(value: unknown): string | null {
  return typeof value === 'string' && isTimestamp(value) ? value : null;
}

const maxDeals = 5;

// Code-free store offers. A deal never carries a code reference, so none is read here.
function mapDeals(value: unknown, hosts: Set<string>): Deal[] {
  if (!Array.isArray(value)) return [];
  const deals: Deal[] = [];
  for (const row of value) {
    if (deals.length === maxDeals) break;
    if (!isRecord(row) || typeof row.title !== 'string' || !row.title.trim()) continue;
    // The deal's own page, or the store page when the deal has none. A deal link that is
    // present but not allowed leaves the deal without a link.
    const link = typeof row.deal_url === 'string' ? row.deal_url : row.store_url;
    deals.push({
      title: row.title, percentOff: softPercent(row.percent_off), amountOffCents: softCents(row.amount_off_cents),
      minimumSpendCents: softCents(row.minimum_spend_cents),
      startsOn: softDate(row.starts_on), endsOn: softDate(row.ends_on),
      destination: destination(typeof link === 'string' ? link : null, hosts),
    });
  }
  return deals;
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.trim())) return invalidResponse();
  return value;
}

function destination(value: string | null, hosts: Set<string>): string | null {
  if (!value || !/^https:\/\//i.test(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return null;
  // URL normalizes empty userinfo away, so also reject its raw delimiter.
  const authority = value.slice(8).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes('@')) return null;
  const url = URL.parse(value);
  return url && !url.port && hosts.has(url.hostname) ? value : null;
}

function unresolved(merchant: string): ProviderLookup {
  return {
    mode: 'live', merchant, state: 'unresolved', capsule: null, channels: [], caveats: [],
    evidenceAt: null, freshness: 'unmeasured', checkoutLink: null, offers: [], deals: [],
  };
}

function checkoutRefusal(merchant: string, detail: Refusal | undefined): ProviderLookup {
  if (detail?.reason === 'merchant_not_found') return unresolved(merchant);
  throw refusalError(detail);
}

// The live provider writes merchant.domain as a URL (observed: "http://www.focusrite.com")
// while the published schema describes a bare domain. Accept exactly the reviewed spellings
// of the configured domain: an optional "http://" or "https://", an optional "www.", the
// domain itself and an optional single trailing "/", in any case, ignoring surrounding
// whitespace. Anything else (a port, path, query, fragment, credentials, another scheme,
// a trailing dot or another spelling of the host) is a mismatch.
export function sameMerchantDomain(returned: string, configured: string): boolean {
  const domain = configured.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Case-insensitive without the u flag, so no non-ASCII letter folds onto an ASCII one.
  return new RegExp(`^(?:https?://)?(?:www\\.)?${domain}/?$`, 'i').test(returned.trim());
}

export function mapCheckout(card: Card, payload: unknown, isError: boolean): ProviderLookup {
  const merchant = card.merchant;
  if (isError) {
    return checkoutRefusal(merchant, refusal(payload) ?? refusal(isRecord(payload) ? payload.simplycodes : undefined));
  }
  if (!isRecord(payload) || payload.contract !== 'axioms/1'
    || (payload.checkout_link !== null && typeof payload.checkout_link !== 'string')
    || payload.price !== null || payload.price_status !== 'no_live_price_source'
    || (payload.reason !== undefined && typeof payload.reason !== 'string')
    || (payload.simplycodes !== null && !isRecord(payload.simplycodes))) return invalidResponse();

  const data = payload.simplycodes;
  if (payload.status === 'unresolved' || payload.status === 'refused') {
    const detail = refusal(payload) ?? refusal(data);
    return payload.status === 'unresolved' && !detail ? unresolved(merchant) : checkoutRefusal(merchant, detail);
  }
  if (payload.status !== 'ok' || !data || !isRecord(data.merchant)
    || typeof data.merchant.domain !== 'string' || !sameMerchantDomain(data.merchant.domain, merchant)
    || typeof data.merchant.name !== 'string' || typeof data.merchant.slug !== 'string'
    || (data.merchant.id !== null && !Number.isFinite(data.merchant.id))
    || !merchantTiers.has(data.tier) || typeof data.keyed !== 'boolean'
    || (data.serving_mode !== 'literal' && data.serving_mode !== 'reveal')
    || typeof data.platform_origin !== 'string' || typeof data.capsule !== 'string'
    || !isRecord(data.meta) || !Array.isArray(data.offers)) return invalidResponse();

  const channels = textList(data.channels_observed);
  const caveats = textList(data.caveats);
  if (caveats.includes('merchant_mismatch')) return invalidResponse();
  const { verified_at, freshness, ttl_seconds, expected_decay_rate, source, methodology_url,
    attribution_guidance, comparability, generated_at } = data.meta;
  if ((ttl_seconds !== 'unmeasured' && (typeof ttl_seconds !== 'number' || !Number.isSafeInteger(ttl_seconds) || ttl_seconds <= 0))
    || (expected_decay_rate !== 'unmeasured' && !Number.isFinite(expected_decay_rate))
    || source !== 'simplycodes_scssl' || typeof methodology_url !== 'string'
    || typeof attribution_guidance !== 'string' || typeof comparability !== 'string'
    || timestamp(generated_at) === null) return invalidResponse();
  const evidenceAt = timestamp(verified_at);
  if (freshness !== 'measured' && freshness !== 'stale' && freshness !== 'unmeasured') return invalidResponse();

  let state: ProviderLookup['state'];
  switch (data.verdict) {
    case 'VERIFIED_OK': state = data.offers.length ? 'offers' : 'empty'; break;
    case 'CONFIDENT_NO':
      if (!channels.length) return invalidResponse();
      state = 'scoped_negative';
      break;
    case 'UNTESTED': state = 'untested'; break;
    case 'WITHHELD': state = 'withheld'; break;
    default: return invalidResponse();
  }
  if (state !== 'offers' && data.offers.length) return invalidResponse();

  // These hosts come from the server-owned card and the reviewed SimplyCodes domain.
  const hosts = new Set([merchant.toLowerCase(), new URL(card.retailerUrl).hostname, 'simplycodes.com', 'www.simplycodes.com']);
  const offers = data.offers.map<ProviderLookup['offers'][number]>(row => {
    if (!isRecord(row)) return invalidResponse();
    const testStatus = row.status;
    if (testStatus !== 'green' && testStatus !== 'yellow' && testStatus !== 'red' && testStatus !== 'untested') {
      return invalidResponse();
    }
    const codeRef = row.code_ref;
    if (codeRef !== null && (typeof codeRef !== 'string' || !codeRef.trim())) return invalidResponse();
    const store = row.store_url;
    if (typeof store !== 'string' || typeof row.verified !== 'boolean') return invalidResponse();
    const reveal = nullableText(row.reveal_url);
    const title = nullableText(row.title);
    return {
      title: title?.trim() ? title : 'Store offer',
      testStatus, testedAt: timestamp(row.last_verified_at), codeRef,
      destination: destination(reveal ?? store, hosts),
      percentOff: softPercent(row.percent_off), minimumSpendCents: softCents(row.minimum_spend_cents),
      endsOn: softDate(row.ends_on),
    };
  });
  return {
    mode: 'live', merchant, state, capsule: data.capsule, channels, caveats, evidenceAt, freshness,
    checkoutLink: state === 'offers' ? destination(payload.checkout_link, hosts) : null, offers,
    deals: state === 'offers' || state === 'empty' ? mapDeals(data.deals, hosts) : [],
  };
}

export function verifyReceipt(receipt: unknown, merchant: string, codeRef: string, outcome: Outcome): void {
  if (!isRecord(receipt) || receipt.recorded !== true || receipt.merchant !== merchant
    || receipt.code_ref !== codeRef || receipt.outcome !== outcome
    || (receipt.issue !== null && typeof receipt.issue !== 'string')
    || timestamp(receipt.received_at) === null || typeof receipt.standing_note !== 'string') {
    invalidResponse();
  }
}
