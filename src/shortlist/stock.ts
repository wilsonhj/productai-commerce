import { createHash } from 'node:crypto';
import type { createShortlistChecks } from './checks.ts';

type Answer = Awaited<ReturnType<ReturnType<typeof createShortlistChecks>['execute']>>;
type Results = Extract<Answer, { results: unknown }>['results'];
export type StockLookup = (cardId: string, storeId: string) => 'pending' | number | undefined;

export function sellerId(url: string) {
  return new URL(url).hostname.replace(/^www\./, '').replaceAll('.', '-');
}

function key(session: string, cardId: string, storeId: string) {
  return createHash('sha256').update(JSON.stringify([session, cardId, storeId.toLowerCase()])).digest('hex');
}

/** Only record server-dispatched checks. The 20-run allowance and fixed
 * targets bound this map. Keep no cookie, URLs, request fields or quotes. */
export function createStockHistory() {
  const sold = new Map<string, number>();
  const pending = new Set<string>();

  // Only one approved run is active, with one target per seller.
  function begin(session: string, cardId: string, url: string) {
    const id = key(session, cardId, sellerId(url));
    pending.add(id);
    return () => pending.delete(id);
  }

  function record(session: string, cardId: string, results: Results) {
    if (!session) return;
    for (const result of results) {
      if (result.provider !== 'retailers' || result.scope !== 'online' || result.status !== 'ok'
        || !('listing' in result) || result.listing?.stock !== 'out_of_stock') continue;
      const { observedAt, url } = result.listing;
      const time = Date.parse(observedAt);
      if (url !== result.url || !(time <= Date.parse(result.retrievedAt))) continue;
      const storeId = sellerId(url);
      const id = key(session, cardId, storeId);
      // A later online listing cannot revoke a sellout. Only the shopper's
      // own newer observation and confirmation can qualify the quote again.
      if (time > (sold.get(id) ?? -Infinity)) sold.set(id, time);
    }
  }

  function forReader(session: string): StockLookup {
    return (cardId, storeId) => {
      const id = key(session, cardId, storeId);
      return pending.has(id) ? 'pending' : sold.get(id);
    };
  }

  return { begin, record, forReader };
}
