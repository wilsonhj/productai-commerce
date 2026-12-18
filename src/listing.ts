import { catalogSearch, conflictingDetails, modelRelation, saleIssue } from './models.ts';
import type { Condition } from './engine/case.ts';

// Only explicit title labels establish condition. Prompt preferences use a broader vocabulary.
export function productCondition(value: string): Condition {
  if (/\bopen[- ]box\b/i.test(value)) return 'open_box';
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
};

// Adapters validate links and parse the provider's price format in the requested market.
// Evaluate the same facts before either interface selects listings or limits sellers.
export function interpretListing({ product, title, url, snippet = '', currency, priceCents }: ListingInput) {
  const model = catalogSearch(product)?.model;
  const relation = model ? modelRelation(title, model) : 'unresolved';
  const condition = productCondition(title);
  const pathCondition = productCondition(url.pathname);
  const snippetCondition = productCondition(snippet);
  const excluded = saleIssue(title, url.pathname)
    ?? (!relation || conflictingDetails(title, url.pathname) ? 'variant'
      : pathCondition !== 'unspecified' && pathCondition !== condition ? 'condition' : null);
  // A conflicting snippet can disqualify a price, but cannot identify the item or override the title.
  const conflict = (snippetCondition !== 'unspecified' && snippetCondition !== condition)
    || conflictingDetails(title, snippet) || saleIssue(snippet);
  return {
    condition, relation, excluded, snippetCondition, currency,
    priceCents: excluded || conflict ? null : priceCents,
  } as const;
}
