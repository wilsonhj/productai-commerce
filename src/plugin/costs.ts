import { relationOf, type Relation } from '../engine/case.ts';
import { mismatch, stockTime } from '../engine/schema.ts';
import { convertPrice, referenceRate } from '../reader/cross-border.js';
import { estimateLandedCosts } from '../reader/landed-costs.js';
import { rateExpiry } from '../reader/rate-window.js';
import { inputSchemas, PluginError, type Estimate, type EstimateInput, type Evidence } from './contract.ts';
import type { SellerPair } from './ports.ts';

export function sellerHolds(e: Evidence, now: number) {
  const holds: string[] = [];
  const checked = Date.parse(e.observedAt);
  if (mismatch(e.observedAt, stockTime, 'observedAt')) holds.push('unknown_stock');
  else if (checked > now) holds.push('future_stock');
  else if (now - checked >= 86_400_000) holds.push('stale_stock');
  if (e.expiresAt && (mismatch(e.expiresAt, stockTime, 'expiresAt') || Date.parse(e.expiresAt) <= now)) {
    holds.push('expired_stock');
  }
  if (e.stock !== 'in_stock') holds.push(e.stock === 'out_of_stock' ? 'sold_out' : 'unknown_stock');
  if (e.basis !== 'listed' || !e.priceCents || !Number.isSafeInteger(e.priceCents) || e.priceCents <= 0
    || e.priceCents >= 1e12 || (e.currency === 'JPY' && e.priceCents % 100)) holds.push('missing_price');
  if (!e.market || !e.currency || !e.destination || !e.merchant || e.condition === 'unspecified'
    || (e.condition === 'open_box' && !e.unitId)) holds.push('unresolved');
  if (e.match !== 'match') holds.push(e.match);
  return holds;
}

// A shared identifier cannot resolve contradictory chip, RAM or SSD labels.
function conflictingSpecs(a: Evidence, b: Evidence) {
  const text = [a.title, a.variant, b.title, b.variant].join(' ').normalize('NFKC').toUpperCase()
    .replace(/[\p{Dash_Punctuation}_]+/gu, ' ');
  if (!/\b(?:MACBOOK|M\d+)\b/.test(text)) return false;
  const chips = new Set<string>(), memory = new Set<string>(), storage = new Set<string>();
  for (const [chip] of text.matchAll(/\bM\d+(?:[ -]?(?:PRO|MAX|ULTRA))?\b/g)) chips.add(chip.replace(/[ -]/g, ''));
  for (const [, size, unit] of text.matchAll(/\b(\d+)\s*(GB|TB)\b/g)) {
    (unit === 'TB' || Number(size) >= 256 ? storage : memory).add(size + unit);
  }
  return chips.size > 1 || memory.size > 1 || storage.size > 1;
}

export function sellerRelation(a: Evidence, b: Evidence): Relation {
  if (a.kind !== 'seller' || b.kind !== 'seller') return 'unresolved';
  if (a.match === 'alternative' || b.match === 'alternative' || conflictingSpecs(a, b)) return 'alternative';
  if (a.condition === 'unspecified' || b.condition === 'unspecified') return 'unresolved';
  if (a.condition !== b.condition) return 'alternative';
  if (a.match !== 'match' || b.match !== 'match' || !(a.mpn && b.mpn || a.gtin && b.gtin)) return 'unresolved';
  const variant = (e: Evidence) => ({ condition: e.condition, configuration: e.variant, region: e.region });
  const relation = relationOf({
    name: a.title ?? a.source, mpn: a.mpn, gtin: a.gtin, variant: variant(a),
    shelf: { slug: 'product', status: 'unresolved' },
  }, { mpn: b.mpn, gtin: b.gtin, variant: variant(b), evidence: b.optionId ?? b.source });
  // A missing description can prevent a match, but cannot erase a conflicting identifier.
  if (relation === 'match' && (!!a.variant !== !!b.variant || !!a.region !== !!b.region)) return 'unresolved';
  return relation;
}

const fields = {
  'local-shipping': 'localShipping', 'local-tax': 'localTax', 'local-other': 'localOther',
  'import-shipping': 'importShipping', 'import-tax': 'importTax', 'import-other': 'importOther',
  'import-duty': 'duty', 'import-fx': 'fxBps', 'import-vat': 'vatBps',
} as const;

// The worksheet takes decimal strings. Each amount here is an integer number
// of hundredths and each percentage an integer number of basis points.
function worksheetValues(charges: EstimateInput, yen: boolean) {
  const values: Record<string, string | boolean> = {};
  for (const [field, key] of Object.entries(fields)) {
    const amount = charges[key];
    if (amount === undefined) continue;
    const whole = yen && key !== 'fxBps' && key !== 'vatBps';
    if (whole && amount % 100) throw new PluginError('invalid_input');
    values[field] = (amount / 100).toFixed(whole ? 0 : 2);
  }
  values['eu-circulation'] = charges.euCirculation === true && !charges.duty;
  return values;
}

function conversion(pair: SellerPair, rate: EstimateInput['rate'], now: number, ecb?: Evidence) {
  const [home, foreign] = pair;
  if (rate?.source === 'manual' && rateExpiry(rate.asOf, now)) {
    return { rate, converted: convertPrice(foreign.priceCents, home.currency, String(rate.value)) };
  }
  if (rate?.source === 'ecb' && ecb?.kind === 'rate' && ecb.optionId === rate.ref.optionId
    && Date.parse(ecb.observedAt) <= now && (!ecb.expiresAt || Date.parse(ecb.expiresAt) > now)) {
    const table = referenceRate(ecb.rateTable, home.currency, foreign.currency, now);
    if (table) {
      const { asOf, foreignRate, homeRate } = table;
      return {
        rate: { source: rate.source, asOf, value: Number(foreignRate) / Number(homeRate) },
        converted: convertPrice(foreign.priceCents, home.currency, foreignRate, homeRate),
      };
    }
  }
}

// Only decide can resolve the ECB reference and exclusions from other runs.
// Without that evidence an ECB reference alone cannot authorize conversion.
export function estimate(pair: SellerPair, charges: EstimateInput, now: number,
  ecb?: Evidence, exclusions: string[] = []): Estimate {
  if (pair.length !== 2 || pair.some(e => e.kind !== 'seller') || !charges
    || !inputSchemas.compare.shape.estimate.safeParse(charges).success) throw new PluginError('invalid_input');
  const [home, foreign] = pair;
  const currency = home.currency;
  if (!currency) throw new PluginError('invalid_input');
  const exchange = currency !== foreign.currency;
  const conversionResult = exchange ? conversion(pair, charges.rate, now, ecb) : undefined;
  const converted = exchange ? conversionResult?.converted : foreign.priceCents;
  // Collect every missing worksheet field even if the rate or a listing is
  // unavailable. Discard all computed amounts unless every check passes.
  const result = estimateLandedCosts({
    homeMarket: home.market, foreignMarket: foreign.market, homeCurrency: currency,
    foreignCurrency: foreign.currency, homeCents: home.priceCents ?? 0, convertedCents: Number.isSafeInteger(converted) ? converted : 0,
  }, worksheetValues(charges, currency === 'JPY'));
  const fieldName = (name: string) => fields[name as keyof typeof fields];
  const missing: string[] = result.missing.map(fieldName);
  const invalid: string[] = result.invalid.map(fieldName);
  // A fee excluded by the worksheet must never silently disappear from a total.
  if (home.market === foreign.market) {
    if (charges.duty) invalid.push('duty');
    if (charges.vatBps) invalid.push('vatBps');
  }
  if (!exchange && charges.fxBps) invalid.push('fxBps');
  if (exchange && !charges.rate) missing.push('rate');
  else if (exchange && (!conversionResult || foreign.priceCents && !converted)) invalid.push('rate');
  const relation = sellerRelation(home, foreign);
  if (relation !== 'match') invalid.push(relation);
  invalid.push(...exclusions, ...pair.flatMap(e => sellerHolds(e, now)));
  if (result.local >= 1e12 || result.imported >= 1e12) invalid.push('total');
  const ready = !missing.length && !invalid.length && result.difference !== null;
  return {
    state: ready ? 'estimated' : 'pending', currency, charges, rate: conversionResult?.rate ?? null,
    local: ready ? result.local : null, imported: ready ? result.imported : null,
    fee: ready ? result.fee : null, difference: ready ? result.difference : null,
    missing, invalid: [...new Set(invalid)],
  };
}
