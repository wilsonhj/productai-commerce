import { germanCondition, negatedNew, priorUse, statedCondition } from './condition-labels.ts';
import { day, mismatch } from './engine/schema.ts';
import { conflictingDetails, saleIssue } from './models.ts';
import { hasQualifiedPurchaseTerms } from './price-context.ts';

type Fields = Record<string, unknown>;
export type ObservationWindow = { observed: number; retrieved: number };

// A page check has no destination, store location, cart or member credentials.
const restrictions = new Set([
  'availableAtOrFrom', 'eligibleRegion', 'ineligibleRegion', 'areaServed', 'eligibleCustomerType',
  'eligibleQuantity', 'eligibleTransactionVolume', 'validForMemberTier',
  'billingDuration', 'billingIncrement', 'billingStart', 'referenceQuantity', 'unitCode', 'unitText',
]);
const starts = ['availabilityStarts', 'validFrom'];
const ends = ['availabilityEnds', 'validThrough'];
const details = ['shippingDetails', 'shippingConditions', 'shippingRate', 'priceSpecification', 'priceComponent'];
export const deliveryKeys = [...restrictions, ...starts, ...ends, ...details,
  'shippingDestination', 'doesNotShip', 'availableDeliveryMethod', 'businessFunction', 'description', 'priceValidUntil'];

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

// Prose describes how a product is used ("commonly used in studios", "the sensor used in the flagship"). Only a
// stated history ("used in 3 weddings", "Used by single owner") or a label ("Condition: Used") describes the unit.
// A stated history is about the unit: a passive or manner word before "used" ("was used", "lightly used"), or a
// duration shortly after it in the same sentence ("used in a studio for two years"). The window is bounded so a
// long description is still read in linear time.
const useHistory = String.raw`(?<!\b(?:was|were|been|lightly|gently|barely|hardly|rarely|heavily|regularly)\s+)`;
const useDuration = String.raw`(?![^.!?]{0,100}?\bfor (?:about |over |nearly |just |only |the (?:past|last) )?(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|a few|a couple of) (?:days?|weeks?|months?|years?|hours?|seasons?|sessions?)\b)`;
const proseUse = new RegExp(String.raw`\b(?:(?:most|widely|commonly|often|frequently|typically|generally|extensively|popularly|universally) )?${useHistory}used(?= (?:in|at|across|among|throughout|inside|within|alongside|together|during|when|where|worldwide|everywhere)\b(?! (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|a couple|several|only|just|a single)\b))${useDuration}`
  + String.raw`|\b(?:most|widely|commonly|often|frequently|typically|generally|extensively|popularly|universally) used\b`, 'gi');
const defect = String.raw`(?:broken|cracked|defective|damaged|faulty|(?:non[ -]?|not[ -])(?:working|functional))`;
// A defect opens a sentence or field, or is said of the unit. "Covers defective units" describes a warranty.
const part = String.raw`(?:units?|items?|camera|body|screen|display|lcd|monitor|viewfinder|shutter|sensor|lens|mount|housing|casing|battery(?: door)?|port|buttons?|dials?|keys?|keyboard|grip)`;
const defectStatement = new RegExp(String.raw`(?:^|[.!?:;|(\[]\s*)(?:\w+ly\s+)?${defect}\b`
  + String.raw`|(?<!\b(?:covers?|covering|replaces?|replacing|repairs?|repairing|against|for|of|exchanges?|returns?)\s+(?:(?:units?|items?|products?)\s+with\s+(?:an?\s+)?|\w+\s+)?)\b${defect}\s+(?:\w+\s+)?${part}\b`
  + String.raw`|\b(?:is|are|was|were|arrives?|arrived|sold|has|have|unit|item|box|body|screen|shutter|sensor|lens)\s+(?:\w+\s+)?${defect}\b`
  + String.raw`|\bsold as[ -]is\b|\bas-is\b|\bas is(?=\s*(?:$|[.,;:!?)\]]|condition\b))`, 'i');
// A bundle is the listing itself ("Bundle includes", "this bundle", "bundled with"), not a mention of a software bundle.
const softwareBundle = /\b(?:software bundles?|bundled with (?:(?!and |or |plus |lens |camera |tripod )[\w-]+ ){0,3}software)\b/gi;
const bundleStatement = /(?:^|[.!?:;|]\s*)bundles?\b|\bbundles?\s*:|\bbundled with\b|\bbundles? (?:includes?|contains?|with|adds?|comes)\b|\b(?:this|our) (?:[\w-]+ ){0,3}bundles?\b|\b(?:lens|camera|body|accessory)[ -](?:kit|bundle)\b|\bkit (?:with|includes?|containing)\b/i;
// "Not new to video?" addresses the reader. A negated grey-market label states that the unit is domestic.
const negatedNewStatement = new RegExp(negatedNew.source + String.raw`(?![ \t]+to\b)`, 'i');
const negatedImport = /\b(?:not|never|no|isn['’]t)\s+(?:an?\s+)?(?:(?:grey|gray)[\s-]+market(?:[\s-]+(?:imports?|units?|items?|products?|models?|versions?))?|(?:parallel[\s-]+)?imports?|imported)\b/gi;

// A description is prose. Unlike a name, it can disqualify a listing only by a clear statement about the unit.
function restrictedDescription(text: string, words: string, country: string, productName: string) {
  // Read explicit history before suppressing generic phrases such as "used in a studio".
  if (priorUse.test(text) || /\b(?:condition\s*[:=-]\s*|(?:months?|years?) old[.,;]\s*)used\b/i.test(text)) return true;
  // Prose can describe compatibility ("can be used with a tripod") without labeling the unit used.
  const condition = statedCondition(text.replace(proseUse, 'employed'), false);
  if ((condition !== 'unspecified' && condition !== 'new') || germanCondition.test(text)
    || negatedNewStatement.test(text) || saleIssue(country, text.replace(negatedImport, ' '))) return true;
  if (bundleStatement.test(text.replace(softwareBundle, 'software')) || defectStatement.test(text)) return true;
  if (/(?<!\bnot )\b(?:includes?|comes with|body with) (?:(?:a|the) )?(?:(?:fe |rf |nikkor z )?(?:\d+ )?\d+ ?mm )?(?:kit )?lens\b(?! (?:cap|adapter|hood|filter)\b)/i.test(words)
    || /(?<!\b(?:used|compatible|works?|tested) )(?:\bwith |\+\s*)(?:a |the )?(?:fe |rf |nikkor z )?\d+(?:\s*[-–—]\s*\d+)?\s*mm (?:kit )?lens\b(?! (?:cap|adapter|hood|filter)\b)/i.test(text)
    || /\bbody\s*\+\s*lens\b/i.test(text) || /(?<!\bused )\bwith lens\s*$/i.test(words)) return true;
  // A body label can contradict the SKU. Compatibility prose need not name the requested model.
  const body = /^([^.!?]{1,80})\bbody(?: only)?(?:[.!?]|$)/i.exec(text);
  return !!body && conflictingDetails(productName, body[1]);
}

function restrictedLabel(text: string, description: boolean, country: string, productName: string) {
  const german = text.normalize('NFKC').replace(/[^\p{L}]+/gu, ' ');
  if (/\b(?:(?:nur|ausschließlich) (?:zur |für |bei )?(?:selbstabholung|abholung|mitglieder)|kein versand|versand (?:ist )?nicht möglich|mitgliederpreis|nur im (?:laden|markt|geschäft))\b/iu.test(german)) return true;
  // Expand refusals before punctuation removal splits "don't" into "don t".
  const expanded = text.replace(/\b(do|does|is)n['’]t\b/gi, '$1 not')
    .replace(/\bcan['’]t\b/gi, 'cannot').replace(/\bwon['’]t\b/gi, 'will not');
  const words = expanded.replace(/[^a-z0-9]+/gi, ' ');
  if (description ? restrictedDescription(text, words, country, productName)
    : /\b(?:parts?|spares?|repairs?|for|vs|reviews?|comparison|packages?|multi ?packs?|combo|pair)\b/i.test(words)
      || /\b(?:broken|defective|damaged|faulty|as is|(?:non ?|not )(?:working|functional))\b/i.test(words)) return true;
  return hasQualifiedPurchaseTerms(text)
    || /\bmembers? (?:pays|(?:get|receive) this (?:offer|deal))\b/i.test(words)
    || restrictedDelivery(words)
    || /\b(?:parts? only|for (?:parts?|spares?|repairs?)|spare parts?|salvage|does not (?:work|turn on))\b/i.test(words);
}

// A subset (state, postal code, exclusions) or a reference needs a destination-specific check.
function wholeMarket(region: unknown) {
  if (region === null || typeof region !== 'object' || Array.isArray(region)) return;
  const { '@type': type, addressCountry, ...rest } = region as Fields;
  let code = addressCountry;
  if (code !== null && typeof code === 'object' && !Array.isArray(code)) {
    const { '@type': kind, name, ...other } = code as Fields;
    code = !Object.keys(other).length && (kind === undefined || kind === 'Country') ? name : undefined;
  }
  if (!Object.keys(rest).length && (type === undefined || type === 'DefinedRegion')
    && typeof code === 'string' && /^[a-z]{2}$/i.test(code)) return code.toUpperCase();
}

function restricted(fields: Fields, { observed, retrieved }: ObservationWindow, country: string, productName: string) {
  if (Object.keys(fields).some(key => restrictions.has(key))) return true;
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
  if ('shippingDestination' in fields) return;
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
      // Sibling shippingDetails are alternative destinations. Still check every node for exclusions.
      const markets = new Set<string>();
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || '@list' in item || '@set' in item) return;
        const detail = '@id' in item ? resolve?.(item['@id']) : item;
        if (!detail) return;
        if (key === 'shippingDetails' && detail['@type'] !== undefined && detail['@type'] !== 'OfferShippingDetails') return;
        const destination = detail.shippingDestination;
        if (destination !== undefined) {
          if (key !== 'shippingDetails') return;
          const regions = Array.isArray(destination) ? destination : [destination];
          if (!regions.length) return;
          for (const region of regions) {
            const market = wholeMarket(region);
            if (!market) return;
            markets.add(market);
          }
        }
        pending.push(detail);
      }
      if (markets.size && !markets.has(country)) return;
    }
  }
  return seen;
}
