import { products, type Product } from './cards.ts';

// A model name is stronger evidence than word overlap for short names such as a7 V.
// Keep incompatible variants out, even if they share the same brand and family.
const cameras = products.filter(product => product.profile.kind === 'camera').map(({ id, aliases }) => [id, aliases] as const);
const hp = products.find(product => product.id === 'nord-electro-7-hp')!.aliases;
const words = (s: string) => s.replace(/[^a-z0-9α]+/gi, ' ').trim();

function cameraModel(title: string) {
  const matches = cameras.filter(([, pattern]) => pattern.test(words(title)));
  return matches.length === 1 ? matches[0]![0] : undefined;
}

export function catalogSearch(name: string) {
  // Recording interfaces use the existing generation-aware title and category checks.
  const id = cameraModel(name) ?? (hp.test(words(name)) ? 'nord-electro-7-hp' : undefined);
  const product = products.find(entry => entry.id === id);
  if (product) return { ...product.profile, model: product.id };
}

// A page SKU establishes identity only if its own product and offer names do not contradict it.
export function conflictingVariant(product: Product, name: unknown, stock: 'in_stock' | 'out_of_stock' | 'unknown') {
  if (name === undefined) return false;
  if (typeof name !== 'string') return true;
  // These phrases describe the body or exclude an accessory. Keep the rest of the name
  // for contradiction checks, including a second model or an actual focal length.
  const text = words(name).replace(/α/gi, 'a')
    .replace(/\b(?:no (?:lens|stand)(?: included)?|(?:lens|stand) not included|sony e mount|no import fees?|(?:never|not) used)\b/gi, ' ');
  // A supplied camera name needs positive evidence, even when the brand is
  // correct. An absent name still allows a single exact seller SKU.
  if (product.profile.kind === 'camera' && !product.aliases.test(text)) {
    return !product.mpn?.test(name.replace(/[-/ ]/g, ''));
  }
  const tokens = text.toLowerCase().split(' ');
  if (products.some(other => other.brand !== product.brand && tokens.includes(other.brand.toLowerCase()))) return true;
  // Condition labels are normalized to words, including hyphens and ampersands.
  if (/\b(?:used|pre ?owned|second ?hand|refurb(?:ished)?|renewed|reconditioned|like new|as new|(?:one|single) owner)\b/i.test(text)
    || /\b(?:open ?box|demo|display (?:units?|models?)|floor models?|ex ?(?:display|demo)|b ?stock)\b/i.test(text)
    || /\bscratch(?:ed)? ?(?:and|n)? ?dent(?:ed)?\b/i.test(text)
    || /\b(?:grade ?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i.test(text)) return true;
  // A focal range in a camera name can be the only indication of a bundled lens.
  if (product.profile.kind === 'camera' && /\b(?:fe|rf|nikkor z)?\s*\d{1,3}\s*[-–—]\s*\d{1,3}\b(?!\s*fps\b)/i.test(name)) return true;
  const regionTag = /[([]\s*(?:import(?:ed)?|intl|international|asian?|japan(?:ese)?|eu|europe(?:an)?|uk|hong kong|china|chinese)(?:\s+(?:version|model|edition|import))?\s*[)\]]/i;
  if (greyMarket.test(text) || regionTag.test(name) || /\b(?:no u ?s warranty|import\s*$)/i.test(text)
    || /\bimport\s*[)\]]/i.test(name)) return true;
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

const accessories = /\b(?:batter(?:y|ies)|charger|accessor(?:y|ies)|lens|grip|cables?|strap|bag|cases?|pedal|stand|covers?|screen|protector|waterfall|semi weighted|cages?|mounts?|adapter|filter|tripod|replacement|remote control|memory cards?|sd(?:xc|hc)? cards?|cfexpress|out of stock|sold out|unavailable|back ?order(?:ed)?|pre ?order(?:ed)?)\b/i;
const variants = /\b(?:(?:alpha |a ?|α ?)7 ?(?:iv|iii|ii|[rsc] ?[iv]+|[1-4])|r6 ?(?:mark |mk ?)?(?:ii|2)|z ?6 ?(?:ii|2)|electro 7 ?(?:61|73)(?! ?hp))\b/i;

// Whatever the card, a title or URL path can show that a listing is not the item a US shopper buys:
// a rental, lease or hire is not a purchase, and a grey-market unit usually lacks the US warranty
// and price-match eligibility.
const rental = /\b(?:rent(?:s|ed|ing|als?)?|leas(?:e|es|ed|ing)|hire[ds]?|hiring)\b/i;
const greyMarket = /\b(?:international (?:models?|versions?|editions?)|(?:grey|gray) market|imports?|imported|(?:asian?|japan(?:ese)?|eu|europe(?:an)?|uk|hong kong|china|chinese) (?:models?|versions?))\b/i;
export const notForSale = (...details: string[]) => details.some(detail => rental.test(words(detail)) || greyMarket.test(words(detail)));

// Opaque SKU paths are common. Reject an explicit mismatch even when the title looks right.
export function conflictingDetails(title: string, detail: string): boolean {
  const text = words(detail);
  const expected = catalogSearch(title)?.model;
  if (!expected) return false;
  // Lens kits often name the focal length without saying "kit" or "lens".
  if (expected !== 'nord-electro-7-hp' && /\b\d{1,4} ?mm\b/i.test(text)) return true;
  return accessories.test(text) || rental.test(text) || variants.test(text)
    || cameras.some(([id, pattern]) => id !== expected && pattern.test(text))
    || (expected !== 'nord-electro-7-hp' && hp.test(text));
}

export function modelRelation(title: string, model: string) {
  const item = words(title);
  if (/\b(?:kits?|bundles?|for|vs|reviews?|comparison)\b/i.test(item) || conflictingDetails(title, title)) return null;
  if (model === 'nord-electro-7-hp') return hp.test(item) ? 'matching_title' : null;
  const actual = cameraModel(item);
  return actual ? (model === actual ? 'matching_title' : 'alternative') : null;
}
