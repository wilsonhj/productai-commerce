// The purchase case: one record that holds a whole buying decision, and the rules that compare
// its paths. See docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md.
import type { Lookup, StoreCheck } from '../contract.ts';
import { mismatch, stockTime } from './schema.ts';
import { belongsToSeller, sellerDomain, sellerHost } from './policy.ts';

export type EvidenceId = string;
export type PathId = string;
export type Condition = 'new' | 'open_box' | 'refurbished' | 'used' | 'unspecified';
export type Variant = { region?: string; voltage?: string; configuration?: string; condition: Condition };
export type Item = {
  name: string; mpn?: string; gtin?: string;
  shelf: { slug: string; status: 'matched' | 'unresolved' };
  variant: Variant;
};
export type LineKind = 'item' | 'discount' | 'shipping' | 'fee' | 'duty' | 'tax' | 'plan' | 'adaptation' | 'credit';
export type CostLine = {
  kind: LineKind;
  observed?: { cents: number; currency: string; rate: number; rateEvidence: EvidenceId };
  evidence: EvidenceId;
  // Credit lines only. A credit reduces what the shopper pays at checkout only when it is redeemed in
  // the same transaction, at this path's seller when `at` names one. Absent means paid later.
  redeem?: 'same_transaction' | 'later';
  at?: string;
} & ({ status: 'unknown'; cents: null } | { status: 'confirmed' | 'estimated'; cents: number });
export type Eligibility =
  | {
      state: 'unknown';
      rule?: string; evidence?: EvidenceId; effectiveOn?: string;
      excludedDates?: { from: string; to: string }[];
    }
  | {
      state: 'eligible' | 'excluded' | 'pending';
      rule: string; evidence: EvidenceId; effectiveOn: string;
      excludedDates?: { from: string; to: string }[];
    };
export type Fulfilment = { method: 'pickup' | 'delivery'; place?: string; window?: string }
  & ({ stock: 'unknown'; evidence?: EvidenceId } | { stock: 'ready' | 'orderable' | 'sold_out'; evidence: EvidenceId });
export type Path = {
  id: PathId; seller: string; domain: string;
  offered: { mpn?: string; gtin?: string; variant: Variant; evidence: EvidenceId };
  channel: 'direct' | 'education' | 'price_match' | 'import';
  matches?: PathId;
  eligibility: Eligibility;
  fulfilment: Fulfilment;
  lines: CostLine[];
};
type StockListing = Pick<Path, 'domain' | 'offered' | 'fulfilment'>;
type PriorStock = StockListing & { fulfilment: NonNullable<Assessment['stockUpdate']> };
export type Evidence = {
  id: EvidenceId; source: 'shopper' | 'page' | 'search' | 'truth_graph' | 'simplycodes' | 'policy';
  url: string | null; observedAt: string; text: string;
};
/** A seller's last successful SimplyCodes store check on this case. */
export type StoreRecord = { check: StoreCheck | null; checkedAt: string };
/** A seller's last code check on this case: a dated summary that cites its evidence entry, never a link or a code reference. */
export type CodeCheckRecord = {
  state: Lookup['state']; offers: number; channels: string[]; checkedAt: string; evidence: EvidenceId;
  // How fresh the provider said its answer was, and the date of its evidence: an out-of-date negative is no claim.
  freshness?: 'measured' | 'stale' | 'unmeasured'; evidenceAt?: string | null;
  /** The provider's record names a regional page of the store, so a code may be for another country. */
  regional?: boolean;
};
export type PurchaseCase = {
  id: string;
  // Illustrative example data, such as a test fixture; pages label it. Never set for a shopper's own case.
  example?: boolean;
  item: Item;
  context: {
    currency: string;
    purchaseOn: string;
    asOf?: string;
    destination: { country: string; region?: string; postalCode?: string };
    withProtection: boolean;
  };
  paths: Path[];
  // Stock restrictions from replaced paths, never additional offers.
  priorStock?: PriorStock[];
  evidence: Record<EvidenceId, Evidence>;
  // What the case keeps from Axioms.ai calls: store checks by path domain, code checks by seller host.
  platform?: { stores?: Record<string, StoreRecord>; lookups?: Record<string, CodeCheckRecord> };
};

export type Relation = 'match' | 'alternative' | 'unresolved';
type StockIssue = 'unknown_stock' | 'stale_stock' | 'future_stock';
export type Reason = StockIssue | 'unconfirmed_amount' | 'unsupported' | 'excluded' | 'sold_out' | 'unresolved' | 'alternative'
  | 'pending' | 'unknown_eligibility' | 'match_unavailable' | 'competitor_price' | 'missing_line' | 'estimated';
export type Assessment = {
  path: PathId;
  relation: Relation;
  totalCents: number | null;
  missing: LineKind[];
  unconfirmed: LineKind[];     // amounts without supporting evidence
  creditCents: number | null;   // null when a credit is unknown or lacks supporting evidence
  // The cash total less confirmed credits redeemed in the same transaction; null when either is not known for sure.
  outOfPocketCents: number | null;
  estimated: LineKind[];        // the counted lines and any credits whose amounts are estimates
  ranked: boolean;
  reason: Reason | null;  // first hold, retained for callers showing a single status
  reasons: Reason[];
  stockObservedAt?: string;
  stockUpdate?: { stock: 'sold_out' | 'orderable'; evidence: EvidenceId };
  stockIssue?: StockIssue;
  nextCheck?: string;
};
export type Comparison = {
  asOf: string;
  ranked: Assessment[];
  unranked: Assessment[];
  // The unranked paths held back only by estimated lines, cheapest first. A view for a pick "until
  // checkout confirms"; first, fallback and savingCents never draw on it.
  provisional: Assessment[];
  first: PathId | null;
  fallback: PathId | null;
  savingCents: number | null;
  // The cheaper offer most likely to change the first choice, with what to check. Null without a first choice
  // or a cheaper total. `confirmed` when every cash amount is, and only stock or a credit's terms are open.
  // It never supports a stated saving.
  couldChange: { path: PathId; totalCents: number; confirmed: boolean; nextCheck: string } | null;
};

const counted: LineKind[] = ['item', 'shipping', 'fee', 'duty', 'tax', 'adaptation', 'plan', 'discount'];
const alwaysRequired: LineKind[] = ['item', 'shipping', 'fee', 'tax'];
const variantFields = ['region', 'voltage', 'configuration'] as const;

function same(a: string | undefined, b: string | undefined): boolean {
  return a != null && b != null && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether a credit line is taken at checkout on this path: redeemed in the same transaction, at this seller when `at` names one. */
export function takenAtCheckout(line: CostLine, p: Path): boolean {
  if (line.redeem !== 'same_transaction') return false;
  if (line.at == null || same(line.at, p.domain)) return true;
  const seller = hostOf(p.domain);
  return seller !== null && seller === hostOf(line.at);
}

// Only standard GTIN widths are interchangeable through zero padding.
// Keep any other identifier literal, including its leading zeros.
function gtinKey(value: string): string {
  return /^(?:\d{8}|\d{12,14})$/.test(value) ? value.padStart(14, '0') : value;
}

/** Whether a seller's listing is the item the shopper wants. */
export function relationOf(item: Item, offered: Path['offered']): Relation {
  if (offered.variant.condition === 'unspecified') return 'unresolved';
  if (!offered.mpn && !offered.gtin) return 'unresolved';
  // An identifier both records state must agree; at least one must be shared.
  const mpn = item.mpn && offered.mpn;
  if (mpn && !same(item.mpn, mpn)) return 'alternative';
  if (item.gtin && offered.gtin && gtinKey(item.gtin) !== gtinKey(offered.gtin)) return 'alternative';
  if (offered.variant.condition !== item.variant.condition) return 'alternative';
  // With no identifier both records state, nothing shows a different item, or the same one.
  if (!mpn && !(item.gtin && offered.gtin)) return 'unresolved';
  for (const field of variantFields) {
    const wanted = item.variant[field];
    if (wanted == null) continue;
    const listed = offered.variant[field];
    if (listed == null) return 'unresolved';
    if (!same(wanted, listed)) return 'alternative';
  }
  return 'match';
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** The path's lines of one kind and their sum: zero when there are none, null when any amount is unknown. */
export function pricedLines(p: Path, kind: LineKind): { lines: CostLine[]; cents: number | null } {
  const lines = p.lines.filter(l => l.kind === kind);
  return { lines, cents: lines.some(l => l.cents == null) ? null : sum(lines.map(l => l.cents as number)) };
}

export function matchPrice(matched: Path) {
  // The competitor's price is unknown unless every item line is known and there is at least one.
  const items = pricedLines(matched, 'item');
  const itemCents = items.lines.length ? items.cents : null;
  // Discounts on the competitor's offer: zero when there are none, unknown when any amount is.
  const discountCents = pricedLines(matched, 'discount').cents;
  const netItemCents = itemCents == null || discountCents == null ? null : itemCents - discountCents;
  const priced = matched.lines.filter(l => l.kind === 'item' || l.kind === 'discount');
  return {
    itemCents, discountCents, netItemCents,
    priceStatus: netItemCents == null ? 'unknown' : priced.some(l => l.status !== 'confirmed') ? 'estimated' : 'confirmed',
  } as const;
}

/** The path's cash total in the case currency, or null with the lines that are unknown. */
function totalOf(c: PurchaseCase, p: Path, unsupportedEstimates: ReadonlySet<CostLine>): { cents: number | null; missing: LineKind[]; estimated: LineKind[] } {
  const required = c.context.withProtection ? [...alwaysRequired, 'plan' as const] : alwaysRequired;
  const kinds = counted.filter(kind => kind !== 'plan' || c.context.withProtection);
  const missing: LineKind[] = [];
  const amounts = new Map<LineKind, number>();
  const estimated: LineKind[] = [];
  for (const kind of kinds) {
    const { lines, cents } = pricedLines(p, kind);
    if (cents == null || (!lines.length && required.includes(kind))) { missing.push(kind); continue; }
    if (lines.some(line => unsupportedEstimates.has(line))) continue;
    if (lines.some(l => l.status === 'estimated')) estimated.push(kind);
    amounts.set(kind, cents);
  }
  if (missing.length || [...unsupportedEstimates].some(line => line.kind !== 'credit')) {
    return { cents: null, missing, estimated };
  }
  const charges = sum(kinds.filter(kind => kind !== 'discount').map(kind => amounts.get(kind) ?? 0));
  return { cents: charges - (amounts.get('discount') ?? 0), missing, estimated };
}

function excludedOn(e: Eligibility, date: string): boolean {
  return e.state === 'excluded' || (e.excludedDates ?? []).some(range => range.from <= date && date <= range.to);
}

const checks: Partial<Record<Reason, string>> = {
  pending: 'Get the seller’s approval before checkout.',
  alternative: 'Check the requested item and condition against this listing.',
  sold_out: 'Check when the seller can supply this item.',
  excluded: 'Check the seller’s exclusions for the purchase date.',
  unsupported: 'Use a domestic offer in the case currency.',
  unknown_eligibility: 'Confirm eligibility against the seller’s policy.',
  unresolved: 'Confirm the exact item and condition with the seller.',
  unknown_stock: 'Confirm stock with the seller.',
  stale_stock: 'Recheck stock with the seller. The observation is over 24 hours old.',
  future_stock: 'This stock check is later than the decision time. Move the decision time to now if it is still the purchase date, or open a new case.',
};

// Use the case clock even on replay. A date-only case is assessed at the end of its UTC day.
function decisionTime(context: PurchaseCase['context']): string {
  return context.asOf ?? context.purchaseOn + 'T23:59:59.999Z';
}

// Evidence links are matched against this host. Case and a leading www do not matter; a scheme,
// path, port, trailing dot or non-ASCII name would make every link miss, so case_record_offer refuses them.
function hostOf(domain: string): string | null {
  const host = sellerHost(domain);
  return host ? sellerHost(host.replace(/^www\./, '')) : null;
}

function listingHost(p: StockListing): string | null {
  return hostOf(p.domain);
}

/** Why a seller domain cannot be matched to its pages, or null when it is a host name such as "bestbuy.com". */
export function domainProblem(domain: string): string | null {
  // The value is not repeated: a domain written as a full address can carry a private query.
  const host = hostOf(domain);
  return host && sellerDomain(host) ? null
    : 'domain must be the seller\'s own host name, such as "bestbuy.com", with no scheme, path, port or trailing dot; write an international name in its xn-- form';
}

// A shopper may record a direct observation without a link. When a page or policy
// has a URL, it needs to belong to this seller, even if another seller has the same item.
function supports(c: PurchaseCase, p: StockListing, id: EvidenceId, fact: 'eligibility' | 'identity' | 'stock' | 'amount' | 'estimate'): boolean {
  const evidence = c.evidence[id];
  // Stock has a distinct future_stock hold so the shopper knows to recheck it.
  if (fact !== 'stock' && compareInstant(evidence.observedAt, decisionTime(c.context)) > 0) return false;
  if (evidence.source === 'shopper') return true;
  if (fact === 'estimate' && evidence.source === 'search') return true;
  if (evidence.source !== 'page' && !(fact === 'eligibility' && evidence.source === 'policy')) return false;
  if (evidence.url === null) return true;
  const host = new URL(evidence.url).hostname;
  const seller = listingHost(p);
  return seller !== null && belongsToSeller(host, seller);
}

// Date.parse handles offsets but truncates fractions to milliseconds. At an
// endpoint compare the remaining decimal digits, treating trailing zeros alike.
function subMillisecond(instant: string): string {
  return instant.match(/\.\d{3}(\d+)/)?.[1].replace(/0+$/, '') ?? '';
}

function compareInstant(a: string, b: string, offsetMs = 0): number {
  const difference = Date.parse(a) - Date.parse(b) - offsetMs;
  if (difference !== 0) return difference;
  const left = subMillisecond(a), right = subMillisecond(b);
  return left === right ? 0 : left < right ? -1 : 1;
}

function stockReason(c: PurchaseCase, p: StockListing, asOf: string): StockIssue | 'sold_out' | null {
  const { stock, evidence } = p.fulfilment;
  if (stock === 'unknown' || !supports(c, p, evidence, 'stock')) return 'unknown_stock';
  const observedAt = c.evidence[evidence].observedAt;
  if (mismatch(observedAt, stockTime, 'observedAt')) return 'unknown_stock';
  if (compareInstant(observedAt, asOf) > 0) return 'future_stock';
  if (compareInstant(asOf, observedAt, 24 * 60 * 60 * 1000) > 0) return 'stale_stock';
  return stock === 'sold_out' ? 'sold_out' : null;
}

export function listingRelation(c: PurchaseCase, p: StockListing): Relation {
  return supports(c, p, p.offered.evidence, 'identity') ? relationOf(c.item, p.offered) : 'unresolved';
}

// A channel, path id or promised window doesn't identify separate stock. A pickup
// store or delivery location does. For individual non-new units the model alone
// isn't enough: require the same listing URL or the same identity observation.
function inventoryKey(c: PurchaseCase, p: StockListing): string | null {
  const seller = sellerDomain(listingHost(p));
  if (!seller || listingRelation(c, p) !== 'match') return null;
  const { variant, evidence } = p.offered;
  const { method, place } = p.fulfilment;
  const listing = c.evidence[evidence].url;
  const unit = variant.condition === 'new' ? null : listing ? { listing: new URL(listing).href } : { evidence };
  return JSON.stringify([seller, unit, method, place?.trim().toLowerCase().replace(/\s+/g, ' ')]);
}

// Which stock an observation is about does not depend on the case clock, only whether it counts yet.
function recordedKey(c: PurchaseCase, p: StockListing): string | null {
  return inventoryKey({ ...c, context: { ...c.context, asOf: '9999-12-31T23:59:59Z' } }, p);
}

// Compare each pair directly. An extra identifier can refine a model, but a
// missing GTIN must never join two conflicting GTINs through a third quote.
function sameItem(c: PurchaseCase, a: StockListing, b: StockListing): boolean {
  return relationOf({ ...c.item, ...a.offered }, b.offered) === 'match'
    && relationOf({ ...c.item, ...b.offered }, a.offered) === 'match';
}

// Use the same time and evidence-id tie break for live and saved observations.
function supersedes(c: PurchaseCase, evidence: EvidenceId, previous: EvidenceId): boolean {
  const difference = compareInstant(c.evidence[evidence].observedAt, c.evidence[previous].observedAt);
  return difference > 0 || (difference === 0 && evidence < previous);
}

/** Replacing an offer retires its price. Its stock check can still restrict other quotes.
 * Keep only the latest check per restriction and exact inventory, with the original
 * identifiers so a quote missing a GTIN cannot pass the restriction to a different unit.
 * A check later than the decision time is kept beside an earlier one: it counts once that time moves. */
export function recordPath(c: PurchaseCase, path: Path): PurchaseCase {
  const old = c.paths.find(p => p.id === path.id);
  const next = { ...c, paths: [...c.paths.filter(p => p !== old), path] };
  if (!old) return next;
  const { method, place, stock, evidence } = old.fulfilment;
  if (stock !== 'sold_out' && stock !== 'orderable') return next;
  const key = recordedKey(c, old);
  const asOf = decisionTime(c.context);
  if (!key || stockReason(c, old, asOf) === 'unknown_stock') return next;
  const later = (id: EvidenceId) => compareInstant(c.evidence[id].observedAt, asOf) > 0;

  const history = c.priorStock ?? [];
  const previous = history.filter(p => p.fulfilment.stock === stock && later(p.fulfilment.evidence) === later(evidence) && recordedKey(c, p) === key
    && !!p.offered.gtin === !!old.offered.gtin && !!p.offered.mpn === !!old.offered.mpn && sameItem(c, p, old));
  if (previous.some(p => !supersedes(c, evidence, p.fulfilment.evidence))) return next;
  const check: PriorStock = { domain: old.domain, offered: old.offered, fulfilment: { method, place, stock, evidence } };
  return { ...next, priorStock: [...history.filter(p => !previous.includes(p)), check] };
}

// Stock can be downgraded by another observation, never upgraded. After a
// sellout the quote itself must be rechecked, even if another path restocks.
function stockUpdates(c: PurchaseCase, asOf: string) {
  const updates = new Map<Path, NonNullable<Assessment['stockUpdate']>>();
  const inspect = <T extends StockListing>(path: T) => ({
    path, key: inventoryKey(c, path), issue: stockReason(c, path, asOf),
  });
  const quotes = c.paths.map(inspect);
  const prior = (c.priorStock ?? []).map(inspect);
  for (const { path, key, issue } of [...quotes, ...prior]) {
    const { stock, evidence } = path.fulfilment;
    if (!key || stock === 'unknown' || stock === 'ready') continue;
    if (issue && issue !== 'sold_out') continue;
    const observedAt = c.evidence[evidence].observedAt;
    for (const quote of quotes) {
      if (quote.key !== key || quote.issue || !sameItem(c, path, quote.path)) continue;
      const original = quote.path.fulfilment;
      if (original.stock === 'unknown' || original.stock === stock) continue;
      if (compareInstant(observedAt, c.evidence[original.evidence].observedAt) < 0) continue;
      const previous = updates.get(quote.path);
      if (previous?.stock === 'sold_out' && stock === 'orderable') continue;
      if (previous?.stock === stock && !supersedes(c, evidence, previous.evidence)) continue;
      updates.set(quote.path, { stock, evidence });
    }
  }
  return updates;
}

/** Whether the same stock was last seen sold out, in this quote's own check or a later one, however old. */
function lastSeenSoldOut(c: PurchaseCase, quote: Path): boolean {
  const { stock, evidence } = quote.fulfilment;
  if (stock === 'sold_out') return true;
  const key = recordedKey(c, quote);
  // A quote with no stock check of its own cannot be newer than a sellout.
  const checked = stock !== 'unknown' && supports(c, quote, evidence, 'stock') ? c.evidence[evidence].observedAt : null;
  return key !== null && [...c.paths, ...(c.priorStock ?? [])].some(other => other.fulfilment.stock === 'sold_out'
    && supports(c, other, other.fulfilment.evidence, 'stock') && recordedKey(c, other) === key && sameItem(c, other, quote)
    && (checked === null || compareInstant(c.evidence[other.fulfilment.evidence].observedAt, checked) >= 0));
}

/** Whether a line's own source can establish its amount. A line with no amount claims nothing. */
export function lineSupported(c: PurchaseCase, p: Path, line: CostLine): boolean {
  return line.status === 'unknown' || supports(c, p, line.evidence, line.status === 'estimated' ? 'estimate' : 'amount');
}

/** The kinds of line a path's checkout total cannot do without. An import also owes duty. */
export function requiredKinds(c: PurchaseCase, p: Path): LineKind[] {
  return [...alwaysRequired, ...(p.channel === 'import' ? ['duty' as const] : []), ...(c.context.withProtection ? ['plan' as const] : [])];
}

/**
 * Whether the purchase date is over. A decision time with an offset other than UTC carries the shopper's
 * zone. UTC, or no decision time, says nothing about where they are, so wait until the date has ended
 * everywhere, at UTC-12: a date is never called past while the shopper may still be on it.
 */
export function purchaseDateOver({ asOf, purchaseOn }: PurchaseCase['context'], now: number): boolean {
  const offset = /[+-](?!00:00)\d\d:\d\d$/.exec(asOf ?? '')?.[0] ?? '-12:00';
  return now > Date.parse(`${purchaseOn}T23:59:59.999${offset}`);
}

function ready(path: Path, assessment: Assessment): boolean {
  return path.fulfilment.stock === 'ready' && !assessment.stockIssue && !assessment.stockUpdate;
}

function assess(c: PurchaseCase, p: Path, asOf: string, stockUpdate?: Assessment['stockUpdate']): Assessment {
  const relation = listingRelation(c, p);
  const credits = p.lines.filter(l => l.kind === 'credit');
  // An estimate needs a shopper observation, page or search lead. Store and category
  // guidance cannot supply a price, even before checkout confirms it.
  const relevantLines = p.lines.filter(line => line.kind !== 'plan' || c.context.withProtection);
  const unsupportedLines = relevantLines.filter(line => !lineSupported(c, p, line));
  const unsupportedEstimates = new Set(unsupportedLines.filter(line => line.status === 'estimated'));
  const unconfirmed = [...new Set(unsupportedLines.map(line => line.kind))];
  // A credit not taken at this checkout never changes the cash total or the amount paid there,
  // so an unsupported one is named for confirmation without holding the path.
  const unsupportedCash = unsupportedLines.filter(line => line.kind !== 'credit' || takenAtCheckout(line, p));
  const creditCents = unconfirmed.includes('credit') || credits.some(l => l.cents == null)
    ? null : sum(credits.map(l => l.cents as number));
  // Imports and foreign-currency lines have no comparable total. The page still displays stock.
  const unsupported = p.channel === 'import' || p.lines.some(l => l.observed);
  const total = unsupported ? { cents: null, missing: [], estimated: [] } : totalOf(c, p, unsupportedEstimates);
  const stock = stockUpdate?.stock === 'sold_out' ? 'sold_out' : stockReason(c, p, asOf);
  const stockEvidence = stockUpdate?.evidence ?? p.fulfilment.evidence;
  const stockObservedAt = stockEvidence && c.evidence[stockEvidence].observedAt;
  const reasons: Reason[] = [];
  if (unsupported) reasons.push('unsupported');
  const excluded = excludedOn(p.eligibility, c.context.purchaseOn);
  if (excluded) reasons.push('excluded');
  if (stock === 'sold_out') reasons.push(stock);
  if (relation !== 'match') reasons.push(relation);
  if (!excluded) {
    if (p.eligibility.state === 'pending') reasons.push('pending');
    else if (p.eligibility.state === 'unknown' || p.eligibility.effectiveOn > c.context.purchaseOn
      || !supports(c, p, p.eligibility.evidence, 'eligibility')) reasons.push('unknown_eligibility');
  }
  if (stock && stock !== 'sold_out') reasons.push(stock);
  if (unsupportedCash.length) reasons.push('unconfirmed_amount');
  if (total.missing.length) reasons.push('missing_line');
  if (total.estimated.length) reasons.push('estimated');
  const nextCheck = [
    ...reasons.map(reason => checks[reason]),
    total.missing.length && 'Get the missing amounts for ' + total.missing.join(', ') + '.',
    total.estimated.length && 'Confirm the estimates for ' + total.estimated.join(', ') + ' at checkout.',
    unconfirmed.some(kind => kind !== 'credit') && 'Verify the quoted amounts and discounts with the seller.',
    unconfirmed.includes('credit') && 'Confirm the credit and redemption terms with the seller.',
  ].filter(Boolean).join(' ');
  const atCheckout = credits.filter(l => takenAtCheckout(l, p));
  // Only a confirmed credit gives an amount left to pay; an estimated one is named instead.
  const outOfPocketCents = unsupportedCash.length || total.cents == null || atCheckout.some(l => l.status !== 'confirmed') ? null
    : Math.max(0, total.cents - sum(atCheckout.map(l => l.cents as number)));
  const estimated = credits.some(l => l.status === 'estimated' && !unsupportedEstimates.has(l)) ? [...total.estimated, 'credit' as const] : total.estimated;
  return {
    path: p.id, relation, totalCents: total.cents, missing: total.missing, unconfirmed, creditCents, outOfPocketCents,
    ...(stock && stock !== 'sold_out' && { stockIssue: stock }),
    ...(stockUpdate && { stockUpdate }),
    ...((stock || stockUpdate) && stockObservedAt && { stockObservedAt }),
    ...(nextCheck && { nextCheck }),
    estimated: estimated.sort(), ranked: !reasons.length, reason: reasons[0] ?? null, reasons,
  };
}

/** Reasons the record cannot be compared; an empty list means it is valid. */
export function checkCase(c: PurchaseCase): string[] {
  const errors: string[] = [];
  const asOf = decisionTime(c.context);
  if (mismatch(asOf, stockTime, 'asOf') || asOf.slice(0, 10) !== c.context.purchaseOn) {
    errors.push('asOf must be an instant on purchaseOn in the supplied time zone');
  }
  // A link is kept only as its origin and path: credentials, a query or a fragment can carry a secret,
  // and a case file must not bring one in that the tools would have dropped.
  for (const [id, e] of Object.entries(c.evidence)) {
    if (e.url == null) continue;
    const url = URL.parse(e.url);
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password
      || url.search || url.hash || /[?#@]/.test(e.url.slice(e.url.indexOf('//') + 2).split('/')[0]) || e.url.includes('?') || e.url.includes('#')) {
      errors.push(`${id}: evidence url must be http or https with no credentials, query or fragment`);
    }
  }
  for (const p of c.priorStock ?? []) {
    for (const id of [p.offered.evidence, p.fulfilment.evidence]) {
      if (!Object.hasOwn(c.evidence, id)) errors.push(`priorStock: unknown evidence "${id}"`);
      else if (!['page', 'shopper'].includes(c.evidence[id].source)) errors.push('priorStock needs direct evidence');
    }
  }
  const ids = new Set<string>();
  for (const p of c.paths) {
    if (ids.has(p.id)) errors.push(`${p.id}: duplicate path id`);
    ids.add(p.id);
  }
  for (const p of c.paths) {
    const refs = [p.offered.evidence, p.eligibility.evidence, p.fulfilment.evidence,
      ...p.lines.flatMap(l => [l.evidence, l.observed?.rateEvidence])];
    // Own entries only: `in` would also find toString, constructor and other built-in property names.
    for (const ref of refs) if (ref != null && !Object.hasOwn(c.evidence, ref)) errors.push(`${p.id}: unknown evidence "${ref}"`);
    // A lead can support an estimate. Neither a lead nor category guidance can confirm a purchase.
    const sourceOf = (id: string) => c.evidence[id]?.source;
    const facts = [
      ...(p.fulfilment.stock === 'unknown' ? [] : [p.fulfilment.evidence]),
      ...p.lines.filter(line => line.status === 'confirmed').map(line => line.evidence),
    ];
    if (facts.some(id => sourceOf(id) === 'truth_graph' || sourceOf(id) === 'search')) {
      errors.push(p.id + ': confirmed amounts and stock need direct evidence');
    }
    const identity = sourceOf(p.offered.evidence);
    if (identity === 'truth_graph' || (identity === 'search' && p.lines.some(line => line.kind === 'item' && line.status === 'confirmed'))) {
      errors.push(p.id + ': a confirmed item needs direct evidence of identity');
    }
    if (p.eligibility.state !== 'unknown' && (!p.eligibility.rule?.trim() || !p.eligibility.evidence || !p.eligibility.effectiveOn)) {
      errors.push(`${p.id}: eligibility "${p.eligibility.state}" needs rule, evidence and effectiveOn`);
    }
    if (p.eligibility.excludedDates?.some(range => range.from > range.to)) {
      errors.push(`${p.id}: excludedDates cannot end before they start`);
    }
    if (p.fulfilment.stock !== 'unknown' && !p.fulfilment.evidence) errors.push(`${p.id}: stock "${p.fulfilment.stock}" needs evidence`);
    if (p.matches != null && !ids.has(p.matches)) errors.push(`${p.id}: matches unknown path "${p.matches}"`);
    for (const l of p.lines) {
      if (l.kind !== 'credit' && (l.redeem != null || l.at != null)) errors.push(`${p.id}: only a credit line can say how it is redeemed`);
      if (l.kind === 'credit' && l.at != null && domainProblem(l.at)) {
        errors.push(`${p.id}: credit redemption needs a valid seller domain`);
      }
      if (l.cents != null && (!Number.isSafeInteger(l.cents) || l.cents < 0)) {
        errors.push(`${p.id}: ${l.kind} amount must be a nonnegative integer number of cents`);
      } else if ((l.cents == null) !== (l.status === 'unknown')) {
        errors.push(`${p.id}: ${l.kind} line is "${l.status}" but its amount is ${l.cents == null ? 'unknown' : 'known'}`);
      }
    }
    const known = (kind: LineKind) => p.lines.filter(l => l.kind === kind && Number.isSafeInteger(l.cents)).map(l => l.cents as number);
    // The bound is checked only once the item price is fully known; until then the path simply has no total.
    const items = p.lines.filter(l => l.kind === 'item');
    if (items.length && items.every(l => Number.isSafeInteger(l.cents)) && sum(known('discount')) > sum(known('item'))) {
      errors.push(`${p.id}: discounts exceed the item price`);
    }
    if (!Number.isSafeInteger(sum(p.lines.map(l => (Number.isSafeInteger(l.cents) ? l.cents as number : 0))))) {
      errors.push(`${p.id}: amounts are too large to total safely`);
    }
  }
  for (const [host, lookup] of Object.entries(c.platform?.lookups ?? {})) {
    if (!Object.hasOwn(c.evidence, lookup.evidence)) errors.push(`platform.lookups.${host}: unknown evidence "${lookup.evidence}"`);
  }
  return errors;
}

/** A match can be discussed with costs still to confirm, but no other obstacle. */
export function canDiscussPriceMatch(a: Assessment): boolean {
  return a.ranked || a.reason === 'competitor_price' || a.reason === 'estimated' || a.reason === 'missing_line';
}

// Shopper notes can document multiple offers. One seller page, even when
// recorded without its URL, cannot serve as both sellers' evidence.
function offerPages(c: PurchaseCase, p: Path): string[] {
  const ids = [p.offered.evidence, p.fulfilment.evidence, p.eligibility.evidence, ...p.lines.map(l => l.evidence)];
  return ids.filter((id): id is string => !!id && ['page', 'policy'].includes(c.evidence[id].source));
}

function independentOffers(c: PurchaseCase, a: Path, b: Path): boolean {
  const left = sellerDomain(listingHost(a)), right = sellerDomain(listingHost(b));
  if (!left || !right || left === right || same(a.seller.replace(/\s+/g, ' '), b.seller.replace(/\s+/g, ' '))) return false;
  const pages = new Set(offerPages(c, a));
  return !offerPages(c, b).some(id => pages.has(id));
}

// Holds a check can clear. An offer that is sold out, excluded, a different item, or an impossible match
// cannot become the first choice as recorded.
const stockOrCredit: Reason[] = ['unknown_stock', 'stale_stock', 'future_stock', 'unconfirmed_amount'];
const clearable: Reason[] = [...stockOrCredit, 'estimated', 'competitor_price', 'pending', 'unknown_eligibility', 'unresolved'];

/** A confirmed total that waits only on stock or a credit comes before any other; then the cheapest. */
function couldChange(first: Assessment | undefined, held: Assessment[]): Comparison['couldChange'] {
  if (!first) return null;
  const isConfirmed = (a: Assessment) => a.reasons.every(reason => stockOrCredit.includes(reason)) && !a.unconfirmed.some(kind => kind !== 'credit');
  const [found] = held.filter(a => a.totalCents != null && a.totalCents < (first.totalCents as number) && a.nextCheck
    && a.reasons.every(reason => clearable.includes(reason)))
    .sort((a, b) => Number(isConfirmed(b)) - Number(isConfirmed(a)) || (a.totalCents as number) - (b.totalCents as number));
  return found ? { path: found.path, totalCents: found.totalCents as number, confirmed: isConfirmed(found), nextCheck: found.nextCheck as string } : null;
}

/** Rank the paths a shopper can act on, and say why each other path is not ranked. */
export function compareCase(c: PurchaseCase): Comparison {
  const errors = checkCase(c);
  if (errors.length) throw new Error(`Invalid purchase case: ${errors.join('; ')}`);
  const asOf = decisionTime(c.context);
  const updates = stockUpdates(c, asOf);
  const byId = new Map(c.paths.map(p => [p.id, { path: p, assessment: assess(c, p, asOf, updates.get(p)) }]));
  // Assess each listing first. A price match needs an independent offer, never another proposed match.
  for (const { path, assessment } of byId.values()) {
    if (path.channel !== 'price_match') continue;
    const other = path.matches && byId.get(path.matches);
    const usableCompetitor = other && other.path.channel !== 'price_match' && independentOffers(c, path, other.path)
      && canDiscussPriceMatch(other.assessment) && ready(other.path, other.assessment) && sameItem(c, path, other.path);
    if (usableCompetitor && matchPrice(other.path).priceStatus !== 'confirmed') {
      // A competitor estimate still needs checking when the requesting seller
      // has another hold. Keep that seller hold first.
      const check = 'Confirm the competitor’s item price and discounts.';
      if (canDiscussPriceMatch(assessment)) {
        assessment.ranked = false;
        assessment.reason = 'competitor_price';
        assessment.reasons.unshift('competitor_price');
        assessment.nextCheck = [check, assessment.nextCheck].filter(Boolean).join(' ');
      } else {
        assessment.reasons.push('competitor_price');
        assessment.nextCheck = [assessment.nextCheck, check].filter(Boolean).join(' ');
      }
    }
    if (usableCompetitor && ready(path, assessment)) continue;
    // Keep an existing seller hold first. A failed match takes priority over
    // cost-only holds so the path cannot appear in the provisional ranking.
    if (canDiscussPriceMatch(assessment)) {
      assessment.ranked = false;
      assessment.reason = 'match_unavailable';
      assessment.reasons.unshift('match_unavailable');
    } else {
      assessment.reasons.push('match_unavailable');
    }
    const matchCheck = other && other.path.channel !== 'price_match' && !canDiscussPriceMatch(other.assessment) && other.assessment.nextCheck
      ? 'Check the competitor offer. ' + other.assessment.nextCheck
      : 'Check both sellers, product details, eligibility and ready stock.';
    assessment.nextCheck = [assessment.nextCheck, matchCheck].filter(Boolean).join(' ');
  }
  const all = Array.from(byId.values(), entry => entry.assessment);
  // Cash decides the order. What is left to pay after same-transaction credits only breaks a tie on cash.
  const byCost = (a: Assessment, b: Assessment) => (a.totalCents as number) - (b.totalCents as number)
    // An unknown amount left to pay is never an advantage: it sorts after any known one.
    || (a.outOfPocketCents ?? Infinity) - (b.outOfPocketCents ?? Infinity)
    || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const ranked = all.filter(a => a.ranked).sort(byCost);
  const [first, fallback] = ranked;
  return {
    asOf, ranked,
    unranked: all.filter(a => !a.ranked),
    provisional: all.filter(a => a.reason === 'estimated').sort(byCost),
    first: first?.path ?? null,
    fallback: fallback?.path ?? null,
    savingCents: first && fallback ? (fallback.totalCents as number) - (first.totalCents as number) : null,
    couldChange: couldChange(first, all.filter(a => !a.ranked && !lastSeenSoldOut(c, byId.get(a.path)!.path))),
  };
}
