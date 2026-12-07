import type { Deals } from '../contract.ts';

export const fixtureDeals: Deals = {
  async lookup() {
    const reveal = 'https://example.com/reveal?a=2&a=1&ref=x%2Fy';
    return {
      mode: 'fixture', merchant: 'example.com', state: 'offers',
      capsule: 'Illustrative store-level evidence.', channels: [], caveats: [],
      evidenceAt: '2026-11-30T18:00:00Z', freshness: 'measured', checkoutLink: reveal,
      offers: [
        { title: 'Example offer A', testStatus: 'green', testedAt: '2026-11-29T12:00:00Z', destination: reveal, linkKind: 'reveal_code', codeRef: null, percentOff: 15, minimumSpendCents: 19900, endsOn: null },
        { title: 'Example offer B', testStatus: 'yellow', testedAt: null, destination: 'https://example.com/store', linkKind: 'store_page', codeRef: null, percentOff: null, minimumSpendCents: null, endsOn: '2026-12-31' },
      ],
      // An illustrative store check, labelled as example data wherever it is shown.
      store: { verdict: 'VERIFIED_OK', workingCount: 2, lastTestedAt: '2026-11-29T12:00:00Z', stale: false },
      deals: [
        { title: 'Example clearance page', percentOff: null, amountOffCents: null, minimumSpendCents: null, startsOn: null, endsOn: null, destination: 'https://example.com/clearance' },
      ],
    };
  },
  async report() {
    throw new Error('Fixture feedback is unavailable');
  },
};
