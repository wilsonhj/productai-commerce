import { rentalOrGreyMarket } from './models.ts';

// Search snippets are unstructured. A retailer page can be useful even when
// the snippet cannot establish a price for the item in its title.
export const perplexitySearch = 'https://api.perplexity.ai/search';
export const productSites = '(site:us.focusrite.com OR site:guitarcenter.com OR site:sweetwater.com OR site:bhphotovideo.com)';

export function directProduct(url: URL, catalogUrl: string): boolean {
  if (url.search || url.hash || /%|\b(?:redirect|search|reviews?|category|compare|blog|forum)\b/i.test(url.pathname)) return false;
  if (url.href === catalogUrl) return true;
  return /^\/(?:products?|item|ip|p)\/[\w.-]+\/?$/i.test(url.pathname)
    || /^\/[\w-]+\/p\/[\w-]+\/?$/i.test(url.pathname)
    || /^\/product\/[\w-]+\/[\w-]+\/?$/i.test(url.pathname)
    || /^\/store\/detail\/[\w.-]+\/?$/i.test(url.pathname)
    || /^\/[\w.-]+\/[\w.-]+-\d+\.gc$/i.test(url.pathname)
    || /^\/c\/product\/\d+-[\w-]+\/[\w.-]+\.html$/i.test(url.pathname);
}

const packageWords = /\b(?:bundles?|packages?|kits?|variants?|(?:multi[- ]?)?packs?|sets?|combo|pair)\b/i;

// True when the text names more than one Scarlett model or generation.
export function mixedModels(value: string): boolean {
  const words = value.toLowerCase().replace(/[-_]/g, ' ');
  const models = words.match(/\b(?:solo|2i2|4i4|8i6|16i16|18i20)\b/g);
  const generations = words.matchAll(/\b(?:(\d)(?:st|nd|rd|th) gen(?:eration)?|gen(?:eration)? (\d))\b/g);
  return new Set(models).size > 1 || new Set([...generations].map(match => match[1] ?? match[2])).size > 1;
}

export function standalone(title: string, path: string): boolean {
  const item = `${title} ${path.replace(/[-_]/g, ' ')}`;
  return !packageWords.test(item) && !mixedModels(item) && !rentalOrGreyMarket(title, path)
    && !/\+|\$|\b(?:with|includes?|plus|vs|or|accessor(?:y|ies)|reviews?|comparison|guide|best of|top \d+|scarlett (?:2i2|solo) studio)\b/i.test(item);
}

const currencies = new Set(Intl.supportedValuesOf('currency'));

// Require one isolated dollar amount at the start of a field. For example,
// "Save $50", "From $50", "$50/mo" and "Was $50" never qualify.
export function snippetPrice(title: string, path: string, snippet: string): string | undefined {
  if (snippet.split('$').length !== 2 || packageWords.test(snippet) || mixedModels(`${title} ${path} ${snippet}`)
    || /\b(?:sold[-\s]+out|out[-\s]+of[-\s]+stock|unavailable|back[- ]?order(?:ed)?|pre[- ]?order|scarlett (?:solo|2i2) studio)\b/i.test(snippet)
    || /\b(?:shipping (?:fee|cost)|delivery (?:fee|cost)|deposit|protection plan|rental|minimum order|surcharge|taxes?)\b/i.test(snippet)
    || /%|\b(?:monthly|per month|financing|installments?|payments?|members?|trade[- ]?in|options?|expired|previously)\b/i.test(snippet)
    || /\b(?:was|MSRP|list price|regular price|original|save|off|discount|coupon|rebate|gift card|cash back|starting|from|as low as)\b/i.test(snippet)) {
    return undefined;
  }
  // A price separated from its label could be an accessory, fee or free-shipping threshold.
  const field = snippet.split(/[|·•;\n]|\.\s/).find(part => part.includes('$'))?.trim();
  if (!field || (!snippet.trimStart().startsWith(field) && !/^(?:(?:our|your|sale|current) )?price\b/i.test(field))) return undefined;
  if (/\b(?:warranty|cables?|accessor(?:y|ies)|shipping|delivery|fees?)\b/i.test(snippet.slice(0, snippet.indexOf('$')))) return undefined;
  const price = /^(?:(?:(?:our|your|sale|current) )?price\s*:?\s*)?((?:US\s*)?\$\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?(?:\s*USD)?)(?:\s+(?:in stock|add to cart|free shipping))?\.?$/i.exec(field)?.[1];
  if (!price) return undefined;
  // A field boundary may itself be a misplaced thousands separator.
  const after = snippet.slice(snippet.indexOf(price) + price.length);
  if (/^(?:\.\s+|[|·•;\n]\s*)\d/.test(after)) return undefined;
  // Allow USD attached to this price only. A second currency mark anywhere
  // in the listing can indicate another price or a different dollar market.
  const remaining = title + ' ' + snippet.replace(price, '');
  if (/\p{Sc}/u.test(remaining)) return undefined;
  for (const [word] of remaining.matchAll(/(?<![a-z])[a-z]{3}(?![a-z])/gi)) {
    // Ordinary prose such as “all” or “try” can share a currency abbreviation.
    if (/^(?:all|try|top)$/i.test(word) && word !== word.toUpperCase()) continue;
    if (currencies.has(word.toUpperCase())) return undefined;
  }
  return price;
}
