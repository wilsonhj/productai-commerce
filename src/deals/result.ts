import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { Card, Deal, Deals, Outcome, ProviderLookup, StoreCheck } from '../contract.ts';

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

function hasRefusal(value: unknown): boolean {
  return isRecord(value) && (value.status === 'refused'
    || value.reason != null || value.code != null || value.error != null);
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

/** A provider date: a real calendar day, optionally with a time and an explicit offset. */
export function isTimestamp(date: string): boolean {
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

// A merchant read holds validated evidence and structurally safe HTTPS links.
// A link's host is checked against the requesting card before the read is served.
export type MerchantLookup = Omit<ProviderLookup, 'deals'> & {
  deals: (Omit<Deal, 'title'> & { title: string | null })[];
  providerExpiry?: number;
};
export type MerchantDeals = Deals & {
  lookupMerchant(merchant: string): Promise<MerchantLookup>;
  // The store check on its own: no checkout lookup is sent. Null when there is no usable record.
  checkStore(merchant: string): Promise<StoreCheck | null>;
};

// Code-free store offers. A deal never carries a code reference, so none is read here.
function mapDeals(value: unknown): MerchantLookup['deals'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => {
    if (!isRecord(row) || (row.title !== null && (typeof row.title !== 'string' || !row.title.trim()))) return [];
    // The deal's own page, or the store page when the deal has none. A deal link that is
    // present but not allowed leaves the deal without a link.
    const link = typeof row.deal_url === 'string' ? row.deal_url : row.store_url;
    return [{
      title: row.title, percentOff: softPercent(row.percent_off), amountOffCents: softCents(row.amount_off_cents),
      minimumSpendCents: softCents(row.minimum_spend_cents),
      startsOn: softDate(row.starts_on), endsOn: softDate(row.ends_on),
      destination: safeHttps(typeof link === 'string' ? link : null),
    }];
  });
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.trim())) return invalidResponse();
  return value;
}

function destinationHost(value: string | null): string | null {
  if (!value || !/^https:\/\//i.test(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return null;
  // URL normalizes empty userinfo away, so also reject its raw delimiter.
  const authority = value.slice(8).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes('@')) return null;
  const url = URL.parse(value);
  return url && !url.port ? url.hostname : null;
}

function safeHttps(value: string | null): string | null {
  return destinationHost(value) ? value : null;
}

function offerLinkKind(action: unknown, reveal: string | null): NonNullable<ProviderLookup['offers'][number]['linkKind']> | null {
  if (reveal === null) return 'store_page';
  switch (action) {
    case 'visit':
    case 'store_page':
      return 'store_page';
    case 'reveal':
    case 'reveal_code':
    case null:
    case undefined:
      return 'reveal_code';
    default:
      return null;
  }
}

/** The read as served for a card: links only to the card's own store and SimplyCodes. */
export function projectCheckout(card: Card, answer: MerchantLookup): ProviderLookup {
  return permitLinks(answer, [card.merchant, new URL(card.retailerUrl).hostname]);
}

/**
 * The read with every link whose host is not one of the allowed hosts or SimplyCodes removed. A
 * permitted link is served exactly as the provider gave it.
 */
export function permitLinks({ providerExpiry: _providerExpiry, ...answer }: MerchantLookup, allowedHosts: string[]): ProviderLookup {
  const hosts = new Set([...allowedHosts.map(host => host.toLowerCase()), 'simplycodes.com', 'www.simplycodes.com']);
  // Offline examples use their own reserved merchant on all cards.
  if (answer.mode === 'fixture') hosts.add(answer.merchant.toLowerCase());
  function permitted(link: string | null): string | null {
    const host = destinationHost(link);
    return host && hosts.has(host) ? link : null;
  }
  const deals: Deal[] = [];
  for (const deal of answer.deals) {
    const destination = permitted(deal.destination);
    // The terms the reader prints for an untitled deal: percent, minimum, start and end.
    // A start prints only while it is in the future; this has no clock, so any start keeps the deal.
    const hasVisibleTerms = deal.percentOff || deal.minimumSpendCents || deal.startsOn || deal.endsOn;
    if (deal.title === null && !destination && !hasVisibleTerms) continue;
    deals.push({ ...deal, title: deal.title ?? 'Store deal', destination });
    if (deals.length === maxDeals) break;
  }
  return {
    ...answer,
    checkoutLink: permitted(answer.checkoutLink),
    offers: answer.offers.map(offer => {
      const destination = permitted(offer.destination);
      return { ...offer, destination, ...(offer.linkKind !== undefined && { linkKind: destination ? offer.linkKind : null }) };
    }),
    deals,
  };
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
export function sameMerchantDomain(returned: string, configured: string, path = ''): boolean {
  const domain = configured.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Case-insensitive without the u flag, so no non-ASCII letter folds onto an ASCII one.
  return new RegExp(`^(?:https?://)?(?:www\\.)?${domain}${path}/?$`, 'i').test(returned.trim());
}
// A checkout record can name a regional start page of the same host (observed:
// "https://www.lego.com/en-au" for lego.com). It is read, with a caveat about the country.
const regionalDomain = (returned: string, configured: string) =>
  sameMerchantDomain(returned, configured, '/[a-z]{2}(?:[-_/][a-z]{2})?');

export function mapCheckout(merchant: string, payload: unknown, isError: boolean): MerchantLookup {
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
    if (payload.status === 'unresolved' && !detail && !hasRefusal(payload) && !hasRefusal(data)) return unresolved(merchant);
    return checkoutRefusal(merchant, detail);
  }
  if (payload.status !== 'ok' || !data || !isRecord(data.merchant)
    || typeof data.merchant.domain !== 'string'
    || (!sameMerchantDomain(data.merchant.domain, merchant) && !regionalDomain(data.merchant.domain, merchant))
    || typeof data.merchant.name !== 'string' || typeof data.merchant.slug !== 'string'
    || (data.merchant.id !== null && !Number.isFinite(data.merchant.id))
    || !merchantTiers.has(data.tier) || typeof data.keyed !== 'boolean'
    || (data.serving_mode !== 'literal' && data.serving_mode !== 'reveal')
    || typeof data.platform_origin !== 'string' || typeof data.capsule !== 'string'
    || !isRecord(data.meta) || !Array.isArray(data.offers)) return invalidResponse();

  const channels = textList(data.channels_observed);
  const caveats = textList(data.caveats);
  if (caveats.includes('merchant_mismatch')) return invalidResponse();
  if (regionalDomain(data.merchant.domain, merchant)) caveats.push('regional_storefront');
  const { verified_at, freshness, ttl_seconds, expected_decay_rate, source, methodology_url,
    attribution_guidance, comparability, generated_at } = data.meta;
  const generatedAt = timestamp(generated_at);
  if ((ttl_seconds !== 'unmeasured' && (typeof ttl_seconds !== 'number' || !Number.isSafeInteger(ttl_seconds) || ttl_seconds <= 0))
    || (expected_decay_rate !== 'unmeasured' && !Number.isFinite(expected_decay_rate))
    || source !== 'simplycodes_scssl' || typeof methodology_url !== 'string'
    || typeof attribution_guidance !== 'string' || typeof comparability !== 'string'
    || generatedAt === null) return invalidResponse();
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
      destination: safeHttps(reveal ?? store),
      linkKind: offerLinkKind(row.action_kind, reveal),
      percentOff: softPercent(row.percent_off), minimumSpendCents: softCents(row.minimum_spend_cents),
      endsOn: softDate(row.ends_on),
    };
  });
  return {
    mode: 'live', merchant, state, capsule: data.capsule, channels, caveats, evidenceAt, freshness,
    checkoutLink: state === 'offers' ? safeHttps(payload.checkout_link) : null, offers,
    // Code-free deals were never checkout-tested, so a store whose codes are untested may still list them.
    deals: state === 'offers' || state === 'empty' || state === 'untested' ? mapDeals(data.deals) : [],
    providerExpiry: typeof ttl_seconds === 'number' ? Date.parse(generatedAt) + ttl_seconds * 1000 : undefined,
  };
}

// Offer fields that cannot hold a code. Any other text in an offer may be one.
const plainFields = new Set(['offer_type', 'status', 'last_verified_at', 'ends_on', 'starts_on', 'store_url', 'reveal_url', 'deal_url', 'action_kind', 'title',
  'success_rate_by_channel']);
function texts(value: unknown): string[] {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim() ? [String(value).trim()] : [];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(texts) : [];
}
// Text only: the measurements beside a code are numbers under their own names.
const offerTexts = (row: Data) => Object.entries(row).flatMap(([field, value]) =>
  plainFields.has(field) || typeof value === 'number' ? [] : texts(value));

/**
 * A paid plan's answer with the codes left behind. The provider does not document which field holds a code,
 * so all of its free text is dropped, and a link or channel that repeats text from an offer is dropped too.
 */
export function withoutCodes(answer: MerchantLookup, payload: unknown): MerchantLookup {
  const { offers, deals } = (payload as { simplycodes: { offers: Data[]; deals?: unknown } }).simplycodes;
  const rows = [...offers, ...(Array.isArray(deals) ? deals.filter(isRecord) : [])];
  const hidden = rows.flatMap(row => [...offerTexts(row),
    ...(typeof row.title === 'string' ? row.title.match(/(?<![\p{L}\p{N}])(?=[\p{Lu}\p{N}_-]*\p{Lu})[\p{Lu}\p{N}_-]{3,}(?![\p{L}\p{N}])/gu) ?? [] : [])])
    .map(text => text.toLowerCase());
  function repeats(value: string): boolean {
    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch { return true; }
    return hidden.some(text => value.toLowerCase().includes(text) || decoded.toLowerCase().includes(text));
  }
  return {
    ...answer, capsule: null, checkoutLink: null,
    channels: answer.channels.filter(channel => !repeats(channel)),
    caveats: [...answer.caveats.filter(caveat => /^(?:stale_upstream|regional_storefront)$/.test(caveat)), 'codes_withheld'],
    offers: answer.offers.map(offer => ({ ...offer, title: 'Store offer', codeRef: null,
      destination: offer.destination && !repeats(offer.destination) ? offer.destination : null })),
    deals: answer.deals.map(deal => ({ ...deal, title: 'Store deal', destination: null })),
  };
}

const storeVerdicts = new Set<unknown>(['VERIFIED_OK', 'CONFIDENT_NO', 'UNTESTED']);
// Caveats under which the provider asserts nothing usable about this store.
const voidingCaveats = new Set(['merchant_mismatch', 'not_yet_materialized', 'merchant_identity_unverified', 'projection_mismatch']);

// get_merchant_verification is supplementary: it fails soft. Anything refused, malformed,
// withheld or about another merchant becomes null and never affects the checkout answer.
export function mapVerification(merchant: string, payload: unknown, isError: boolean): StoreCheck | null {
  if (isError || !isRecord(payload) || hasRefusal(payload) || !isRecord(payload.merchant) || !isRecord(payload.meta)) return null;
  const { verdict, working_count: workingCount, last_verified_at: lastTestedAt, freshness, caveats, meta } = payload;
  const domain = payload.merchant.domain;
  if (typeof domain !== 'string' || !sameMerchantDomain(domain, merchant)) return null;
  if (!storeVerdicts.has(verdict) || meta.source !== 'simplycodes_scssl') return null;
  if (workingCount !== null && (typeof workingCount !== 'number' || !Number.isSafeInteger(workingCount) || workingCount < 0)) return null;
  if (lastTestedAt !== null && (typeof lastTestedAt !== 'string' || !isTimestamp(lastTestedAt))) return null;
  if (freshness !== 'measured' && freshness !== 'stale' && freshness !== 'unmeasured') return null;
  if (!Array.isArray(caveats) || !caveats.every(item => typeof item === 'string')) return null;
  if (caveats.some(item => voidingCaveats.has(item))) return null;
  return {
    verdict: verdict as StoreCheck['verdict'],
    workingCount,
    lastTestedAt,
    stale: freshness === 'stale' || meta.freshness === 'stale' || caveats.includes('stale_upstream'),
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
