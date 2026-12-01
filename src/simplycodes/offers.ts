// Validate and normalize SimplyCodes answers into the small contract the UI renders.
// Rules: keep provider order, relay URLs verbatim, never invent a date or a verdict,
// and send any shape we do not understand to a neutral invalid state.

export type Verdict = 'VERIFIED_OK' | 'CONFIDENT_NO' | 'UNTESTED' | 'WITHHELD';
const VERDICTS = new Set<Verdict>(['VERIFIED_OK', 'CONFIDENT_NO', 'UNTESTED', 'WITHHELD']);
const OFFER_STATUSES = new Set(['green', 'yellow', 'red', 'untested']);

export type OfferView = {
  codeRef: string | null;
  title: string | null;
  // Present only on paid tiers (serving_mode literal).
  code: string | null;
  revealUrl: string | null;
  storeUrl: string | null;
  status: 'green' | 'yellow' | 'red' | 'untested';
  verified: boolean;
  percentOff: number | null;
  amountOff: number | null;
  minimumSpendCents: number | null;
  storewide: boolean | null;
  exclusive: boolean | null;
  successRate: number | null;
  checkoutTests: number | null;
  lastVerifiedAt: string | null;
  endsOn: string | null;
};

export type LookupState = 'offers' | 'confident_no' | 'no_offers' | 'withheld' | 'unconfirmed';

export type MerchantCodesView = {
  state: LookupState;
  merchant: { name: string; domain: string | null };
  tier: string;
  servingMode: 'literal' | 'reveal';
  verdict: Verdict;
  channelsObserved: string[];
  capsule: string;
  offers: OfferView[];
  caveats: string[];
  provenance: {
    verifiedAt: string | null;
    freshness: 'measured' | 'unmeasured' | 'stale';
    ttlSeconds: number | null;
    methodologyUrl: string | null;
    attributionGuidance: string | null;
    generatedAt: string | null;
  };
  // True when the provider says the read is behind schedule or its TTL has lapsed.
  stale: boolean;
};

export type CodeCheckView = {
  merchant: { name: string; domain: string | null };
  verdict: Verdict;
  channelsObserved: string[];
  capsule: string;
  verifiedAt: string | null;
  caveats: string[];
  // Binds a shopper-confirmed outcome to this exact checked code.
  codeRef: string | null;
};

export type Invalid = { invalid: true; reason: string };

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

// Relay a provider URL unchanged, but only if it is an absolute https URL.
// Anything else is dropped rather than rewritten.
export function safeLink(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? v : null;
  } catch {
    return null;
  }
}

function isoOrNull(v: unknown): string | null {
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? s : null;
}

function merchantOf(v: unknown): { name: string; domain: string | null } | null {
  if (!isObj(v) || !str(v.name)) return null;
  return { name: v.name, domain: str(v.domain) };
}

export function normalizeOffer(raw: unknown): OfferView | null {
  if (!isObj(raw)) return null;
  if (!OFFER_STATUSES.has(raw.status) || typeof raw.verified !== 'boolean') return null;
  if (!('code_ref' in raw) || (raw.code_ref !== null && typeof raw.code_ref !== 'string')) return null;
  return {
    codeRef: raw.code_ref,
    title: str(raw.title),
    code: str(raw.code),
    revealUrl: safeLink(raw.reveal_url),
    storeUrl: safeLink(raw.store_url),
    status: raw.status,
    verified: raw.verified,
    percentOff: num(raw.percent_off),
    amountOff: num(raw.amount_off),
    minimumSpendCents: num(raw.minimum_spend_cents),
    storewide: bool(raw.storewide),
    exclusive: bool(raw.exclusive),
    successRate: num(raw.success_rate),
    checkoutTests: num(raw.checkout_tests),
    lastVerifiedAt: isoOrNull(raw.last_verified_at),
    endsOn: str(raw.ends_on),
  };
}

export function normalizeMerchantCodes(raw: unknown, now: Date = new Date()): MerchantCodesView | Invalid {
  if (!isObj(raw)) return { invalid: true, reason: 'not_an_object' };
  const merchant = merchantOf(raw.merchant);
  if (!merchant) return { invalid: true, reason: 'merchant_missing' };
  if (!VERDICTS.has(raw.verdict)) return { invalid: true, reason: 'unknown_verdict' };
  if (raw.serving_mode !== 'literal' && raw.serving_mode !== 'reveal') return { invalid: true, reason: 'unknown_serving_mode' };
  if (!Array.isArray(raw.offers)) return { invalid: true, reason: 'offers_missing' };
  if (!isObj(raw.meta)) return { invalid: true, reason: 'meta_missing' };

  const offers: OfferView[] = [];
  for (const o of raw.offers) {
    const view = normalizeOffer(o);
    // One malformed row invalidates the answer: partial rendering could reorder the provider's ranking.
    if (!view) return { invalid: true, reason: 'offer_shape' };
    offers.push(view);
  }

  const meta = raw.meta;
  const freshness = ['measured', 'unmeasured', 'stale'].includes(meta.freshness) ? meta.freshness : 'unmeasured';
  const verifiedAt = isoOrNull(meta.verified_at);
  const ttlSeconds = typeof meta.ttl_seconds === 'number' && meta.ttl_seconds > 0 ? meta.ttl_seconds : null;
  const caveats = strings(raw.caveats);
  const ttlLapsed =
    verifiedAt !== null && ttlSeconds !== null && now.getTime() - Date.parse(verifiedAt) > ttlSeconds * 1000;
  const stale = freshness === 'stale' || caveats.includes('stale_upstream') || ttlLapsed;

  let state: LookupState;
  if (caveats.includes('merchant_mismatch')) state = 'unconfirmed';
  else if (raw.verdict === 'WITHHELD') state = 'withheld';
  else if (offers.length > 0) state = 'offers';
  else if (raw.verdict === 'CONFIDENT_NO') state = 'confident_no';
  else state = 'no_offers';

  return {
    state,
    merchant,
    tier: str(raw.tier) ?? 'unknown',
    servingMode: raw.serving_mode,
    verdict: raw.verdict,
    channelsObserved: strings(raw.channels_observed),
    capsule: str(raw.capsule) ?? '',
    // A mismatched merchant asserts nothing, so its offers are not shown.
    offers: state === 'unconfirmed' ? [] : offers,
    caveats,
    provenance: {
      verifiedAt,
      freshness,
      ttlSeconds,
      methodologyUrl: safeLink(meta.methodology_url),
      attributionGuidance: str(meta.attribution_guidance),
      generatedAt: isoOrNull(meta.generated_at),
    },
    stale,
  };
}

export function normalizeCodeCheck(raw: unknown): CodeCheckView | Invalid {
  if (!isObj(raw)) return { invalid: true, reason: 'not_an_object' };
  const merchant = merchantOf(raw.merchant);
  if (!merchant) return { invalid: true, reason: 'merchant_missing' };
  if (!VERDICTS.has(raw.verdict)) return { invalid: true, reason: 'unknown_verdict' };
  return {
    merchant,
    verdict: raw.verdict,
    channelsObserved: strings(raw.channels_observed),
    capsule: str(raw.capsule) ?? '',
    verifiedAt: isObj(raw.meta) ? isoOrNull(raw.meta.verified_at) : null,
    caveats: strings(raw.caveats),
    codeRef: str(raw.code_ref),
  };
}
