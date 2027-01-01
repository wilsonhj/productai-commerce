// Facts about a purchase path that more than one surface shows: the checkout brief and the case page.
import { compareCase, canDiscussPriceMatch, lineSupported, matchPrice } from './case.ts';
import { sellerHost } from './policy.ts';
import { sharedCase } from './withhold.ts';
import type { CodeCheckRecord, Path, PurchaseCase } from './case.ts';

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

/** The competitor's side of a price match, or null when the path is not a price match to a recorded path. */
export function priceMatchFacts(c: PurchaseCase, p: Path): PriceMatchFacts | null {
  const matched = p.channel === 'price_match' && p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
  if (!matched) return null;
  return {
    competitor: matched.seller, competitorDomain: matched.domain, mpn: matched.offered.mpn ?? null,
    ...matchPrice(matched),
    stock: matched.fulfilment.stock, method: matched.fulfilment.method, place: matched.fulfilment.place ?? null,
    observedAt: matched.fulfilment.evidence ? c.evidence[matched.fulfilment.evidence]?.observedAt ?? null : null,
    sources: sourcesFor(c, [matched.offered.evidence, matched.fulfilment.evidence, ...matched.lines.filter(l => l.kind === 'item' || l.kind === 'discount').map(l => l.evidence)]),
  };
}

export class BriefError extends Error {
  code: 'not_found' | 'not_available';
  constructor(code: BriefError['code'], message: string) { super(message); this.code = code; }
}

export const storeScope = 'Savings checks cover the store. Confirm whether this product qualifies at checkout.';
// Channel names the provider uses, in words for the shopper. Any other name is shown as given.
const channelNames = new Map([['scssl_catalog', 'the SimplyCodes catalog'], ['shopper_extension', 'its browser extension'], ['expert_verification', 'expert review']]);
export const channelList = (channels: string[]) => channels.map(name => channelNames.get(name) ?? name).join(', ');
const noClaim = 'SimplyCodes has no claim either way for this store.';
export const regionalStoreNote = 'SimplyCodes recorded this store under a regional page, so check that a code applies in the shopper\'s country.';
/** What a code check found, in words that claim no more than SimplyCodes did. */
export function codeSummary(shown: Pick<CodeCheckRecord, 'state' | 'freshness' | 'channels' | 'offers' | 'regional'>): string {
  const found = codeFinding(shown);
  return shown.regional && found !== noClaim ? `${found} ${regionalStoreNote}` : found;
}
function codeFinding(shown: Pick<CodeCheckRecord, 'state' | 'freshness' | 'channels' | 'offers'>): string {
  const stale = shown.freshness === 'stale';
  if (!shown.freshness && (shown.state === 'scoped_negative' || shown.state === 'empty')) return noClaim;
  switch (shown.state) {
    case 'offers': return `SimplyCodes lists ${shown.offers} offer${shown.offers === 1 ? '' : 's'} for this store.${stale ? ' This record may be out of date.' : ''}`;
    case 'unresolved': return 'SimplyCodes does not list this store.';
    case 'untested':
    case 'withheld': return noClaim;
    // An out-of-date negative is no claim at all.
    case 'empty': return stale ? noClaim : 'SimplyCodes lists no code offers for this store right now.';
    case 'scoped_negative': return stale || !shown.channels.length ? noClaim
      : `SimplyCodes found no offers in the channels it checked: ${channelList(shown.channels)}. That does not mean no code exists.`;
    default: { const unhandled: never = shown.state; throw new Error(`no summary for code check state ${String(unhandled)}`); }
  }
}
/** The record kept under a key of a platform map, never one inherited from Object.prototype. */
const own = <T>(records: Record<string, T> | undefined, key: string): T | undefined => (records && Object.hasOwn(records, key) ? records[key] : undefined);

export function pathOf(c: PurchaseCase, id: string): Path {
  const found = c.paths.find(p => p.id === id);
  if (!found) throw new BriefError('not_found', `no path "${id}" in case "${c.id}"`);
  return found;
}

/**
 * Every amount recorded for a path, so the shopper can check the cart line by line. A line whose source
 * cannot establish its amount is "unconfirmed", and such a credit's amount is withheld, as everywhere else.
 */
export function recordedLines(c: PurchaseCase, p: Path) {
  return p.lines.map(({ observed, ...line }) => {
    const backed = lineSupported(c, p, line), shown = backed || line.kind !== 'credit';
    return { ...line, ...(observed && shown && { observed }), status: backed ? line.status : 'unconfirmed' as const, cents: shown ? line.cents : null,
      observedAt: c.evidence[line.evidence].observedAt };
  });
}

/**
 * For the path the shopper chose: the total, the sources behind it, the seller's store and code checks
 * as the case keeps them, and for a price match the facts to show at the counter. It reads the case only,
 * and withholds what repeats the postal code: a case can be reopened by an assistant that was never given it.
 */
export function checkoutBrief(c: PurchaseCase, pathId: string) {
  const caseId = c.id;
  const p = pathOf(c, pathId);
  const result = compareCase(c);
  const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
  if (assessed.reason === 'sold_out' || assessed.reason === 'excluded' || assessed.reason === 'unsupported'
    || (p.channel === 'price_match' && !canDiscussPriceMatch(assessed))) {
    throw new BriefError('not_available', `path "${pathId}" cannot be bought as recorded: ${assessed.reason}${assessed.nextCheck ? '. ' + assessed.nextCheck : ''}`);
  }
  const { path, ...details } = assessed;
  const shown = sharedCase(c), seen = pathOf(shown, pathId);
  const last = own(shown.platform?.lookups, sellerHost(p.domain) ?? '');
  const cited = new Set([p.offered.evidence, p.eligibility.evidence, p.fulfilment.evidence, assessed.stockUpdate?.evidence, ...p.lines.map(l => l.evidence)]);
  return {
    caseId, pathId: path, asOf: result.asOf, seller: seen.seller, domain: seen.domain, ...details, ...(c.example && { example: true }),
    // The seller's last successful store check on this case, or 'not_checked'. A failed check is never a zero.
    storeCheck: own(c.platform?.stores, p.domain)?.check ?? 'not_checked',
    storeCheckedAt: own(c.platform?.stores, p.domain)?.checkedAt ?? null,
    // The seller's last code check on this case, if the shopper asked for one.
    codeCheck: last ? { ...last, source: 'SimplyCodes', scope: storeScope, summary: codeSummary(last) } : 'not_checked',
    lines: recordedLines(c, p).map((line, i) => ({ ...line, ...(line.at !== undefined && { at: seen.lines[i].at }) })),
    sources: sourcesFor(shown, [...cited]),
    priceMatch: priceMatchFacts(shown, seen),
  };
}
