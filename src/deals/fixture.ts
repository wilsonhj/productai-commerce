import type { Deals } from '../contract.ts';

export const fixtureDeals: Deals = {
  async lookup() {
    const reveal = 'https://example.com/reveal?a=2&a=1&ref=x%2Fy';
    return {
      mode: 'fixture', merchant: 'example.com', state: 'offers',
      capsule: 'Illustrative store-level evidence.', channels: [], caveats: [],
      evidenceAt: '2026-11-30T18:00:00Z', freshness: 'measured', checkoutLink: reveal,
      offers: [
        { title: 'Example offer A', testStatus: 'green', testedAt: '2026-11-29T12:00:00Z', destination: reveal, codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: null },
        { title: 'Example offer B', testStatus: 'yellow', testedAt: null, destination: 'https://example.com/store', codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: null },
      ],
      deals: [],
    };
  },
  async report() {
    throw new Error('Fixture feedback is unavailable');
  },
};
