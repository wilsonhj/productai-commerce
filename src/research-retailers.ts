import type { ComparisonAdapter } from './comparison.ts';
import { preferences } from './comparison.ts';
import { comparisonTargets, markets } from './comparison-search.ts';
import { catalogSearch } from './models.ts';
import type { ReadCatalog } from './retailer-snapshots.ts';
import type { PriceUpdate, ResearchObservation, StockUpdate } from './contract.ts';
export type { PriceUpdate, ResearchObservation, StockUpdate } from './contract.ts';

// Keep seller observations separate from provider results. A search snippet and a seller
// page can disagree about price, stock or condition. Neither is a checkout quote.
export function withRetailerObservations(search: ComparisonAdapter, read: ReadCatalog): ComparisonAdapter {
  return async (card, input) => {
    if (!catalogSearch(card.productName)) return search(card, input);
    const intent = preferences(input);
    const targets = comparisonTargets(card, input.prompt);
    const unique = new Map(targets.map(target => [target.card.id, target.card]));
    const [result, ...pages] = await Promise.allSettled([search(card, input), ...Array.from(unique.values(), async product => {
      const storefronts = targets.filter(target => target.card.id === product.id);
      const countries = storefronts.map(target => target.country);
      const currencies = countries.map(country => markets[country].currency);
      const rows = await read(product.id, { countries, includeExports: storefronts.some(t => t.includeExports) });
      const stockUpdates: StockUpdate[] = [];
      const priceUpdates: PriceUpdate[] = [];
      const offers = rows.flatMap((row): ResearchObservation[] => {
        if (!currencies.includes(row.currency)) return [];
        // A filtered price must not leave an earlier quote eligible after a stock change.
        const { url, checkedAt, stock, currency, priceCents, exportFrom } = row;
        if (!row.reason && (stock === 'in_stock' || stock === 'out_of_stock')) {
          stockUpdates.push({ url, checkedAt, stock });
        }
        const foreignBudget = intent.budgetCents !== null && currency !== 'USD';
        // Keep the requested storefront visible during an outage. An unavailable
        // page is only a link, never evidence of price, stock or condition.
        if (row.reason) {
          if (row.reason === 'manual' || foreignBudget || priceCents !== null || stock !== 'unknown' || row.condition) return [];
          // The page's own data says this unit is not new, so the shopper's condition rules apply to
          // its link. A damaged unit is treated as no better than a used one.
          const declared = row.declaredCondition;
          if (declared && !intent.accepts(null, declared === 'damaged' ? 'used' : declared)) return [];
        } else if (priceCents === null) {
          // A page read without a current price stays as a link. It is never priced or budgeted,
          // and a shopper who requires new items sees it only as unconfirmed.
          const condition = row.condition ?? 'unspecified';
          if (foreignBudget || !(intent.accepts(null, condition) || intent.unconfirmedNew(condition))) return [];
        } else {
          if (!Number.isSafeInteger(priceCents) || priceCents <= 0) return [];
          if (foreignBudget || !intent.accepts(priceCents, row.condition ?? 'unspecified')) {
            // A copied listing still needs a price recheck even when it no longer fits this search.
            priceUpdates.push({ url, checkedAt, currency, priceCents, stock, ...(exportFrom && { exportFrom }) });
            return [];
          }
        }
        return [{ ...row, title: product.productName, relation: product.id === card.id ? 'matching_title' : 'alternative' }];
      });
      return { offers, stockUpdates, priceUpdates };
    })] as const);
    const checked = pages.flatMap(page => page.status === 'fulfilled' ? [page.value] : []);
    const retailerObservations = checked.flatMap(page => page.offers);
    const stockUpdates = checked.flatMap(page => page.stockUpdates);
    const priceUpdates = checked.flatMap(page => page.priceUpdates);
    if (!retailerObservations.length && !stockUpdates.length && !priceUpdates.length) {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    }
    const answer = result.status === 'fulfilled' ? result.value : {
      mode: 'live' as const, options: [], evidence: [], interpretation: intent.interpretation, notice: 'Search unavailable. Verify prices and shipping with each retailer.',
    };
    return { ...answer,
      ...(retailerObservations.length ? { retailerObservations } : {}),
      ...(stockUpdates.length ? { stockUpdates } : {}),
      ...(priceUpdates.length ? { priceUpdates } : {}),
      notice: answer.notice.replace('No usable live listings were found.', 'Search returned no usable listings.') };
  };
}
