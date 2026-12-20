import { products } from '../cards.ts';
import type { ReadCatalog } from '../retailer-snapshots.ts';
import type { PurchaseCase } from './case.ts';

export type { ReadCatalog };

const normalize = (name: string) => name.replace(/[^a-z0-9α]+/gi, ' ').trim().toLowerCase();

// Require a complete product name. Never fetch a URL supplied in a case.
function catalogProduct({ item }: PurchaseCase) {
  const { variant, mpn, gtin } = item;
  if (variant.condition !== 'new' || variant.region || variant.configuration || variant.voltage) return;
  const name = normalize(item.name);
  return products.find(product => {
    if (gtin !== undefined && (!product.gtin12 || !/^\d{12,14}$/.test(gtin)
      || gtin.padStart(14, '0') !== product.gtin12.padStart(14, '0'))) return false;
    if (mpn && !product.mpn?.test(mpn.replace(/[-/ ]/g, ''))) return false;
    if (name === normalize(product.productName)) return true;
    const label = product.profile.kind === 'keyboard' ? name.replace(/^clavia /, '') : name;
    const match = product.aliases.exec(label);
    if (!match || match.index) return false;
    const rest = label.slice(match[0].length).trim();
    if (product.profile.kind === 'camera') return /^(?:(?:mirrorless camera )?body(?: only)?|mirrorless camera)?$/.test(rest);
    if (product.profile.kind === 'keyboard') return /^(?:73\b *)?(?:hammer action\b *)?(?:stage piano|keyboard)?$/.test(rest);
    return false;
  });
}

export async function catalogObservations(c: PurchaseCase, read?: ReadCatalog) {
  const product = catalogProduct(c);
  const { currency, destination } = c.context;
  const supported = product?.targets.some(target => !target.exportFrom && target.format !== 'manual'
    && (target.country ?? 'US') === destination.country && target.currency === currency);
  if (!product || !supported) return { retailerStatus: 'unsupported', retailerObservations: [] };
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
