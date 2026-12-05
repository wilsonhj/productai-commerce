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
        percent_off: 5,
        status: 'green',
        verified: false,
        last_verified_at: '2026-11-29T12:00:00Z',
        store_url: storeUrl,
        reveal_url: revealUrl,
      },
      {
        code_ref: null,
        title: 'Example offer B',
        percent_off: 20,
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
      destination: revealUrl, codeRef: offerRef, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
    {
      title: 'Example offer B', testStatus: 'yellow', testedAt: '2026-11-28T09:00:00Z',
      destination: 'https://example.com/reveal?offer=b', codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: null,
    },
  ],
  deals: [],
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
