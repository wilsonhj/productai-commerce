import type { PurchaseCase } from './case.ts';
import type { RetailerSnapshot } from '../retailer-snapshots.ts';

export type ReadCatalog = (id: string, currencies: readonly string[]) => Promise<RetailerSnapshot[]>;

// A case can specify any product or configuration. Only inspect our fixed seller
// pages for unambiguous catalog requests, never a URL supplied in a case.
function catalogId({ item }: PurchaseCase) {
  const { variant, mpn, gtin } = item;
  if (gtin || variant.condition !== 'new' || variant.region || variant.configuration || variant.voltage) return;
  const name = item.name.trim().replace(/[\s-]+/g, ' ');
  if (/^(?:sony )?(?:alpha |a ?|α ?)7 ?v(?: mirrorless camera)?(?: body(?: only)?)?$/i.test(name)
    && (!mpn || /^ilce-?7m5(?:\/b)?$/i.test(mpn))) return 'sony-a7-v';
  if (/^(?:clavia )?nord electro 7 (?:73 hp|hp(?: 73)?)(?: hammer action)?(?: stage piano| keyboard)?$/i.test(name)
    && !mpn) return 'nord-electro-7-hp';
}

export async function catalogObservations(c: PurchaseCase, read?: ReadCatalog) {
  const id = catalogId(c);
  const { currency, destination } = c.context;
  const market = { US: 'USD', GB: 'GBP', DE: 'EUR' }[destination.country];
  if (!id || !read || market !== currency || (id === 'sony-a7-v' && market !== 'USD')) return [];
  try {
    const rows = await read(id, [market]);
    return rows.filter(row => row.currency === currency && Number.isSafeInteger(row.priceCents)
      && row.priceCents !== null && row.priceCents > 0);
  } catch {
    // An unavailable seller page does not invalidate the search leads.
    return [];
  }
}
