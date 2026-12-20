import { germanCondition, negatedNew, statedCondition } from './condition-labels.ts';
import { day, mismatch } from './engine/schema.ts';
import { conflictingDetails, saleIssue } from './models.ts';
import { hasQualifiedPurchaseTerms } from './price-context.ts';

type Fields = Record<string, unknown>;
export type ObservationWindow = { observed: number; retrieved: number };

// A page check has no destination, store location, cart or member credentials.
const restrictions = new Set([
  'availableAtOrFrom', 'eligibleRegion', 'ineligibleRegion', 'areaServed', 'eligibleCustomerType',
  'eligibleQuantity', 'eligibleTransactionVolume', 'validForMemberTier', 'shippingDestination',
  'billingDuration', 'billingIncrement', 'billingStart', 'referenceQuantity', 'unitCode', 'unitText',
]);
const starts = ['availabilityStarts', 'validFrom'];
const ends = ['availabilityEnds', 'validThrough'];
const details = ['shippingDetails', 'shippingConditions', 'shippingRate', 'priceSpecification', 'priceComponent'];
export const deliveryKeys = [...restrictions, ...starts, ...ends, ...details,
  'doesNotShip', 'availableDeliveryMethod', 'businessFunction', 'description', 'priceValidUntil'];

// A price deadline alone says nothing about stock. Treat a bare date as
// inclusive through that UTC day, and an explicit time as an instant.
export function offerExpiry(fields: Iterable<Fields>, { retrieved }: ObservationWindow) {
  let priceCurrent = true;
  let expiry = Infinity;
  for (const row of fields) {
    // deliveryTerms already requires each availability deadline to be a valid future instant.
    for (const key of ends) if (typeof row[key] === 'string') expiry = Math.min(expiry, Date.parse(row[key]));
    const value = row.priceValidUntil;
    if (value === undefined) continue;
    const until = typeof value !== 'string' ? NaN
      : !mismatch(value, day('Price deadline'), 'priceValidUntil') ? Date.parse(value) + 86_400_000
      : !mismatch(value, { type: 'string', format: 'date-time' }, 'priceValidUntil') ? Date.parse(value) : NaN;
    if (until > retrieved) expiry = Math.min(expiry, until);
    else priceCurrent = false;
  }
  return { priceCurrent, expiry };
}

function restrictedDelivery(words: string) {
  return /\b(?:(?:pick ?up|collection|in store(?: purchases?| use)?) only|must (?:pick ?up|collect))\b/i.test(words)
    || /\b(?:only available|available only) (?:in store|for (?:(?:in store|local|store) )?(?:pick ?up|collection))\b/i.test(words)
    || /(?<!\bno (?:in store |local |store )?)\b(?:pick ?up|collection) (?:is )?(?:required|mandatory)\b/i.test(words)
    || /\bno (?:shipping|(?:home )?delivery)\b(?! (?:costs?|charges?|fees?|restrictions?|delays?)\b)/i.test(words)
    || /\b(?:(?:(?:do|does|will) not|can ?not) (?:ship|deliver|be (?:shipped|delivered))|not shippable)\b/i.test(words)
    || /\b(?:shipping|delivery) (?:is )?(?:unavailable|not (?:available|offered|supported))\b/i.test(words)
    || /\b(?:unavailable|not available|not eligible) for (?:shipping|(?:home )?delivery)\b/i.test(words)
    || /(?<!\bnot )\bonly (?:ships?|delivers?) (?:to|within)\b/i.test(words)
    || /\b(?:ships?|delivers?) (?:only (?:to|within)|(?:to|within) (?:[a-z]+ ){0,4}only)\b/i.test(words);
}

function restrictedLabel(text: string, description: boolean, country: string, productName: string) {
  const german = text.normalize('NFKC').replace(/[^\p{L}]+/gu, ' ');
  if (/\b(?:(?:nur|ausschließlich) (?:zur |für |bei )?(?:selbstabholung|abholung|mitglieder)|kein versand|versand (?:ist )?nicht möglich|mitgliederpreis|nur im (?:laden|markt|geschäft))\b/iu.test(german)) return true;
  // Expand refusals before punctuation removal splits "don't" into "don t".
  const words = text.replace(/\b(do|does|is)n['’]t\b/gi, '$1 not')
    .replace(/\bcan['’]t\b/gi, 'cannot').replace(/\bwon['’]t\b/gi, 'will not')
    .replace(/[^a-z0-9]+/gi, ' ');
  if (!description && /\b(?:parts?|spares?|repairs?|for|vs|reviews?|comparison|packages?|multi ?packs?|combo|pair)\b/i.test(words)) return true;
  // Prose can describe compatibility ("can be used with a tripod") without
  // labeling the unit used or including an accessory in the sale.
  if (description) {
    const condition = statedCondition(text.replace(/\bis best used when\b/gi, 'is useful when'), false);
    if ((condition !== 'unspecified' && condition !== 'new') || germanCondition.test(text)
      || negatedNew.test(text) || saleIssue(country, text)) return true;
    if (/\b(?:bundles?|bundled with|lens kit|kit (?:with|includes?|containing))\b/i.test(words)) return true;
    if (/(?<!\bnot )\b(?:includes?|comes with|body with) (?:(?:a|the) )?(?:(?:fe |rf |nikkor z )?(?:\d+ )?\d+ ?mm )?(?:kit )?lens\b(?! (?:cap|adapter|hood|filter)\b)/i.test(words)
      || /\bbody\s*\+\s*lens\b/i.test(text) || /(?<!\bused )\bwith lens\s*$/i.test(words)) return true;
    // A body label can contradict the SKU. Compatibility prose need not name the requested model.
    const body = /^([^.!?]{1,80})\bbody(?: only)?(?:[.!?]|$)/i.exec(text);
    if (body && conflictingDetails(productName, body[1])) return true;
  }
  return hasQualifiedPurchaseTerms(text)
    || /\bmembers? (?:pays|(?:get|receive) this (?:offer|deal))\b/i.test(words)
    || restrictedDelivery(words)
    || /\b(?:parts? only|for (?:parts?|spares?|repairs?)|spare parts?|salvage|broken|defective|damaged|faulty|as is|(?:non ?|not )(?:working|functional)|does not (?:work|turn on))\b/i.test(words);
}

// A policy covering the entire reviewed market corroborates a listing.
// A subset (state, postal code, exclusions) needs a destination-specific check.
function domesticShipping(fields: Fields, country: string) {
  const region = fields.shippingDestination;
  return fields['@type'] === 'OfferShippingDetails' && region !== null && typeof region === 'object'
    && Object.keys(region).length === 2 && '@type' in region && region['@type'] === 'DefinedRegion'
    && 'addressCountry' in region && region.addressCountry === country;
}

function restricted(fields: Fields, { observed, retrieved }: ObservationWindow, country: string, productName: string) {
  if (Object.keys(fields).some(key => restrictions.has(key)
    && !(key === 'shippingDestination' && domesticShipping(fields, country)))) return true;
  if (fields.doesNotShip !== undefined && fields.doesNotShip !== false) return true;
  const action = fields.businessFunction;
  if (action !== undefined) {
    const value = typeof action === 'object' && action !== null && '@id' in action ? action['@id'] : action;
    if (typeof value !== 'string' || !/^(?:https?:\/\/purl\.org\/goodrelations\/v1#)?Sell$/.test(value)) return true;
  }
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
    if (typeof text === 'string' && restrictedLabel(text, key === 'description', country, productName)) return true;
  }
  return false;
}

// Check only terms attached to this listing. Follow local references once,
// never request an identity URL, and leave unresolved or cyclic terms manual.
// Return the checked terms so price deadlines apply to attached specifications too.
export function deliveryTerms(fields: Fields, window: ObservationWindow, productName: string, country = 'US',
  resolve?: (id: unknown) => Fields | undefined) {
  const pending: Fields[] = [fields];
  const seen = new Set<Fields>();
  while (pending.length) {
    const current = pending.pop()!;
    if (seen.has(current) || restricted(current, window, country, productName)) return;
    seen.add(current);
    for (const key of details) {
      const value = current[key];
      if (value === undefined) continue;
      const items = Array.isArray(value) ? value : [value];
      if (!items.length) return;
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || '@list' in item || '@set' in item) return;
        const detail = '@id' in item ? resolve?.(item['@id']) : item;
        if (!detail) return;
        if (key === 'shippingDetails' && detail['@type'] !== undefined && detail['@type'] !== 'OfferShippingDetails') return;
        pending.push(detail);
      }
    }
  }
  return seen;
}
