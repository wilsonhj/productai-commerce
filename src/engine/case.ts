// The purchase case: one record that holds a whole buying decision, and the rules that compare
// its paths. See docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md.
import type { Lookup, StoreCheck } from '../contract.ts';
import { sellerHost } from './policy.ts';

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
};
export type PurchaseCase = {
  id: string;
  // Illustrative example data, such as a test fixture; pages label it. Never set for a shopper's own case.
  example?: boolean;
  item: Item;
  context: {
    currency: string;
    purchaseOn: string;
    destination: { country: string; region?: string; postalCode?: string };
    withProtection: boolean;
  };
  paths: Path[];
  evidence: Record<EvidenceId, Evidence>;
  // What the case keeps from Axioms.ai calls: store checks by path domain, code checks by seller host.
  platform?: { stores?: Record<string, StoreRecord>; lookups?: Record<string, CodeCheckRecord> };
};

export type Relation = 'match' | 'alternative' | 'unresolved';
export type Reason = 'unsupported' | 'excluded' | 'sold_out' | 'unresolved' | 'alternative'
  | 'pending' | 'unknown_eligibility' | 'match_unavailable' | 'missing_line' | 'estimated';
export type Assessment = {
  path: PathId;
  relation: Relation;
  totalCents: number | null;
  missing: LineKind[];
  creditCents: number | null;   // null when a credit line's amount is unknown
  // The cash total less confirmed credits redeemed in the same transaction; null when either is not known for sure.
  outOfPocketCents: number | null;
  estimated: LineKind[];        // the counted lines, and same-transaction credits, whose amounts are estimates
  ranked: boolean;
  reason: Reason | null;
  stockObservedAt?: string;
};
export type Comparison = {
  ranked: Assessment[];
  unranked: Assessment[];
  // The unranked paths held back only by estimated lines, cheapest first. A view for a pick "until
  // checkout confirms"; first, fallback and savingCents never draw on it.
  provisional: Assessment[];
  first: PathId | null;
  fallback: PathId | null;
  savingCents: number | null;
};

const counted: LineKind[] = ['item', 'shipping', 'fee', 'duty', 'tax', 'adaptation', 'plan', 'discount'];
const alwaysRequired: LineKind[] = ['item', 'shipping', 'fee', 'tax'];
const variantFields = ['region', 'voltage', 'configuration'] as const;

function same(a: string | undefined, b: string | undefined): boolean {
  return a != null && b != null && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether a credit line is taken at checkout on this path: redeemed in the same transaction, at this seller when `at` names one. */
export function takenAtCheckout(line: CostLine, p: Path): boolean {
  return line.redeem === 'same_transaction' && (line.at == null || same(line.at, p.domain));
}

/** Whether a seller's listing is the item the shopper wants. */
export function relationOf(item: Item, offered: Path['offered']): Relation {
  if (offered.variant.condition === 'unspecified') return 'unresolved';
  if (!offered.mpn && !offered.gtin) return 'unresolved';
  // An identifier both records state must agree; at least one must be shared.
  const stated = ([[item.mpn, offered.mpn], [item.gtin, offered.gtin]] as const).filter(([wanted, listed]) => wanted && listed);
  if (!stated.length || stated.some(([wanted, listed]) => !same(wanted, listed))) return 'alternative';
  if (offered.variant.condition !== item.variant.condition) return 'alternative';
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

/** The path's cash total in the case currency, or null with the lines that are unknown. */
function totalOf(c: PurchaseCase, p: Path): { cents: number | null; missing: LineKind[]; estimated: LineKind[] } {
  const required = c.context.withProtection ? [...alwaysRequired, 'plan' as const] : alwaysRequired;
  const kinds = counted.filter(kind => kind !== 'plan' || c.context.withProtection);
  const missing: LineKind[] = [];
  const amounts = new Map<LineKind, number>();
  const estimated: LineKind[] = [];
  for (const kind of kinds) {
    const { lines, cents } = pricedLines(p, kind);
    if (cents == null || (!lines.length && required.includes(kind))) { missing.push(kind); continue; }
    if (lines.some(l => l.status === 'estimated')) estimated.push(kind);
    amounts.set(kind, cents);
  }
  if (missing.length) return { cents: null, missing, estimated };
  const charges = sum(kinds.filter(kind => kind !== 'discount').map(kind => amounts.get(kind) ?? 0));
  return { cents: charges - (amounts.get('discount') ?? 0), missing, estimated };
}

function excludedOn(e: Eligibility, date: string): boolean {
  return e.state === 'excluded' || (e.excludedDates ?? []).some(range => range.from <= date && date <= range.to);
}

function assess(c: PurchaseCase, p: Path): Assessment {
  const relation = relationOf(c.item, p.offered);
  const credits = p.lines.filter(l => l.kind === 'credit');
  const creditCents = credits.some(l => l.cents == null) ? null : sum(credits.map(l => l.cents as number));
  // The first release takes single-currency cases only, and no import paths.
  if (p.channel === 'import' || p.lines.some(l => l.observed)) {
    return { path: p.id, relation, totalCents: null, missing: [], creditCents, outOfPocketCents: null, estimated: [], ranked: false, reason: 'unsupported' };
  }
  const total = totalOf(c, p);
  const reason: Reason | null = excludedOn(p.eligibility, c.context.purchaseOn) ? 'excluded'
    : p.fulfilment.stock === 'sold_out' ? 'sold_out'
    : relation !== 'match' ? relation
    : p.eligibility.state === 'pending' ? 'pending'
    // A rule that takes effect after the purchase date says nothing about that date.
    : p.eligibility.state === 'unknown' || p.eligibility.effectiveOn > c.context.purchaseOn ? 'unknown_eligibility'
    : total.cents == null ? 'missing_line'
    : total.estimated.length ? 'estimated'
    : null;
  const atCheckout = credits.filter(l => takenAtCheckout(l, p));
  // Only a confirmed credit gives an amount left to pay; an estimated one is named instead.
  const outOfPocketCents = total.cents == null || atCheckout.some(l => l.status !== 'confirmed') ? null
    : Math.max(0, total.cents - sum(atCheckout.map(l => l.cents as number)));
  const estimated = atCheckout.some(l => l.status === 'estimated') ? [...total.estimated, 'credit' as const] : total.estimated;
  return {
    path: p.id, relation, totalCents: total.cents, missing: total.missing, creditCents, outOfPocketCents,
    ...(p.fulfilment.stock === 'sold_out' ? { stockObservedAt: c.evidence[p.fulfilment.evidence].observedAt } : {}),
    estimated: estimated.sort(), ranked: reason == null, reason,
  };
}

/** Reasons the record cannot be compared; an empty list means it is valid. */
export function checkCase(c: PurchaseCase): string[] {
  const errors: string[] = [];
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
    if (p.fulfilment.stock !== 'unknown' && !p.fulfilment.evidence) errors.push(`${p.id}: stock "${p.fulfilment.stock}" needs evidence`);
    if (p.matches != null && !ids.has(p.matches)) errors.push(`${p.id}: matches unknown path "${p.matches}"`);
    for (const l of p.lines) {
      if (l.kind !== 'credit' && (l.redeem != null || l.at != null)) errors.push(`${p.id}: only a credit line can say how it is redeemed`);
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
export function eligibleForMatch(a: Assessment): boolean {
  return a.ranked || a.reason === 'estimated' || a.reason === 'missing_line';
}

function readyStock(c: PurchaseCase, p: Path): boolean {
  const { stock, evidence } = p.fulfilment;
  return stock === 'ready' && Number.isFinite(Date.parse(c.evidence[evidence].observedAt));
}

function independentSellers(a: Path, b: Path): boolean {
  const host = (p: Path) => sellerHost(p.domain.trim().replace(/^www\./i, ''));
  const left = host(a), right = host(b);
  if (!left || !right || left === right || same(a.seller, b.seller)) return false;
  return !left.endsWith('.' + right) && !right.endsWith('.' + left);
}

/** Rank the paths a shopper can act on, and say why each other path is not ranked. */
export function compareCase(c: PurchaseCase): Comparison {
  const errors = checkCase(c);
  if (errors.length) throw new Error(`Invalid purchase case: ${errors.join('; ')}`);
  const byId = new Map(c.paths.map(p => [p.id, { path: p, assessment: assess(c, p) }]));
  // Assess each listing first. A price match needs an independent offer, never another proposed match.
  for (const { path, assessment } of byId.values()) {
    if (path.channel !== 'price_match' || !eligibleForMatch(assessment)) continue;
    const other = path.matches && byId.get(path.matches);
    if (other && other.path.channel !== 'price_match' && independentSellers(path, other.path)
      && eligibleForMatch(other.assessment) && readyStock(c, path) && readyStock(c, other.path)
      // The seller may specify a configuration or identifier the shopper left open.
      && relationOf({ ...c.item, ...path.offered }, other.path.offered) === 'match') continue;
    assessment.ranked = false;
    assessment.reason = 'match_unavailable';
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
    ranked,
    unranked: all.filter(a => !a.ranked),
    provisional: all.filter(a => a.reason === 'estimated').sort(byCost),
    first: first?.path ?? null,
    fallback: fallback?.path ?? null,
    savingCents: first && fallback ? (fallback.totalCents as number) - (first.totalCents as number) : null,
  };
}
