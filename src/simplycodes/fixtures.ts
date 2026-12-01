// Offline replay fixtures shaped like real SimplyCodes answers.
// They are synthetic: every URL points at example.com, every merchant name says "sample",
// and the service stamps each replayed answer so the UI labels it. They never reach upstream.

import { failure, type ProviderFailure } from './mcp-client.ts';

const meta = (overrides: Record<string, unknown> = {}) => ({
  verified_at: '2026-11-30T18:00:00.000Z',
  ttl_seconds: 86400,
  expected_decay_rate: 'unmeasured',
  freshness: 'measured',
  source: 'simplycodes_scssl',
  methodology_url: 'https://example.com/sample-methodology',
  attribution_guidance: 'Sample fixture. Relay links unchanged.',
  comparability: 'Sample fixture rates are invented for UI testing.',
  generated_at: '2026-11-30T18:00:05.000Z',
  ...overrides,
});

const base = (name: string, domain: string) => ({
  merchant: { name, slug: domain.replace(/\W+/g, '-'), domain, id: null },
  tier: 'explorer',
  keyed: true,
  serving_mode: 'reveal',
  holdout: false,
  platform_origin: 'https://example.com',
});

type Scenario = { kind: 'answer'; raw: Record<string, unknown> } | { kind: 'failure'; failure: ProviderFailure };

const scenarios: Record<string, Scenario> = {
  offers: {
    kind: 'answer',
    raw: {
      ...base('Sample Outfitters', 'offers.example'),
      verdict: 'VERIFIED_OK',
      channels_observed: ['desktop_web'],
      capsule: 'Sample: 3 of 5 tested codes worked at checkout in the last day.',
      offers: [
        {
          code_ref: 'fx_offer_1',
          title: '20% off sitewide holiday order',
          percent_off: 20,
          storewide: true,
          status: 'green',
          verified: false,
          success_rate: 0.82,
          checkout_tests: 17,
          last_verified_at: '2026-11-30T17:10:00.000Z',
          ends_on: '2026-12-24',
          store_url: 'https://example.com/store?ref=sample',
          reveal_url: 'https://example.com/reveal/fx_offer_1?src=sample',
        },
        {
          code_ref: 'fx_offer_2',
          title: '$15 off orders of $100 or more',
          amount_off: 15,
          minimum_spend_cents: 10000,
          storewide: false,
          status: 'yellow',
          verified: false,
          success_rate: 0.41,
          checkout_tests: 9,
          last_verified_at: '2026-11-28T09:00:00.000Z',
          store_url: 'https://example.com/store?ref=sample',
          reveal_url: 'https://example.com/reveal/fx_offer_2?src=sample',
        },
        {
          code_ref: null,
          title: 'Free gift wrap (untested)',
          status: 'untested',
          verified: false,
          last_verified_at: null,
          store_url: 'https://example.com/store?ref=sample',
          reveal_url: 'https://example.com/reveal/untested?src=sample',
        },
      ],
      caveats: [],
      meta: meta(),
    },
  },
  confident_no: {
    kind: 'answer',
    raw: {
      ...base('Sample Hardware (no working codes)', 'no.example'),
      verdict: 'CONFIDENT_NO',
      channels_observed: ['desktop_web', 'mobile_web'],
      capsule: 'Sample: 0 of 6 tested codes worked on desktop and mobile web.',
      offers: [],
      caveats: [],
      meta: meta(),
    },
  },
  untested: {
    kind: 'answer',
    raw: {
      ...base('Sample Books (untested)', 'untested.example'),
      verdict: 'UNTESTED',
      channels_observed: ['desktop_web'],
      capsule: 'Sample: no checkout tests on record for this store.',
      offers: [],
      caveats: ['verified_at_unknown'],
      meta: meta({ verified_at: null, ttl_seconds: 'unmeasured', freshness: 'unmeasured' }),
    },
  },
  withheld: {
    kind: 'answer',
    raw: {
      ...base('Sample Toys (withheld)', 'withheld.example'),
      verdict: 'WITHHELD',
      channels_observed: ['desktop_web'],
      capsule: 'Sample: this store resolves but its verification page is not ready.',
      offers: [],
      caveats: ['not_yet_materialized'],
      meta: meta({ verified_at: null, freshness: 'unmeasured', ttl_seconds: 'unmeasured' }),
    },
  },
  stale: {
    kind: 'answer',
    raw: {
      ...base('Sample Kitchen (stale)', 'stale.example'),
      verdict: 'VERIFIED_OK',
      channels_observed: ['desktop_web'],
      capsule: 'Sample: 1 of 2 tested codes worked, last tested two weeks ago.',
      offers: [
        {
          code_ref: 'fx_stale_1',
          title: '10% off cookware',
          percent_off: 10,
          status: 'green',
          verified: false,
          success_rate: 0.5,
          checkout_tests: 2,
          last_verified_at: '2026-11-15T12:00:00.000Z',
          store_url: 'https://example.com/kitchen',
          reveal_url: 'https://example.com/reveal/fx_stale_1',
        },
      ],
      caveats: ['stale_upstream'],
      meta: meta({ verified_at: '2026-11-15T12:00:00.000Z', freshness: 'stale' }),
    },
  },
  rate_limited: {
    kind: 'failure',
    failure: failure('rate_limited', 'Sample: the daily lookup cap is spent.', {
      code: 'rate_capped',
      retryAfterSeconds: 60,
    }),
  },
  access_pending: {
    kind: 'failure',
    failure: failure('access_pending', 'Sample: SimplyCodes has not approved this developer yet.', {
      code: 'access_pending',
      applyUrl: 'https://example.com/apply',
    }),
  },
  unavailable: {
    kind: 'failure',
    failure: failure('unavailable', 'Sample: SimplyCodes did not answer in time.'),
  },
};

// Which scenario a merchant query replays. Guide merchants replay the happy path so the
// sample guide is demonstrable; *.example names select each failure state explicitly.
const byQuery: Record<string, keyof typeof scenarios> = {
  'offers.example': 'offers',
  'no.example': 'confident_no',
  'untested.example': 'untested',
  'withheld.example': 'withheld',
  'stale.example': 'stale',
  'ratelimited.example': 'rate_limited',
  'pending.example': 'access_pending',
  'down.example': 'unavailable',
};

export const FIXTURE_QUERIES = Object.keys(byQuery);

export function replayMerchantCodes(query: string): { ok: true; structured: Record<string, unknown> } | ProviderFailure {
  const key = byQuery[query.trim().toLowerCase()];
  if (!key) {
    return failure(
      'merchant_not_found',
      `Offline replay only knows the sample stores (${FIXTURE_QUERIES.join(', ')}). Add a SimplyCodes key for live lookups.`,
      { code: 'merchant_not_found' },
    );
  }
  const scenario = scenarios[key];
  if (scenario.kind === 'failure') return scenario.failure;
  return { ok: true, structured: structuredClone(scenario.raw) };
}

export function replayCodeCheck(query: string, code: string): { ok: true; structured: Record<string, unknown> } | ProviderFailure {
  const known = replayMerchantCodes(query);
  if (!known.ok) return known;
  const merchant = known.structured.merchant;
  const isSampleCode = code.trim().toUpperCase() === 'SAMPLE20';
  return {
    ok: true,
    structured: {
      ...base('', ''),
      merchant,
      verdict: isSampleCode ? 'VERIFIED_OK' : 'UNTESTED',
      channels_observed: ['desktop_web'],
      capsule: isSampleCode
        ? 'Sample: this code worked at checkout in the last test.'
        : 'Sample: no checkout test on record for this code, so no claim either way.',
      offers: [],
      caveats: [],
      meta: meta(),
      code_ref: isSampleCode ? 'fx_offer_1' : null,
    },
  };
}
