import { cameraFamily, otherKeyboard, otherNord } from './model-families.ts';
import { germanCondition, negatedNew, statedCondition } from './condition-labels.ts';
import { notTheItem } from './item-labels.ts';
import { products, type Product } from './cards.ts';

// A model name is stronger evidence than word overlap for short names such as a7 V.
// Keep incompatible variants out, even if they share the same brand and family.
const cameras = products.filter(product => product.profile.kind === 'camera').map(({ id, aliases }) => [id, aliases] as const);
const hp = products.find(product => product.id === 'nord-electro-7-hp')!.aliases;
const words = (s: string) => s.replace(/[^a-z0-9α]+/gi, ' ').trim();

function cameraModel(title: string) {
  // The kit SKU identifies the same camera family. Check the lens separately.
  const model = words(title).replace(sonyKit, 'ILCE7M5');
  const matches = cameras.filter(([, pattern]) => pattern.test(model));
  return matches.length === 1 ? matches[0]![0] : undefined;
}

export function catalogSearch(name: string) {
  // Recording interfaces use the existing generation-aware title and category checks.
  const id = cameraModel(name) ?? (hp.test(words(name)) ? 'nord-electro-7-hp' : undefined);
  const product = products.find(entry => entry.id === id);
  if (product) return { ...product.profile, model: product.id };
}

// Compare explicit Scarlett labels only. A seller's opaque code need not
// repeat the title, but a catalog part number identifies a specific model.
const generationNames = new Map([
  ['first', 'one', 'i'], ['second', 'two', 'ii'], ['third', 'three', 'iii'],
  ['fourth', 'four', 'iv'], ['fifth', 'five', 'v'],
].flatMap((names, index) => names.map(name => [name, String(index + 1)] as const)));
const generationNumber = `(\\d(?:st|nd|rd|th)?|${[...generationNames.keys()].join('|')})`;
const generationLabel = new RegExp(String.raw`\b(?:${generationNumber} ?gen(?:eration)?|(?:gen(?:eration)?|mk|mark) ?${generationNumber})\b`, 'g');
export function mixedModels(value: string): boolean {
  const text = words(value.replace(/\bmosc\d+\b/gi, code =>
    products.find(p => p.profile.kind === 'audio' && p.mpn?.test(code))?.productName ?? code)).toLowerCase();
  const models = text.replace(/\bscarlett(?=solo|\d+i\d+)/g, 'scarlett ').match(/\b(?:solo|\d+i\d+)\b/g);
  if (new Set(models).size > 1) return true;
  const generations = new Set<string>();
  for (const match of text.matchAll(generationLabel)) {
    const number = match[1] ?? match[2];
    generations.add(generationNames.get(number) ?? number[0]);
  }
  return generations.size > 1;
}

// A page SKU establishes identity only if its own product and offer names do not contradict it.
export function conflictingVariant(product: Product, name: unknown, stock: 'in_stock' | 'out_of_stock' | 'unknown', country = 'US') {
  if (name === undefined) return false;
  if (typeof name !== 'string') return true;
  // These phrases describe the body or exclude an accessory. Keep the rest of the name
  // for contradiction checks, including a second model or an actual focal length.
  const text = words(name).replace(/α/gi, 'a')
    .replace(/\b(?:no (?:lens|stand)(?: included)?|(?:lens|stand) not included|sony e mount|no import fees?|(?:never|not) used)\b/gi, ' ');
  // Only an absent name lets the seller SKU stand on its own.
  if (!product.aliases.test(text)) {
    return !product.mpn?.test(name.replace(/[-/ ]/g, ''));
  }
  const tokens = text.toLowerCase().split(' ');
  if (products.some(other => other.id !== product.id && (
    (other.brand !== product.brand && tokens.includes(other.brand.toLowerCase()))
    || tokens.some(token => other.mpn?.test(token))))) return true;
  if (product.profile.kind === 'audio') {
    const remainder = text.replace(/\b(?:(?:4(?:th)?|fourth) ?gen(?:eration)?|gen(?:eration)? ?(?:4|iv|four))\b/gi, ' ');
    if (/gen(?:eration)?(?:\d+|[ivx]+)?\b/i.test(remainder) || /\b(?:brackets?|skins?|stickers?)\b/i.test(text)) return true;
  }
  if (germanCondition.test(name) || negatedNew.test(name)) return true;
  // A name is a listing label: the shared reader decides whether it states a condition other than new.
  const condition = statedCondition(name);
  if (condition !== 'unspecified' && condition !== 'new') return true;
  // Condition labels are normalized to words, including hyphens and ampersands.
  if (/\b(?:used|pre ?owned|second ?hand|refurb(?:ished)?|renewed|reconditioned|like new|as new|(?:one|single) owner)\b/i.test(text)
    || /\b(?:open(?:ed)? ?box|demo|display (?:units?|models?)|floor models?|ex ?(?:display|demo)|b ?stock)\b/i.test(text)
    || /\bscratch(?:ed)? ?(?:and|n)? ?dent(?:ed)?\b/i.test(text)
    || /\b(?:grade ?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i.test(text)) return true;
  // A focal range in a camera name can be the only indication of a bundled lens.
  if (product.profile.kind === 'camera' && /\b(?:fe|rf|nikkor z)?\s*\d{1,3}\s*[-–—]\s*\d{1,3}\b(?!\s*fps\b)/i.test(name)) return true;
  if (saleIssue(country, name) || /\bimport\s*$/i.test(text) || notTheItem(name, product.productName, undefined, true)) return true;
  // Stock labels can contradict an offer, but never establish stock on their own.
  const description = text.replace(/\b(?:out of stock|not in stock|sold out|not available|unavailable|back ?order(?:ed)?|pre ?order(?:ed)?)\b/gi, ' ');
  if (stock === 'in_stock' && description !== text) return true;
  if (stock === 'out_of_stock' && /\bin stock\b/i.test(description)) return true;
  // Remove all accepted spellings before looking for another model in the same family.
  const remainder = text.replace(new RegExp(product.aliases, 'gi'), ' ');
  return conflictingDetails(product.productName, description)
    || (product.profile.kind === 'audio' && (accessories.test(description) || rental.test(description)))
    || /\b(?:kits?|bundles?)\b/i.test(text) || product.profile.conflict.test(remainder)
    || products.some(other => other.id !== product.id && other.aliases.test(text));
}

const accessories = /\b(?:kits?|bundles?|batter(?:y|ies)|charger|accessor(?:y|ies)|lens|grip|cables?|strap|bag|cases?|pedal|stand|covers?|screen|protector|waterfall|semi weighted|cages?|mounts?|adapter|filter|tripod|replacement|remote control|memory cards?|sd(?:xc|hc)? cards?|cfexpress|out of stock|sold out|unavailable|back ?order(?:ed)?|pre ?order(?:ed)?)\b/i;
const variants = /\b(?:(?:alpha |a ?|α ?)7 ?(?:iv|iii|ii|[rsc] ?[iv]+|[1-4])|r6 ?(?:mark |mk ?)?(?:ii|2)|z ?6 ?(?:ii|2)|electro 7 ?(?:61|73)(?! ?hp))\b/i;

// Whatever the card, a title or URL path can show that a listing is not the item a US shopper buys:
// a rental, lease or hire is not a purchase, and a grey-market unit usually lacks the US warranty
// and price-match eligibility. Financing that ends in ownership (hire purchase, lease-to-own,
// rent-to-own) is a way to pay for a sale, and a bare "imports" or "imported" says nothing about the unit.
const rental = /\b(?:rent(?:s|ed|ing|als?)?|leas(?:e|es|ed|ing)|hire[ds]?|hiring)\b(?! (?:to own|purchase)\b)/i;
const region = '(?:australian?|canad(?:a|ian)|korean?|asian?|japan(?:ese)?|eu|europe(?:an)?|u ?k|british|(?:great )?britain|united kingdom|german(?:y)?|hong kong|china|chinese|intl|international)';
const usWarranty = 'u ?s(?: ?a)? (?:(?:manufacturer|factory)(?: s)? )?warranty';
const warrantyGap = `(?:(?:no|without) ${usWarranty}|${usWarranty} not included)`;
const greyMarket = new RegExp(String.raw`\b(?:(?:${region}|import(?:ed)?|non u ?s) (?:models?|versions?|editions?|units?)`
  + String.raw`|(?:grey|gray) (?:markets?|imports?)|(?:parallel|direct|u ?s(?: ?a)?|${region}) imports?|parallel imported|imported from [a-z]+|${warrantyGap})\b`, 'i');
const explicitImport = new RegExp(String.raw`\b${region} imports?\b`, 'i');
// A label in brackets names the market the unit was made for: "(Import)", "(Asia)", "[Intl Version]".
const regionLabel = new RegExp(String.raw`[([]\s*(?:${region}|import(?:ed)?)(?:\s+(?:models?|versions?|editions?|imports?))?\s*[)\]]`, 'i');
// An edition sold at the requested destination is local. Explicit import and rental labels still apply.
const domesticRegions = new Map<string, RegExp>([
  ['GB', /\b(?:u ?k|british|(?:great )?britain|united kingdom)\b/gi], ['AU', /\baustralian?\b/gi], ['HK', /\bhong kong\b/gi],
  ['CA', /\bcanad(?:a|ian)\b/gi], ['KR', /\bkorean?\b/gi],
  ['JP', /\bjapan(?:ese)?\b/gi], ['CN', /\b(?:china|chinese)\b/gi],
]);
domesticRegions.set('DE', /\b(?:eu|europe(?:an)?|german(?:y)?)\b/gi);
for (const country of ['AT', 'BE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT']) {
  domesticRegions.set(country, /\b(?:eu|europe(?:an)?)\b/gi);
}
const usEdition = /\bu ?s(?: ?a)? (?:models?|versions?|editions?|units?|imports?)\b/i;
const usDisclaimer = new RegExp(String.raw`\b(?:${warrantyGap}|non u ?s)\b`, 'gi');

export function saleIssue(country: string, ...details: string[]) {
  if (details.some(detail => /レンタル|リース/.test(detail))) return 'rental';
  if (details.some(detail => /並行輸入|海外版|海外モデル|輸入品/.test(detail))) return 'import';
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
      if (explicitImport.test(text)) return 'import';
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

// Specifications in prose describe the product. Keep accessory titles, URL
// labels and explicit add-ons subject to the stricter standalone checks.
export function conflictingSnippet(title: string, snippet: string, kit?: Kit) {
  const specifications = /\b(?:35\s?mm[- ]full[- ]frame|battery life|e[- ]mount|sd card slots?|sustain pedal input|oled screen)\b/gi;
  const components = /\b(?:np[- ]?fz100 battery|sd card(?! slots?\b)|power cable)\b/gi;
  const detail = snippet.replace(components, (label, index) => {
    const before = snippet.slice(Math.max(index - 40, 0), index);
    const after = snippet.slice(index + label.length);
    const addOn = /(?:\+|\b(?:extra|plus|additional|bonus|spare|with|includes?))\s*$/i.test(before);
    return addOn || /^\s*[:–—-]?\s*[$€£\d]/.test(after) ? label : ' ';
  }).replace(specifications, ' ');
  return conflictingDetails(title, detail, kit);
}

// Opaque SKU paths are common. Reject an explicit mismatch even when the title looks right.
export function conflictingDetails(title: string, detail: string, kit?: Kit): boolean {
  if (kit) {
    detail = detail.replace(new RegExp(kit.lens, 'gi'), ' ');
    // Another focal range before a kit or lens label contradicts the request, even without "mm".
    if (/\b\d{1,3}\s*[-–—]\s*\d{1,3}[-\s]+(?:lens|kit)\b/i.test(detail)) return true;
  }
  const expected = catalogSearch(title)?.model;
  if (!expected) return false;
  // Keep currency amounts out of key counts before words() splits $3,699.61 into 3, 699 and 61.
  // A separate 61-key label must still disqualify the listing.
  if (expected === 'nord-electro-7-hp') {
    detail = detail.replace(/(?:[$£€]|\b(?:USD|GBP|EUR))\s*\d+(?:[.,]\d{3})*[.,]\d{2}\b|\b\d+(?:\.\d{3})*,\d{2}\s*(?:€|EUR\b)/gi, ' ');
  }
  let text = words(detail).replace(/\binterchangeable lens cameras?\b/gi, ' ');
  if (/\bnot (?:in stock|available)\b/i.test(text)) return true;
  if (kit) {
    if (/\bbody only\b/i.test(text)) return true;
    // Remove only the requested kit details. Extra lenses, accessories and
    // conflicting camera codes still have to pass the usual checks.
    if (kit.sony) {
      if (/\bilce ?7m5b?\b/i.test(text)) return true;
      text = text.replace(new RegExp(sonyKit, 'gi'), '');
    }
    text = text.replace(/\b(?:lens )?kit\b/gi, '');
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
