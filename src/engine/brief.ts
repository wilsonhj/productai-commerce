// Facts about a purchase path that more than one surface shows: the checkout brief and the case page.
import type { Path, PurchaseCase } from './case.ts';

export type Source = { id: string; source: string; url: string | null; observedAt: string };
export type PriceMatchFacts = {
  competitor: string; competitorDomain: string; mpn: string | null;
  // The competitor's item price, its recorded discounts and the price to match; null when any amount is unknown.
  itemCents: number | null; discountCents: number | null; netItemCents: number | null;
  // Whether the price to match rests only on confirmed lines, on at least one estimate, or is unknown.
  priceStatus: 'confirmed' | 'estimated' | 'unknown';
  stock: Path['fulfilment']['stock'];
  // Which store or delivery the competitor's stock observation is for.
  method: Path['fulfilment']['method']; place: string | null;
  observedAt: string | null;
  // The competitor's own listing, price and stock sources, to show at the counter.
  sources: Source[];
};

/** The case's evidence entries with these ids, in the case's order. */
export function sourcesFor(c: PurchaseCase, ids: (string | undefined)[]): Source[] {
  return Object.values(c.evidence).filter(e => ids.includes(e.id)).map(e => ({ id: e.id, source: e.source, url: e.url, observedAt: e.observedAt }));
}

function knownSum(lines: Path['lines'], kind: 'item' | 'discount', none: number | null): number | null {
  const found = lines.filter(l => l.kind === kind);
  if (!found.length) return none;
  return found.every(l => l.cents != null) ? found.reduce((sum, l) => sum + (l.cents as number), 0) : null;
}

/** The competitor's side of a price match, or null when the path is not a price match to a recorded path. */
export function priceMatchFacts(c: PurchaseCase, p: Path): PriceMatchFacts | null {
  const matched = p.channel === 'price_match' && p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
  if (!matched) return null;
  // The competitor's price is unknown unless every item line is known and there is at least one.
  const itemCents = knownSum(matched.lines, 'item', null);
  // Discounts on the competitor's offer: zero when there are none, unknown when any amount is.
  const discountCents = knownSum(matched.lines, 'discount', 0);
  const netItemCents = itemCents == null || discountCents == null ? null : itemCents - discountCents;
  const priced = matched.lines.filter(l => l.kind === 'item' || l.kind === 'discount');
  return {
    competitor: matched.seller, competitorDomain: matched.domain, mpn: matched.offered.mpn ?? null,
    itemCents, discountCents, netItemCents,
    priceStatus: netItemCents == null ? 'unknown' : priced.some(l => l.status !== 'confirmed') ? 'estimated' : 'confirmed',
    stock: matched.fulfilment.stock, method: matched.fulfilment.method, place: matched.fulfilment.place ?? null,
    observedAt: matched.fulfilment.evidence ? c.evidence[matched.fulfilment.evidence]?.observedAt ?? null : null,
    sources: sourcesFor(c, [matched.offered.evidence, matched.fulfilment.evidence, ...matched.lines.filter(l => l.kind === 'item' || l.kind === 'discount').map(l => l.evidence)]),
  };
}
