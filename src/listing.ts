import { catalogSearch, conflictingDetails, greyMarketSnippet, modelRelation, saleIssue } from './models.ts';
import type { Condition } from './engine/case.ts';

// Only remove a trailing merchant name that the destination itself corroborates.
export function retailerPageTitle(value: string, domain: string): string {
  const parts = value.split(/\s+[|–—-]\s+/);
  const suffix = parts.at(-1)!.normalize('NFKD').toLowerCase().replace(/[^\p{L}\d]/gu, '');
  const host = domain.replace(/^(?:www|us)\./, '').split('.')[0];
  return parts.length > 1 && suffix === host ? parts.slice(0, -1).join(' - ') : value;
}

// Only explicit title labels establish condition. Prompt preferences use a broader vocabulary.
export function productCondition(value: string, label = true): Condition {
  if (/\bopen[- ]box\b/i.test(value)) return 'open_box';
  // Demo, display and blemished stock is sold like open box. "Demo" alone counts only as a label at either end
  // of a title or path, so a snippet that mentions a demo video still says nothing about the unit.
  if (/\b(?:b[- ]?stock|ex[- ]?(?:display|demo)|scratch(?:ed)?[-\s]*(?:and|&|n)?[-\s]*dent(?:ed)?|(?:demo|display) (?:units?|models?)|floor models?)\b/i.test(value)
    || (label && /^demo\b|(?:\s[-–—|:]\s*demo|\(demo\))$/i.test(value.trim()))) return 'open_box';
  if (/\b(?:refurbished|renewed|reconditioned)\b/i.test(value)) return 'refurbished';
  // Ignore the verb in "can be used with" without losing a separate "Used" label.
  const labels = value.replace(/\b(?:be|when|never)\s+used\b|\bused by\b/gi, ' ');
  if (/\b(?:used|pre[- ]?owned|second[- ]?hand|like[- ]new)\b/i.test(labels)) return 'used';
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
  const pathCondition = productCondition(path?.replace(/[+−–—-]+/g, ' ') ?? '');
  const snippetCondition = productCondition(snippet, false);
  const excluded = saleIssue(title, path ?? '')
    ?? (!relation || !path || conflictingDetails(title, path) ? 'variant'
      : pathCondition !== 'unspecified' && pathCondition !== condition ? 'condition' : null);
  // A conflicting snippet can disqualify a price, but cannot identify the item or override the title.
  const conditionConflict = priceIsNew
    ? condition !== 'unspecified' && condition !== 'new'
    : snippetCondition !== 'unspecified' && snippetCondition !== condition;
  const conflict = conditionConflict || conflictingDetails(title, snippet) || saleIssue(snippet) || greyMarketSnippet(snippet);
  return {
    title, condition, relation, excluded, snippetCondition, currency,
    priceCents: excluded || conflict ? null : priceCents,
  } as const;
}
