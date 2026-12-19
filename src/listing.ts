import { catalogSearch, conflictingDetails, greyMarketSnippet, modelRelation, saleIssue } from './models.ts';
import type { Condition } from './engine/case.ts';

// Only remove a trailing merchant name that the destination itself corroborates.
export function retailerPageTitle(value: string, domain: string): string {
  const parts = value.split(/\s+[|–—-]\s+/);
  const suffix = parts.at(-1)!.normalize('NFKD').toLowerCase().replace(/[^\p{L}\d]/gu, '');
  const host = domain.replace(/^(?:www|us)\./, '').split('.')[0];
  return parts.length > 1 && suffix === host ? parts.slice(0, -1).join(' - ') : value;
}

// Use the same condition vocabulary for title labels and for amounts in free text.
const openBox = /\b(?:open[- ]box|b[- ]?stock|ex[- ]?(?:display|demo)|scratch(?:ed)?[-\s]*(?:and|&|n)?[-\s]*dent(?:ed)?|(?:demo|display) (?:units?|models?)|floor models?)\b/i;
const refurbished = /\b(?:refurb(?:ished)?|renewed|reconditioned)\b/i;
// Separate generic descriptions ("used on stage") from an owner, counted outings or a duration.
const count = /(?:\d+|an?|one|two|three|four|five|six|several|a few|only)/;
const priorUse = String.raw`used (?:by (?:the |a |its |one )?(?:previous|prior|former|original|first|last) owners?|on ${count.source} \w+|for ${count.source} (?:hours?|days?|weeks?|months?|years?))`;
const usedLabel = /used(?! (?:by|to|with(?! (?:original )?box\b)|as(?! is\b)|on|for)\b)|pre[- ]?owned|second[- ]?hand|like[- ]new/;
const used = new RegExp(String.raw`\b(?:${priorUse}|${usedLabel.source})\b`, 'i');
const grade = /\b(?:grade[- ]?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i;
const nonNew = [openBox, refurbished, used, grade].map(pattern => pattern.source).join('|');
export const otherCondition = new RegExp(nonNew, 'i');
// Directly after an amount, even “used with care” qualifies the price.
export const conditionRightAfter = new RegExp(String.raw`^[\s(\[·:,–—-]*(?:used\b|${nonNew})`, 'i');

// Only explicit title labels establish condition. Prompt preferences use a broader vocabulary.
export function productCondition(value: string, label = true): Condition {
  if (openBox.test(value) || (label && /^demo\b|(?:\s[-–—|:]\s*demo|\(demo\))$/i.test(value.trim()))) return 'open_box';
  if (refurbished.test(value)) return 'refurbished';
  if (used.test(value.replace(/\b(?:be|when|never)\s+used\b/gi, ' '))) return 'used';
  if (/\b(?:brand[- ]new|new in box|new condition)\b|(?:\s[-–—|:]\s*new|\(new\))$/i.test(value)) return 'new';
  return 'unspecified';
}

type ListingInput = {
  product: string;
  title: string;
  url: URL;
  snippet?: string;
  currency: string;
  priceCents: number | null;
  priceIsNew?: boolean;
};

// Read URL labels independently of punctuation, preserving the original link for the shopper.
// A malformed or nested escape leaves the variant ambiguous.
function pathLabels(url: URL): string | null {
  try {
    const decoded = decodeURIComponent(url.pathname);
    // Keep + and hyphens for focal ranges such as "body+24-70".
    return /%[0-9a-f]{2}/i.test(decoded) ? null : decoded.replaceAll('_', ' ');
  } catch {
    return null;
  }
}

// Adapters validate links and parse the provider's price format in the requested market.
// Evaluate the same facts before either interface selects listings or limits sellers.
export function interpretListing({ product, title: raw, url, snippet = '', currency, priceCents, priceIsNew }: ListingInput) {
  const title = retailerPageTitle(raw, url.hostname);
  const model = catalogSearch(product)?.model;
  const relation = model ? modelRelation(title, model) : 'unresolved';
  const condition = productCondition(title);
  const path = pathLabels(url);
  const slug = path?.replace(/\.html?$/i, '').replace(/[+−–—-]+/g, ' ') ?? '';
  const pathCondition = slug.split('/').some(part => /^demo\b|\bdemo$/i.test(part.trim()))
    ? 'open_box' : productCondition(slug);
  const snippetCondition = productCondition(snippet, false);
  const excluded = saleIssue(title, path ?? '')
    ?? (!relation || !path || conflictingDetails(title, path) ? 'variant'
      : grade.test(slug) || (pathCondition !== 'unspecified' && pathCondition !== condition) ? 'condition' : null);
  // A conflicting snippet can disqualify a price, but cannot identify the item or override the title.
  const conditionConflict = priceIsNew
    ? condition !== 'unspecified' && condition !== 'new'
    : snippetCondition !== 'unspecified' && snippetCondition !== condition;
  const saleWarning = saleIssue(snippet) ?? (greyMarketSnippet(snippet) ? 'import' : null);
  const conflict = conditionConflict || conflictingDetails(title, snippet) || saleWarning
    || grade.test(title) || (!priceIsNew && grade.test(snippet));
  return {
    title, condition, relation, excluded, snippetCondition, saleWarning, currency,
    priceCents: excluded || conflict ? null : priceCents,
  } as const;
}
