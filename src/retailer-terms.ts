import { mismatch } from './engine/schema.ts';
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
  'doesNotShip', 'availableDeliveryMethod', 'description'];

function restrictedLabel(text: string, description: boolean) {
  const words = text.replace(/[^a-z0-9]+/gi, ' ');
  if (!description && /\b(?:parts?|spares?|repairs?|for|vs|reviews?|comparison|packages?|multi ?packs?|combo|pair)\b/i.test(words)) return true;
  return hasQualifiedPurchaseTerms(text)
    || /\b(?:members? (?:pays|(?:get|receive) this (?:offer|deal))|(?:pick ?up|collection|in store) only|no (?:shipping|delivery)(?! (?:costs?|charges?|fees?))|does not ship)\b/i.test(words)
    || /\b(?:parts? only|for (?:parts?|spares?|repairs?)|spare parts?|salvage|broken|defective|damaged|faulty|as is|(?:non ?|not )(?:working|functional)|does not (?:work|turn on))\b/i.test(words);
}

function restricted(fields: Fields, { observed, retrieved }: ObservationWindow) {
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
    if (typeof text === 'string' && restrictedLabel(text, key === 'description')) return true;
  }
  return false;
}

// Check only terms attached to this listing. Follow local references once,
// never request an identity URL, and leave unresolved or cyclic terms manual.
export function coversDelivery(fields: Fields, window: ObservationWindow,
  resolve?: (id: unknown) => Fields | undefined) {
  const pending: Fields[] = [fields];
  const seen = new Set<Fields>();
  while (pending.length) {
    const current = pending.pop()!;
    if (seen.has(current) || restricted(current, window)) return false;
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
