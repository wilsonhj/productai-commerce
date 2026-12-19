import type { ComparisonAdapter, ComparisonOption } from './comparison.ts';
import { preferences } from './comparison.ts';
import { comparisonTargets, markets } from './comparison-search.ts';
import { catalogSearch } from './models.ts';
import type { RetailerSnapshot } from './retailer-snapshots.ts';

type SellerPage = RetailerSnapshot & {
  condition?: 'new';
  reason?: 'unavailable' | 'ambiguous' | 'manual';
};

export type ResearchObservation = SellerPage & {
  title: string;
  relation: ComparisonOption['relation'];
};

// Keep seller observations separate from provider results. A search snippet and a seller
// page can disagree about price, stock or condition. Neither is a checkout quote.
export function withRetailerObservations(search: ComparisonAdapter,
  read: (id: string) => Promise<SellerPage[]>): ComparisonAdapter {
  return async (card, input) => {
    if (!catalogSearch(card.productName)) return search(card, input);
    const intent = preferences(input);
    const targets = comparisonTargets(card, input.prompt);
    const unique = new Map(targets.map(target => [target.card.id, target.card]));
    const [result, ...pages] = await Promise.allSettled([search(card, input), ...Array.from(unique.values(), async product => {
      const currencies = targets.filter(target => target.card.id === product.id).map(target => markets[target.country].currency);
      const rows = await read(product.id);
      return rows.flatMap((row): ResearchObservation[] => {
        if (!currencies.includes(row.currency) || (intent.budgetCents !== null && row.currency !== 'USD')) return [];
        // Keep the requested storefront visible during an outage. An unavailable
        // page is only a link, never evidence of price, stock or condition.
        const unavailable = row.reason === 'unavailable' || row.reason === 'ambiguous';
        if (unavailable) {
          if (row.priceCents !== null || row.stock !== 'unknown' || row.condition) return [];
        } else if (!Number.isSafeInteger(row.priceCents) || !row.priceCents || row.priceCents < 0
          || !intent.accepts(row.priceCents, row.condition ?? 'unspecified')) return [];
        return [{ ...row, title: product.productName, relation: product.id === card.id ? 'matching_title' : 'alternative' }];
      });
    })] as const);
    const retailerObservations = pages.flatMap(page => page.status === 'fulfilled' ? page.value : []);
    if (!retailerObservations.length) {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    }
    const answer = result.status === 'fulfilled' ? result.value : {
      mode: 'live' as const, options: [], evidence: [], notice: 'Search unavailable. Verify prices and shipping with each retailer.',
    };
    return { ...answer, retailerObservations,
      notice: answer.notice.replace('No usable live listings were found.', 'Search returned no usable listings.') };
  };
}
