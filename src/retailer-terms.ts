import { germanCondition, negatedNew, statedCondition } from './condition-labels.ts';
import { day, mismatch } from './engine/schema.ts';
import { saleIssue } from './models.ts';
import { hasQualifiedPurchaseTerms } from './price-context.ts';

type Fields = Record<string, unknown>;
export type ObservationWindow = { observed: number; retrieved: number };

// A page check has no destination, store location, cart or member credentials.
const restrictions = new Set([
  'availableAtOrFrom', 'eligibleRegion', 'ineligibleRegion', 'areaServed', 'eligibleCustomerType',
  'eligibleQuantity', 'eligibleTransactionVolume', 'validForMemberTier', 'shippingDestination',
]);
const starts = ['availabilityStarts', 'validFrom'];
const ends = ['availabilityEnds', 'validThrough'];
const details = ['shippingDetails', 'shippingConditions', 'shippingRate', 'priceSpecification', 'priceComponent'];
export const deliveryKeys = [...restrictions, ...starts, ...ends, ...details,
  'doesNotShip', 'availableDeliveryMethod', 'description', 'priceValidUntil'];

// A price deadline alone says nothing about stock. Treat a bare date as
// inclusive through that UTC day, and an explicit time as an instant.
export function currentPrice(fields: Iterable<Fields>, { retrieved }: ObservationWindow) {
  for (const { priceValidUntil: value } of fields) {
    if (value === undefined) continue;
    if (typeof value !== 'string') return false;
    if (!mismatch(value, day('Price deadline'), 'priceValidUntil')) {
      if (value < new Date(retrieved).toISOString().slice(0, 10)) return false;
    } else if (mismatch(value, { type: 'string', format: 'date-time' }, 'priceValidUntil')
      || Date.parse(value) <= retrieved) return false;
  }
  return true;
}

function restrictedLabel(text: string, description: boolean, country: string) {
  const words = text.replace(/[^a-z0-9]+/gi, ' ');
  if (!description && /\b(?:parts?|spares?|repairs?|for|vs|reviews?|comparison|packages?|multi ?packs?|combo|pair)\b/i.test(words)) return true;
  // Prose can describe compatibility ("can be used with a tripod") without
  // labeling the unit used or including an accessory in the sale.
  if (description) {
    const condition = statedCondition(text, false);
    if ((condition !== 'unspecified' && condition !== 'new') || germanCondition.test(text)
      || negatedNew.test(text) || saleIssue(country, text)) return true;
    if (/\b(?:bundles?|bundled with|lens kit|kit (?:with|includes?|containing)|(?:includes?|comes with) (?:a )?(?:(?:\d+ )?\d+ ?mm )?lens)\b/i.test(words)) return true;
  }
  return hasQualifiedPurchaseTerms(text)
    || /\bmembers? (?:pays|(?:get|receive) this (?:offer|deal))\b/i.test(words)
    || /\b(?:(?:pick ?up|collection|in store(?: purchase)?) only|no (?:shipping|(?:home )?delivery)(?! (?:costs?|charges?|fees?))|does not ship)\b/i.test(words)
    || /\b(?:(?:shipping|delivery) (?:is )?(?:unavailable|not available)|(?:unavailable|not available) for (?:shipping|(?:home )?delivery)|cannot be shipped)\b/i.test(words)
    || /\b(?:parts? only|for (?:parts?|spares?|repairs?)|spare parts?|salvage|broken|defective|damaged|faulty|as is|(?:non ?|not )(?:working|functional)|does not (?:work|turn on))\b/i.test(words);
}

function restricted(fields: Fields, { observed, retrieved }: ObservationWindow, country: string) {
  if (Object.keys(fields).some(key => restrictions.has(key))) return true;
  if (fields.doesNotShip !== undefined && fields.doesNotShip !== false) return true;
  const method = fields.availableDeliveryMethod;
  if (method !== undefined) {
    const value = typeof method === 'object' && method !== null && '@id' in method ? method['@id'] : method;
    if (typeof value !== 'string' || !/^(?:https?:\/\/schema\.org\/)?(?:ParcelService|DeliveryModeMail|DeliveryModeOwnFleet)$/.test(value)) return true;
  }
  // The offer must cover the whole interval, including any time in cache.
  for (const key of [...starts, ...ends]) {
    const value = fields[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || mismatch(value, { type: 'string', format: 'date-time' }, key)) return true;
    if (starts.includes(key) ? Date.parse(value) > observed : Date.parse(value) <= retrieved) return true;
  }
  if (fields.description !== undefined && typeof fields.description !== 'string') return true;
  for (const key of ['name', 'description', 'model']) {
    const label = fields[key];
    const text = label && typeof label === 'object' && 'name' in label ? label.name : label;
    if (typeof text === 'string' && restrictedLabel(text, key === 'description', country)) return true;
  }
  return false;
}

// Check only terms attached to this listing. Follow local references once,
// never request an identity URL, and leave unresolved or cyclic terms manual.
export function coversDelivery(fields: Fields, window: ObservationWindow, country = 'US',
  resolve?: (id: unknown) => Fields | undefined) {
  const pending: Fields[] = [fields];
  const seen = new Set<Fields>();
  while (pending.length) {
    const current = pending.pop()!;
    if (seen.has(current) || restricted(current, window, country)) return false;
    seen.add(current);
    for (const key of details) {
      const value = current[key];
      if (value === undefined) continue;
      const items = Array.isArray(value) ? value : [value];
      if (!items.length) return false;
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || '@list' in item || '@set' in item) return false;
        const detail = '@id' in item ? resolve?.(item['@id']) : item;
        if (!detail) return false;
        if (key === 'shippingDetails' && detail['@type'] !== undefined && detail['@type'] !== 'OfferShippingDetails') return false;
        pending.push(detail);
      }
    }
  }
  return true;
}
