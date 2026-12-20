// A request is a single decision snapshot. Only complete, dated written quotes
// become purchase paths. Held rows stay visible without inventing case evidence.
import { randomUUID } from 'node:crypto';
import { sourcesFor } from '../engine/brief.ts';
import { compareCase, relationOf, takenAtCheckout } from '../engine/case.ts';
import type { CostLine, LineKind, Path, PurchaseCase } from '../engine/case.ts';
import { choice, day as calendarDay, list, mismatch, nullable, obj, str } from '../engine/schema.ts';
import { shortlistExamples } from './examples.js';
import type { StockLookup } from './stock.ts';
import type { Candidate, HardwareGroup, Shortlist } from './model.js';

type Catalog = readonly { id: string; label?: string; create(): Shortlist }[];
type Amount = number | null;
type Timing = 'later' | 'same_transaction';
type Quote = {
  id: string; candidateId: string; storeId: string; unitId?: string;
  method: 'pickup' | 'delivery'; promisedBy?: string; partNumber: string; condition: Candidate['condition'];
  currency: string; item: Amount; tax: Amount; shipping: Amount; fee: Amount; duty: Amount;
  accessories: Amount[]; discount: Amount; appraisal: Amount; bonus: Amount;
  redeem: Timing; bonusRedeem?: Timing; stackingConfirmed: boolean;
  observedAt: string | null; expiresAt: string | null; confirmedAt: string | null;
  stock: 'ready' | 'sold_out' | 'online' | 'unknown'; stockAt: string | null;
  fx?: { rate: string; source: 'bank' | 'seller' | 'card'; observedAt: string | null };
};
type Request = { exampleId: string; currency: string; neededBy?: string; quotes: Quote[] };

const currency = choice('USD', 'CAD', 'EUR', 'GBP');
const amount = nullable({ type: 'number' });
const timing = choice('later', 'same_transaction');
const date = nullable({ ...str(), format: 'date-time', pattern: '^(?!.*[.]\\d{4})' });
const id = { ...str(), pattern: '^[a-zA-Z][a-zA-Z0-9-]{0,47}$' };
const schema = obj({
  exampleId: id, currency, 'neededBy?': calendarDay('Last acceptable delivery or pickup date in UTC'),
  quotes: { ...list(obj({
    id, candidateId: id, storeId: id, 'unitId?': id, method: choice('pickup', 'delivery'),
    'promisedBy?': calendarDay('Seller’s promised delivery or pickup date in UTC'),
    partNumber: { ...str(), pattern: '^[a-zA-Z0-9._/-]{1,64}$' }, condition: choice('new', 'open-box'),
    currency, item: amount, tax: amount, shipping: amount, fee: amount, duty: amount,
    accessories: list(amount, 32), discount: amount, appraisal: amount, bonus: amount,
    redeem: timing, 'bonusRedeem?': timing, stackingConfirmed: { type: 'boolean' },
    observedAt: date, expiresAt: date, confirmedAt: date, stockAt: date,
    stock: choice('ready', 'sold_out', 'online', 'unknown'),
    'fx?': obj({
      rate: { ...str(), pattern: '^[0-9]{1,3}(?:[.][0-9]{1,8})?$' },
      source: choice('bank', 'seller', 'card'), observedAt: date,
    }),
  }), 20), minItems: 1 },
});

function invalid(): never { throw new Error('Invalid shortlist quote'); }

function request(value: unknown): Request {
  if (mismatch(value, schema, 'request')) invalid();
  const body = value as Request;
  // The case schema's extra-key check treats the empty string as absent.
  if (Object.hasOwn(body, '') || new Set(body.quotes.map(q => q.id)).size !== body.quotes.length) invalid();
  for (const q of body.quotes) {
    if (Object.hasOwn(q, '') || (q.fx && (Object.hasOwn(q.fx, '') || Number(q.fx.rate) === 0 || q.currency === body.currency))) invalid();
    if (q.item !== null && q.discount !== null && q.discount > q.item) invalid();
  }
  return body;
}

// Convert each visible line once, half up, so the displayed cents add up
// exactly. The case engine receives one currency and keeps its own cash rules.
function convert(cents: Amount, rate: string | undefined): Amount {
  if (cents === null) return null;
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 999_999_999) invalid();
  if (!rate) return null;
  const [whole, fraction = ''] = rate.split('.');
  const scale = 10n ** BigInt(fraction.length);
  return Number((BigInt(cents) * BigInt(whole + fraction) + scale / 2n) / scale);
}

function quoteLines(q: Quote, candidate: Candidate, rate: string | undefined) {
  if (q.accessories.length !== candidate.requiredAccessories.length) invalid();
  function line(kind: LineKind, label: string, originalCents: Amount, redeem?: Timing) {
    return { kind, label, originalCents, cents: convert(originalCents, rate), redeem };
  }
  return [
    line('item', 'Item', q.item), line('tax', 'Tax', q.tax), line('shipping', 'Shipping', q.shipping),
    line('duty', 'Duty', q.duty), line('fee', 'Fees', q.fee),
    ...candidate.requiredAccessories.map((a, i) => line('adaptation', a.name, q.accessories[i])),
    line('discount', 'Discount', q.discount), line('credit', 'Trade-in appraisal', q.appraisal, q.redeem),
    line('credit', 'Promotional bonus', q.bonus, q.bonusRedeem ?? q.redeem),
  ];
}

function matchesUnit(q: Quote, candidate: Candidate) {
  if (candidate.condition === 'open-box' && !candidate.seller?.unitId) return false;
  return q.unitId === candidate.seller?.unitId && (!candidate.seller || q.storeId === candidate.seller.storeId);
}

const day = 24 * 60 * 60 * 1000;

function stockHolds(q: Quote, quotes: Quote[], now: number, holds: string[], lookupStock?: StockLookup) {
  if (q.stock !== 'ready') {
    holds.push(q.stock === 'sold_out' ? 'Sold out.' : q.method === 'pickup'
      ? 'Confirm pickup stock at this store.' : 'Confirm ready stock for delivery.');
  }
  if (!q.stockAt) {
    holds.push('Add the stock observation time.');
    return null;
  }
  const observed = Date.parse(q.stockAt);
  const age = now - observed;
  if (age < 0) holds.push('Correct the future stock observation time.');
  if (age > day) holds.push('Check stock again. This observation is over 24 hours old.');
  if (q.condition === 'new' && q.method === 'delivery' && q.stock === 'ready') {
    const soldAt = lookupStock?.(q.candidateId, q.storeId);
    if (soldAt === 'pending') {
      holds.push('An online stock check is in progress. Compare quotes again when it finishes.');
    } else if (soldAt !== undefined && soldAt >= observed && soldAt <= now && now - soldAt <= day) {
      holds.push('The online check at ' + new Date(soldAt).toISOString() + ' showed sold out. Recheck delivery stock and confirm the terms again.');
    }
  }
  let newerStock = false;
  // Compare only the same seller, unit and fulfilment. An outage is
  // neither a sellout nor a fresh observation. A sellout wins timestamp ties.
  for (const other of quotes) {
    if (other.storeId.toLowerCase() !== q.storeId.toLowerCase() || other.method !== q.method || !other.stockAt) continue;
    const time = Date.parse(other.stockAt);
    if (time > now) continue;
    if (other.stock === 'sold_out' && time >= observed && q.stock === 'ready') {
      holds.push('A sellout supersedes this quote. Recheck stock and confirm the terms again.');
      return age;
    }
    if (other.stock === 'ready' && time > observed && q.confirmedAt && time > Date.parse(q.confirmedAt)) newerStock = true;
  }
  if (newerStock) holds.push('Confirm the quote again after the newer stock report.');
  return age < 0 ? null : age;
}

// The quote, stock and shopper confirmation have independent clocks. New
// stock or a later confirmation alone cannot settle contradictory prices.
function terms(q: Quote) {
  return JSON.stringify([
    q.currency, q.item, q.tax, q.shipping, q.fee, q.duty, q.accessories, q.discount, q.appraisal, q.bonus,
    q.appraisal ? q.redeem : null, q.bonus ? q.bonusRedeem ?? q.redeem : null,
    q.expiresAt && Date.parse(q.expiresAt), q.promisedBy,
    q.fx && Number(q.fx.rate), q.fx?.source, q.fx?.observedAt && Date.parse(q.fx.observedAt),
  ]);
}

function revisionHold(q: Quote, matching: Quote[], now: number, paths: Path[]) {
  if (!q.observedAt || !matching.includes(q)) return;
  const observed = Date.parse(q.observedAt);
  const sameStore = (store: string) => store.toLowerCase() === q.storeId.toLowerCase();
  let conflict = false;
  for (const other of matching) {
    if (other === q || !other.observedAt || !sameStore(other.storeId) || other.method !== q.method) continue;
    const time = Date.parse(other.observedAt);
    if (time > now) continue;
    if (time > observed) return 'A newer written quote replaces these terms.';
    if (time === observed && terms(other) !== terms(q)) conflict = true;
  }
  if (conflict) return 'Conflicting terms for the same store and fulfillment. Confirm one written quote.';
  if (paths.some(p => sameStore(p.seller) && p.fulfilment.method === q.method)) {
    return 'Duplicate of a confirmed quote for this store and fulfillment.';
  }
}

function prepare(c: PurchaseCase, candidate: Candidate, q: Quote, matching: Quote[], now: number, neededBy?: string, lookupStock?: StockLookup) {
  const holds: string[] = [];
  const ids: string[] = [];
  function record(kind: string, observedAt: string | null) {
    const id = randomUUID();
    if (observedAt) {
      c.evidence[id] = { id, source: 'shopper', observedAt, text: kind, url: null };
      ids.push(id);
    }
    return id;
  }
  const evidence = record('quote', q.observedAt);
  const confirmed = record('confirmation', q.confirmedAt);
  const stock = record('stock', q.stockAt);
  const offered = {
    mpn: q.partNumber, evidence,
    variant: { condition: q.condition === 'new' ? 'new' : 'open_box' } as const,
  };
  if (relationOf(c.item, offered) !== 'match') holds.push('Check the exact part number and condition.');
  if (!matchesUnit(q, candidate)) holds.push('Confirm the exact store and unit.');
  if (candidate.observations.find(o => o.requirementId === 'identity')?.status !== 'met') {
    holds.push('Resolve the configuration identity before comparing quotes.');
  }
  if (candidate.condition === 'open-box' && candidate.observations.find(o => o.requirementId === 'condition')?.status !== 'met') {
    holds.push('Verify the unit’s condition and remaining warranty.');
  }
  const stockAgeMs = stockHolds(q, matching, now, holds, lookupStock);
  if (!q.observedAt || Date.parse(q.observedAt) > now) holds.push('Check the written quote date.');
  const revision = revisionHold(q, matching, now, c.paths);
  if (revision) holds.push(revision);
  if (neededBy && neededBy < c.context.purchaseOn) holds.push('The required date has passed.');
  if (neededBy && !q.promisedBy) holds.push('Confirm the promised delivery or pickup date.');
  if (q.promisedBy && q.promisedBy < c.context.purchaseOn) holds.push('The promised date has passed.');
  if (neededBy && q.promisedBy && q.promisedBy > neededBy) holds.push('The promised date is after the required date.');
  if ((q.discount || q.bonus) && !q.expiresAt) holds.push('Confirm the promotion expiry.');
  if (q.expiresAt && Date.parse(q.expiresAt) <= now) holds.push('The quote or promotion has expired.');
  if ((q.bonus || (q.appraisal && q.discount)) && !q.stackingConfirmed) {
    holds.push('Confirm that the seller allows these offers to be combined.');
  }
  if (q.bonus && !q.appraisal) holds.push('Confirm the trade-in appraisal for the bonus.');
  const foreign = q.currency !== c.context.currency;
  if (foreign && (!q.fx?.observedAt || Date.parse(q.fx.observedAt) > now)) holds.push('Supply a dated exchange rate.');
  if (q.fx) record('rate-' + q.fx.source, q.fx.observedAt);
  const confirmation = q.confirmedAt ? Date.parse(q.confirmedAt) : -Infinity;
  const observations = [q.observedAt, q.stockAt, q.fx?.observedAt];
  if (!q.confirmedAt || confirmation > now || observations.some(time => time && Date.parse(time) > confirmation)) {
    holds.push('Confirm all terms after the latest observation.');
  }
  const lines = quoteLines(q, candidate, foreign ? q.fx?.rate : '1');
  for (const line of lines) if (line.originalCents === null) holds.push('Confirm the amount for ' + line.label + '.');
  if (!holds.length) {
    // No retailer URL is inferred from a shopper's local store alias.
    c.paths.push({
      id: q.id, seller: q.storeId, domain: 'manual', channel: 'direct', offered,
      eligibility: { state: 'eligible', evidence: confirmed, effectiveOn: c.context.purchaseOn, rule: 'Shopper confirmed the written terms.' },
      fulfilment: { method: q.method, place: q.storeId, window: q.promisedBy, stock: 'ready', evidence: stock },
      lines: lines.map(({ kind, cents, redeem }): CostLine => ({
        kind, status: 'confirmed', cents: cents!, evidence, ...(redeem && { redeem }),
      })),
    });
  }
  return {
    id: q.id, holds, stockAgeMs, sources: sourcesFor(c, ids),
    validUntil: holds.length ? null : new Date(Math.min(
      Date.parse(q.stockAt!) + day + 1,
      q.expiresAt ? Date.parse(q.expiresAt) : Infinity,
      q.promisedBy ? Date.parse(q.promisedBy) + day : Infinity,
    )).toISOString(),
    lines: lines.map(({ kind, label, cents, originalCents, redeem }) => ({
      kind, label, cents, originalCents, ...(redeem && { redeem }),
    })),
  };
}

function deferred(path: Path) {
  return path.lines.filter(line => line.kind === 'credit' && !takenAtCheckout(line, path))
    .reduce((sum, line) => sum + line.cents!, 0);
}

function compareQuotes(candidate: Candidate, hardware: HardwareGroup, quotes: Quote[], currency: string, now: number, example: boolean, neededBy?: string, lookupStock?: StockLookup) {
  const asOf = new Date(now).toISOString();
  // No destination was requested. ZZ denotes an unknown region, and does
  // not select a seller market or infer anything from the quote currency.
  const context = { asOf, purchaseOn: asOf.slice(0, 10), currency, withProtection: false, destination: { country: 'ZZ' } };
  const c: PurchaseCase = {
    id: candidate.caseId, example, context, paths: [], evidence: {},
    item: {
      name: hardware.name, mpn: hardware.partNumber, shelf: { status: 'unresolved', slug: 'unresolved' },
      variant: { condition: candidate.condition === 'new' ? 'new' : 'open_box' },
    },
  };
  const matching = quotes.filter(q => matchesUnit(q, candidate) && q.condition === candidate.condition &&
    q.partNumber.toLowerCase() === hardware.partNumber.toLowerCase());
  const rows = quotes.map(q => prepare(c, candidate, q, matching, now, neededBy, lookupStock));
  const { ranked, first, fallback, savingCents } = compareCase(c);
  return {
    candidateId: candidate.id, caseId: c.id, first, fallback, savingCents,
    quotes: rows.map(row => {
      const result = ranked.find(a => a.path === row.id);
      if (!result && !row.holds.length) row.holds.push('Recheck the purchase terms with the seller.');
      return {
        ...row, ranked: !!result, totalCents: result?.totalCents ?? null,
        outOfPocketCents: result?.outOfPocketCents ?? null,
        deferredCents: result ? deferred(c.paths.find(p => p.id === row.id)!) : null,
      };
    }),
  };
}

/** A trusted catalog, never the request, defines the item and case for each comparison. */
export function assessQuotes(value: unknown, now: number, catalog: Catalog = shortlistExamples, lookupStock?: StockLookup) {
  const { exampleId, quotes, currency, neededBy } = request(value);
  const entry = catalog.find(e => e.id === exampleId);
  if (!entry) invalid();
  const shortlist = entry.create();
  const cases = [];
  for (const [id, group] of Map.groupBy(quotes, q => q.candidateId)) {
    const candidate = shortlist.candidates.find(c => c.id === id);
    if (!candidate) invalid();
    const hardware = shortlist.hardwareGroups.find(h => h.id === candidate.hardwareGroupId);
    if (!hardware) invalid();
    cases.push(compareQuotes(candidate, hardware, group, currency, now, entry.label === 'Example data', neededBy, lookupStock));
  }
  return { exampleId, currency, ...(neededBy && { neededBy }), asOf: new Date(now).toISOString(), cases };
}
