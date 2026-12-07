import type { Lookup, ProviderLookup } from '../../src/contract.ts';

export const revealUrl = 'https://example.com/reveal?a=2&a=1&ref=x%2Fy';
export const storeUrl = 'https://example.com/store';
export const offerRef = 'synthetic-offer-a';

export const checkoutEnvelope = {
  contract: 'axioms/1',
  status: 'ok',
  checkout_link: revealUrl,
  price: null,
  price_status: 'no_live_price_source',
  simplycodes: {
    merchant: { name: 'Example Store', slug: 'example-store', domain: 'example.com', id: null },
    tier: 'explorer',
    keyed: true,
    serving_mode: 'reveal',
    platform_origin: 'https://example.com',
    verdict: 'VERIFIED_OK',
    channels_observed: [],
    capsule: 'Illustrative store-level evidence.',
    offers: [
      {
        code_ref: offerRef,
        title: 'Example offer A',
        status: 'green',
        verified: false,
        last_verified_at: '2026-11-29T12:00:00Z',
        store_url: storeUrl,
        reveal_url: revealUrl,
      },
      {
        code_ref: null,
        title: 'Example offer B',
        status: 'yellow',
        verified: false,
        last_verified_at: '2026-11-28T09:00:00Z',
        store_url: storeUrl,
        reveal_url: 'https://example.com/reveal?offer=b',
      },
    ],
    caveats: [],
    meta: {
      verified_at: '2026-11-30T18:00:00Z',
      ttl_seconds: 86400,
      expected_decay_rate: 0.02,
      freshness: 'measured',
      source: 'simplycodes_scssl',
      methodology_url: 'https://example.com/methodology',
      attribution_guidance: 'Retain the verification date and original link.',
      comparability: 'These observations apply to the store.',
      generated_at: '2026-11-30T18:15:00Z',
    },
  },
};

export const expectedCheckout: ProviderLookup = {
  mode: 'live',
  merchant: 'example.com',
  state: 'offers',
  capsule: 'Illustrative store-level evidence.',
  channels: [],
  caveats: [],
  evidenceAt: '2026-11-30T18:00:00Z',
  freshness: 'measured',
  checkoutLink: revealUrl,
  offers: [
    {
      title: 'Example offer A', testStatus: 'green', testedAt: '2026-11-29T12:00:00Z',
      destination: revealUrl, linkKind: 'reveal_code', codeRef: offerRef, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
    {
      title: 'Example offer B', testStatus: 'yellow', testedAt: '2026-11-28T09:00:00Z',
      destination: 'https://example.com/reveal?offer=b', linkKind: 'reveal_code', codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
  ],
  deals: [],  // The stubbed provider lists no verification tool, so no store check is made.
  store: null,
};

export const exampleLookup: Lookup = {
  mode: 'fixture',
  merchant: 'example.com',
  state: 'offers',
  capsule: 'Illustrative store-level evidence.',
  channels: [],
  caveats: [],
  evidenceAt: '2026-11-30T18:00:00Z',
  freshness: 'measured',
  checkoutLink: revealUrl,
  offers: [
    {
      title: 'Example offer A', testStatus: 'green', testedAt: '2026-11-29T12:00:00Z',
      destination: revealUrl, feedbackToken: null, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
    {
      title: 'Example offer B', testStatus: 'yellow', testedAt: null,
      destination: storeUrl, feedbackToken: null, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
  ],
  deals: [],
  checkedAt: '2026-12-02T18:00:00.000Z',
};

// Modelled on the full answer shape read from the live provider on December 5, 2026.
// Every value is synthetic: reserved example domains, no real codes, references or tokens.
export const liveShapeEnvelope = {
  contract: 'axioms/1',
  status: 'ok',
  checkout_link: 'https://example.com/reveal?offer=live-a',
  checkout_link_kind: 'reveal',
  price: null,
  price_status: 'no_live_price_source',
  simplycodes: {
    merchant: { name: 'Example Store', slug: 'example-store', domain: 'https://www.example.com/', id: 1001 },
    tier: 'explorer',
    keyed: true,
    serving_mode: 'reveal',
    platform_origin: 'https://example.com',
    attribution_mode: 'example',
    holdout: false,
    verdict: 'VERIFIED_OK',
    channels_observed: ['web'],
    capsule: 'Illustrative store-level evidence.',
    store_url: storeUrl,
    offers: [
      {
        code_ref: 'synthetic-live-a',
        title: 'Example 15% off orders over $199',
        offer_type: 'code',
        percent_off: 15,
        minimum_spend_cents: 19900,
        status: 'green',
        verified: true,
        confidence: 0.9,
        success_rate: 0.8,
        attempts: 10,
        checkout_tests: 4,
        success_score: 0.7,
        last_verified_at: '2026-12-04T12:00:00Z',
        success_rate_by_channel: { web: 0.8 },
        store_url: storeUrl,
        reveal_url: 'https://example.com/reveal?offer=live-a',
        action_kind: 'reveal',
      },
      {
        code_ref: 'synthetic-live-b',
        title: 'Example seasonal offer',
        offer_type: 'code',
        percent_off: 10,
        minimum_spend_cents: null,
        status: 'yellow',
        verified: false,
        confidence: 0.5,
        success_rate: 0.4,
        attempts: 5,
        checkout_tests: 0,
        success_score: 0.3,
        last_verified_at: '2026-12-03T09:00:00Z',
        ends_on: '2026-12-31',
        success_rate_by_channel: {},
        store_url: storeUrl,
        reveal_url: 'https://example.com/reveal?offer=live-b',
        action_kind: 'reveal',
      },
      {
        code_ref: null,
        title: 'Example offer without stated terms',
        offer_type: 'code',
        percent_off: null,
        status: 'untested',
        verified: false,
        confidence: 0.1,
        success_rate: null,
        attempts: 0,
        checkout_tests: 0,
        success_score: null,
        last_verified_at: null,
        success_rate_by_channel: {},
        store_url: storeUrl,
        reveal_url: null,
        action_kind: 'visit',
      },
    ],
    deals: [
      {
        action_kind: 'visit', deal_ref: null, title: 'Clearance page', offer_type: 'sale',
        percent_off: null, amount_off_cents: null, storewide: null, minimum_spend_cents: null,
        starts_on: null, ends_on: null, validity: 'unmeasured', verified: false,
        store_url: 'https://example.com/store?ref=example', deal_url: 'https://example.com/clearance?ref=example',
      },
      {
        action_kind: 'visit', deal_ref: null, title: 'Example $20 off orders over $100', offer_type: 'sale',
        percent_off: null, amount_off_cents: 2000, storewide: null, minimum_spend_cents: 10000,
        starts_on: null, ends_on: '2026-12-24', validity: 'unmeasured', verified: false,
        store_url: 'https://example.com/store?ref=example', deal_url: null,
      },
    ],
    caveats: [],
    meta: {
      verified_at: '2026-12-04T18:00:00Z',
      ttl_seconds: 'unmeasured',
      expected_decay_rate: 'unmeasured',
      freshness: 'unmeasured',
      source: 'simplycodes_scssl',
      methodology_url: 'https://example.com/methodology',
      attribution_guidance: 'Retain the verification date and original link.',
      comparability: 'These observations apply to the store.',
      generated_at: '2026-12-05T10:00:00Z',
    },
  },
};

export const expectedLiveShape: ProviderLookup = {
  mode: 'live',
  merchant: 'example.com',
  state: 'offers',
  capsule: 'Illustrative store-level evidence.',
  channels: ['web'],
  caveats: [],
  evidenceAt: '2026-12-04T18:00:00Z',
  freshness: 'unmeasured',
  checkoutLink: 'https://example.com/reveal?offer=live-a',
  offers: [
    {
      title: 'Example 15% off orders over $199', testStatus: 'green', testedAt: '2026-12-04T12:00:00Z',
      destination: 'https://example.com/reveal?offer=live-a', linkKind: 'reveal_code', codeRef: 'synthetic-live-a',
      percentOff: 15, minimumSpendCents: 19900, endsOn: null,
    },
    {
      title: 'Example seasonal offer', testStatus: 'yellow', testedAt: '2026-12-03T09:00:00Z',
      destination: 'https://example.com/reveal?offer=live-b', linkKind: 'reveal_code', codeRef: 'synthetic-live-b',
      percentOff: 10, minimumSpendCents: null, endsOn: '2026-12-31',
    },
    {
      title: 'Example offer without stated terms', testStatus: 'untested', testedAt: null,
      destination: storeUrl, linkKind: 'store_page', codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
  ],
  deals: [
    {
      title: 'Clearance page', percentOff: null, amountOffCents: null, minimumSpendCents: null,
      startsOn: null, endsOn: null, destination: 'https://example.com/clearance?ref=example',
    },
    {
      title: 'Example $20 off orders over $100', percentOff: null, amountOffCents: 2000, minimumSpendCents: 10000,
      startsOn: null, endsOn: '2026-12-24', destination: 'https://example.com/store?ref=example',
    },
  ],  store: null,
};

// Modelled on the get_merchant_verification answer shape read from the live provider on
// December 6, 2026. Every value is synthetic and names a reserved example domain.
export const verificationRecord = {
  merchant: { name: 'Example Store', slug: 'example.com', domain: 'https://www.example.com/', id: 1 },
  tier: 'explorer',
  verdict: 'VERIFIED_OK',
  tested_count: 40,
  working_count: 3,
  working_rate: 0.075,
  last_verified_at: '2026-12-05T15:00:20.790Z',
  sensing_coverage_pct: 0.5,
  freshness: 'unmeasured',
  capsule: 'Illustrative verification sentence.',
  caveats: [] as string[],
  meta: {
    verified_at: '2026-12-05T15:00:20.790Z', ttl_seconds: 'unmeasured', expected_decay_rate: 'unmeasured',
    freshness: 'unmeasured', source: 'simplycodes_scssl', methodology_url: 'https://example.com/methodology',
    attribution_guidance: 'Retain the verification date.', comparability: 'These observations apply to the store.',
    generated_at: '2026-12-06T10:00:00Z',
  },
};
