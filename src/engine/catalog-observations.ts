import { merchantProduct } from '../merchant-feeds.ts';
import type { ReadCatalog } from '../retailer-snapshots.ts';
import type { PurchaseCase } from './case.ts';

export type { ReadCatalog };

export async function catalogObservations(c: PurchaseCase, read?: ReadCatalog) {
  const { currency, destination } = c.context;
  const { variant, name, mpn, gtin } = c.item;
  const product = variant.condition === 'new' && !variant.region && !variant.voltage
    ? merchantProduct({ name, partNumber: mpn, variant: variant.configuration,
      condition: variant.condition, market: destination.country, currency }, gtin)
    : undefined;
  if (!product) return { retailerStatus: 'unsupported', retailerObservations: [] };
  if (!read) return { retailerStatus: 'not_configured', retailerObservations: [] };
  try {
    const rows = await read(product.id, { countries: [destination.country], includeExports: false });
    const retailerObservations = rows.filter(row => row.currency === currency && Number.isSafeInteger(row.priceCents)
      && row.priceCents !== null && row.priceCents > 0);
    const reads = rows.filter(row => row.reason !== 'manual');
    const unavailable = reads.length > 0 && reads.every(row => row.reason === 'unavailable');
    return { retailerStatus: unavailable ? 'unavailable' : 'checked', retailerObservations,
      ...(retailerObservations.length && {
        retailerNote: 'Separate catalog page observations. Verify condition, stock, destination and checkout total with the seller. No purchase path was recorded.',
      }) };
  } catch {
    return { retailerStatus: 'unavailable', retailerObservations: [] };
  }
}
