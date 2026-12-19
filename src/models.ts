import { cameraFamily, otherKeyboard, otherNord } from './model-families.ts';

// A model name is stronger evidence than word overlap for short names such as a7 V.
// Keep incompatible variants out, even if they share the same brand and family.
const cameras = [
  ['sony-a7-v', /\b(?:sony )?(?:(?:alpha |a ?|α ?)7 ?(?:v|5)|ilce ?7m5)\b/i],
  ['canon-r6-iii', /\b(?:canon )?(?:eos )?r6 ?(?:mark |mk ?)?(?:iii|3)\b/i],
  ['nikon-z6-iii', /\b(?:nikon )?z ?6 ?(?:iii|3)\b/i],
] as const;
const hp = /\bnord electro 7 ?(?:73 ?)?hp\b/i;
const cameraSites = '(site:bhphotovideo.com OR site:adorama.com OR site:bestbuy.com)';
const pianoSites = '(site:guitarcenter.com OR site:sweetwater.com OR site:bhphotovideo.com)';
const words = (s: string) => s.replace(/[^a-z0-9α]+/gi, ' ').trim();

function cameraModel(title: string) {
  // The kit SKU identifies the same camera family. Check the lens separately.
  const model = words(title).replace(sonyKit, 'ILCE7M5');
  const matches = cameras.filter(([, pattern]) => pattern.test(model));
  return matches.length === 1 ? matches[0]![0] : undefined;
}

export function catalogSearch(name: string) {
  const body = cameraModel(name);
  if (body) return { kind: 'camera' as const, category: 'full frame mirrorless camera body only', sites: cameraSites, model: body };
  if (hp.test(words(name))) return { kind: 'keyboard' as const, category: 'Nord Electro 7 HP 73 hammer action', sites: pianoSites, model: 'nord-electro-7-hp' };
  return undefined;
}

const accessories = /\b(?:kits?|bundles?|batter(?:y|ies)|charger|accessor(?:y|ies)|lens|grip|cables?|strap|bag|cases?|pedal|stand|covers?|screen|protector|waterfall|semi weighted|cages?|mounts?|adapter|filter|tripod|replacement|remote control|memory cards?|sd(?:xc|hc)? cards?|cfexpress|out of stock|sold out|unavailable|back ?order(?:ed)?|pre ?order(?:ed)?)\b/i;
const variants = /\b(?:(?:alpha |a ?|α ?)7 ?(?:iv|iii|ii|[rsc] ?[iv]+|[1-4])|r6 ?(?:mark |mk ?)?(?:ii|2)|z ?6 ?(?:ii|2)|electro 7 ?(?:61|73)(?! ?hp))\b/i;

// Whatever the card, a title or URL path can show that a listing is not the item a US shopper buys:
// a rental, lease or hire is not a purchase, and a grey-market unit usually lacks the US warranty
// and price-match eligibility. Financing that ends in ownership (hire purchase, lease-to-own,
// rent-to-own) is a way to pay for a sale, and a bare "imports" or "imported" says nothing about the unit.
const rental = /\b(?:rent(?:s|ed|ing|als?)?|leas(?:e|es|ed|ing)|hire[ds]?|hiring)\b(?! (?:to own|purchase)\b)/i;
const region = '(?:australian?|canad(?:a|ian)|korean?|asian?|japan(?:ese)?|eu|europe(?:an)?|uk|hong kong|china|chinese|intl|international)';
const warrantyGap = '(?:(?:no|without) u ?s(?: ?a)? warranty|u ?s(?: ?a)? warranty not included)';
const greyMarket = new RegExp(String.raw`\b(?:(?:${region}|import(?:ed)?|non u ?s) (?:models?|versions?|editions?|units?)`
  + String.raw`|(?:grey|gray) (?:markets?|imports?)|(?:parallel|direct|u ?s(?: ?a)?|${region}) imports?|parallel imported|imported from [a-z]+|${warrantyGap})\b`, 'i');
// A label in brackets names the market the unit was made for: "(Import)", "(Asia)", "[Intl Version]".
const regionLabel = new RegExp(String.raw`[([]\s*(?:${region}|import(?:ed)?)(?:\s+(?:models?|versions?|editions?|imports?))?\s*[)\]]`, 'i');
// An edition sold at the requested destination is local. Explicit import and rental labels still apply.
const domesticRegions = new Map<string, RegExp>([
  ['GB', /\buk\b/gi], ['AU', /\baustralian?\b/gi], ['HK', /\bhong kong\b/gi],
  ['CA', /\bcanad(?:a|ian)\b/gi], ['KR', /\bkorean?\b/gi],
  ['JP', /\bjapan(?:ese)?\b/gi], ['CN', /\b(?:china|chinese)\b/gi],
]);
for (const country of ['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT']) {
  domesticRegions.set(country, /\b(?:eu|europe(?:an)?)\b/gi);
}
const usEdition = /\bu ?s(?: ?a)? (?:models?|versions?|editions?|units?|imports?)\b/i;
const usDisclaimer = new RegExp(String.raw`\b(?:${warrantyGap}|non u ?s)\b`, 'gi');

export function saleIssue(country: string, ...details: string[]) {
  if (details.some(detail => rental.test(words(detail)))) return 'rental';
  const destination = country.toUpperCase();
  const local = domesticRegions.get(destination);
  for (const detail of details) {
    let text = words(detail);
    let label = detail;
    if (destination !== 'US') {
      text = text.replace(usDisclaimer, ' ');
      if (usEdition.test(text) || /[([]\s*usa?\s*[)\]]/i.test(detail)) return 'import';
    }
    if (local) {
      // Never mask the origin of an explicit import.
      if (/\bimports?\b/i.test(text) && greyMarket.test(text)) return 'import';
      text = text.replace(local, 'domestic');
      label = label.replace(local, 'domestic');
    }
    if (greyMarket.test(text) || regionLabel.test(label)) return 'import';
  }
  return null;
}

// These patterns run only for a recognized catalog model. A bare lens mount and
// focal range can identify a kit even when the seller omits "lens", "kit" and "mm".
const lens = /\b(?:\d{1,4} ?mm|(?:fe|rf|nikkor z) ?\d{1,3})\b/i;
const addedLens = /(?:\+|\b(?:with|plus|w\/))[\s-]*\d{1,3}\s*[-–—]\s*\d{1,3}\b/i;
// A bare zoom range can be the only kit label. Frame rates and dates are not lenses.
const zoom = /\b(?:16[-–—]35|24[-–—](?:70|105)|28[-–—]70|70[-–—]200)\b(?![-\s]*fps\b)/i;
// An additional audio interface in a catalog slug contradicts a single-item listing.
const differentProduct = /\bscarlett (?:solo|\d+i\d+)\b/i;

// The catalog requests bodies. A case may instead name a lens kit by
// its focal range or by the kit's part number.
const sonyKit = /\bilce ?7m5k\b/i;
export function requestedKit(product: string, partNumber?: string) {
  const text = words(product);
  if (/\bbody only\b/i.test(text)) return;
  const sony = sonyKit.test(text) || sonyKit.test(words(partNumber ?? ''));
  if (!sony && !/\bkit\b/i.test(text)) return;
  const range = /\b(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*mm\b/i.exec(product);
  if (!range && !sony) return;
  const [, short, long] = range ?? ['', '28', '70'];
  return { sony, lens: new RegExp(String.raw`\b${short}\s*[-–—]\s*${long}[-\s]*mm\b`, 'i') };
}
type Kit = ReturnType<typeof requestedKit>;

// Opaque SKU paths are common. Reject an explicit mismatch even when the title looks right.
export function conflictingDetails(title: string, detail: string, kit?: Kit): boolean {
  if (kit) {
    detail = detail.replace(kit.lens, ' ');
    // Another focal range before a kit or lens label contradicts the request, even without "mm".
    if (/\b\d{1,3}\s*[-–—]\s*\d{1,3}[-\s]+(?:lens|kit)\b/i.test(detail)) return true;
  }
  let text = words(detail);
  const expected = catalogSearch(title)?.model;
  if (!expected) return false;
  if (/\bnot (?:in stock|available)\b/i.test(text)) return true;
  if (kit) {
    if (/\bbody only\b/i.test(text)) return true;
    // Remove only the requested kit details. Extra lenses, accessories and
    // conflicting camera codes still have to pass the usual checks.
    if (kit.sony) {
      if (/\bilce ?7m5\b/i.test(text)) return true;
      text = text.replace(sonyKit, '');
    }
    text = text.replace(/\b(?:lens )?kit\b/i, '');
  }
  if (expected === 'nord-electro-7-hp') {
    if (otherKeyboard.test(text)) return true;
  } else if (lens.test(text) || addedLens.test(detail) || zoom.test(detail)) return true;
  const aliases = cameras.find(([id]) => id === expected)?.[1];
  const remainder = aliases ? text.replace(new RegExp(aliases, 'gi'), ' ') : text;
  if (cameraFamily.test(remainder) || otherNord.test(text)) return true;
  if (differentProduct.test(text)) return true;
  return accessories.test(text) || rental.test(text) || variants.test(text)
    || cameras.some(([id, pattern]) => id !== expected && pattern.test(text))
    || (expected !== 'nord-electro-7-hp' && hp.test(text));
}

export function modelRelation(title: string, model: string, kit?: Kit) {
  const item = words(title);
  if (kit && (kit.sony ? !sonyKit.test(item) : !kit.lens.test(title) || !/\bkit\b/i.test(item))) return null;
  if (/\b(?:for|vs|reviews?|comparison)\b/i.test(item) || conflictingDetails(title, title, kit)) return null;
  if (model === 'nord-electro-7-hp') return hp.test(item) ? 'matching_title' : null;
  const actual = cameraModel(item);
  return actual ? (model === actual ? 'matching_title' : 'alternative') : null;
}

// A comparison can mention several models even though a listing must identify just one.
export function cameraMentions(prompt: string) {
  const text = words(prompt);
  return cameras.flatMap(([id, pattern]) => {
    const match = pattern.exec(text);
    if (!match) return [];
    const prefix = text.slice(0, match.index).trim();
    if (/\b(?:exclude|except|avoid|without|not|no|skip)(?: the)?$/i.test(prefix)) return [];
    return [{ id, newRequired: /(?<!\b(?:like|prefer|not|no) )\bnew(?: body only)?$/i.test(prefix) }];
  });
}
