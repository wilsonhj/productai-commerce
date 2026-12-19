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
  const matches = cameras.filter(([, pattern]) => pattern.test(words(title)));
  return matches.length === 1 ? matches[0]![0] : undefined;
}

export function catalogSearch(name: string) {
  const body = cameraModel(name);
  if (body) return { kind: 'camera' as const, category: 'full frame mirrorless camera body only', sites: cameraSites, model: body };
  if (hp.test(words(name))) return { kind: 'keyboard' as const, category: 'Nord Electro 7 HP 73 hammer action', sites: pianoSites, model: 'nord-electro-7-hp' };
  return undefined;
}

const accessories = /\b(?:batter(?:y|ies)|charger|accessor(?:y|ies)|lens|grip|cables?|strap|bag|cases?|pedal|stand|covers?|screen|protector|waterfall|semi weighted|cages?|mounts?|adapter|filter|tripod|replacement|remote control|memory cards?|sd(?:xc|hc)? cards?|cfexpress|out of stock|sold out|unavailable|back ?order(?:ed)?|pre ?order(?:ed)?)\b/i;
const variants = /\b(?:(?:nikon )?z ?r|(?:sony )?fx ?[13569]|(?:alpha |a ?|α ?)7 ?(?:iv|iii|ii|[rsc] ?[iv]+|[1-4])|r6 ?(?:mark |mk ?)?(?:ii|2)|z ?6 ?(?:ii|2)|electro 7 ?(?:61|73)(?! ?hp))\b/i;

// Whatever the card, a title or URL path can show that a listing is not the item a US shopper buys:
// a rental, lease or hire is not a purchase, and a grey-market unit usually lacks the US warranty
// and price-match eligibility. Financing that ends in ownership (hire purchase, lease-to-own,
// rent-to-own) is a way to pay for a sale, and a bare "imports" or "imported" says nothing about the unit.
const rental = /\b(?:rent(?:s|ed|ing|als?)?|leas(?:e|es|ed|ing)|hire[ds]?|hiring)\b(?! (?:to own|purchase)\b)/i;
const region = '(?:australian?|canad(?:a|ian)|korean?|asian?|japan(?:ese)?|eu|europe(?:an)?|uk|british|united kingdom|german(?:y)?|hong kong|china|chinese|intl|international)';
const usWarranty = 'u ?s(?: ?a)? (?:(?:manufacturer|factory)(?: s)? )?warranty';
const warrantyGap = `(?:(?:no|without) ${usWarranty}|${usWarranty} not included)`;
const greyMarket = new RegExp(String.raw`\b(?:(?:${region}|import(?:ed)?|non u ?s) (?:models?|versions?|editions?|units?)`
  + String.raw`|(?:grey|gray) (?:markets?|imports?)|(?:parallel|direct|u ?s(?: ?a)?|${region}) imports?|parallel imported|imported from [a-z]+|${warrantyGap})\b`, 'i');
// A label in brackets names the market the unit was made for: "(Import)", "(Asia)", "[Intl Version]".
const regionLabel = new RegExp(String.raw`[([]\s*(?:${region}|import(?:ed)?)(?:\s+(?:models?|versions?|editions?|imports?))?\s*[)\]]`, 'i');
export function saleIssue(country: string, ...details: string[]) {
  if (details.some(detail => rental.test(words(detail)))) return 'rental';
  if (country.toUpperCase() === 'US' && details.some(greyMarketSnippet)) return 'import';
  return null;
}

export const rentalOrGreyMarket = (...details: string[]) => details.some(detail =>
  rental.test(words(detail)) || greyMarket.test(words(detail)) || regionLabel.test(detail));

// A search snippet is prose about the page, so only a statement about the unit counts:
// "International model; no US warranty" does, "No import fees" does not.
export const greyMarketSnippet = (snippet: string) =>
  greyMarket.test(words(snippet)) || regionLabel.test(snippet);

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
