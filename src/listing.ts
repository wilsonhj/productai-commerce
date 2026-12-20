import { demoLabel, openBox, germanCondition, germanUsed, germanOpenBox, germanRefurbished, negatedNew } from './condition-labels.ts';
import { catalogSearch, conflictingDetails, conflictingSnippet, mixedModels, modelRelation, requestedKit, saleIssue } from './models.ts';
import { hasQualifiedPurchaseTerms } from './price-context.ts';
import type { Condition } from './engine/case.ts';

// Longer shopping fields are withheld before parsing. Display titles are trimmed afterwards.
export const listingTextLimit = 8192;

// Only remove a trailing merchant name that the destination itself corroborates.
export function retailerPageTitle(value: string, domain: string): string {
  const parts = value.split(/\s+[|–—-]\s+/);
  const suffix = parts.at(-1)!.normalize('NFKD').toLowerCase().replace(/[^\p{L}\d]/gu, '');
  const host = domain.replace(/^(?:www|us)\./, '').split('.')[0];
  return parts.length > 1 && suffix === host ? parts.slice(0, -1).join(' - ') : value;
}

// Use the same condition vocabulary for title labels and for amounts in free text.
const refurbished = /\b(?:refurb(?:ished)?|renewed|reconditioned)\b/i;
// Separate generic descriptions ("used on stage") from an owner, counted outings or a duration.
const units = /(?:one|two|three|four|five|six|seven|eight|nine)/;
const tens = /(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/;
const count = String.raw`(?:\d+(?:\.\d+)?|${units.source}|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${tens.source}(?:[- ]${units.source})?|an?|several|a few|a couple of|only)`;
const byOwner = String.raw`by (?:me|(?:the |its |${count} )?(?:(?:previous|prior|former|original|first|last) )?owners?)`;
const duration = String.raw`for (?:(?:less than|more than|approximately|about|over|only|just|nearly|(?:the )?(?:past|last)) )?${count} (?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)`;
// Apply negation and compatibility to each occurrence, both in titles and when scanning prices.
const use = /(?<!\b(?:be|when|never|not)[ \t]+)\bused/;
const priorUse = new RegExp(String.raw`(?:${use.source} (?:${byOwner}|on ${count} \w+|${duration})|(?<!\bby )\b(?:one|single)[- ]owner)\b`, 'i');
const usedLabel = /(?! (?:by|to|with(?! (?:(?:original )?box|care)\b)|as(?! is\b)|on|for)\b)/;
const used = new RegExp(String.raw`${priorUse.source}|${use.source}${usedLabel.source}\b|\b(?:pre[- ]?owned|second[- ]?hand|(?:like|as)[- ]+[(\["“]?\s*new)\b`, 'i');
const grade = /\b(?:grade[- ]?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i;
const nonNew = [openBox, refurbished, used, grade].map(pattern => pattern.source).join('|');
export const otherCondition = new RegExp(nonNew, 'i');
// Directly after an amount, even “used with care” qualifies the price.
export const conditionRightAfter = new RegExp(String.raw`^[\s(\[:,–—-]*used\b|^[\s(\[·:,–—-]*(?:${nonNew})`, 'i');

// Only explicit title labels establish condition. Prompt preferences use a broader vocabulary.
export function productCondition(value: string, label = true): Condition {
  if (germanOpenBox.test(value) || openBox.test(value) || (label && demoLabel(value))) return 'open_box';
  if (germanRefurbished.test(value) || refurbished.test(value)) return 'refurbished';
  if (germanUsed.test(value) || used.test(value)) return 'used';
  if (negatedNew.test(value)) return 'unspecified';
  if (/\b(?:brand[- ]new|new in box|new condition)\b|(?:\s[-–—|:]\s*new|\(new\))$/i.test(value)) return 'new';
  return 'unspecified';
}

type ListingInput = {
  product: string;
  partNumber?: string;
  title: string;
  url: URL;
  snippet?: string;
  country: string;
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
export function interpretListing({ product, partNumber, title: raw, url, snippet = '', country, currency, priceCents, priceIsNew }: ListingInput) {
  const title = retailerPageTitle(raw, url.hostname);
  const catalog = catalogSearch(product);
  const kit = catalog?.kind === 'camera' ? requestedKit(product, partNumber) : undefined;
  const condition = productCondition(title);
  const path = pathLabels(url);
  // An internally consistent alternative can appear in browser comparisons
  // but cannot supply a case lead for the requested Scarlett.
  const scarlett = /\bscarlett\b/i.test(product) || /\bscarlett\b/i.test(title);
  const labels = title + ' ' + (path ?? '');
  const relation = catalog ? modelRelation(title, catalog.model, kit)
    : scarlett && mixedModels(product + ' ' + labels) ? 'alternative' : 'unresolved';
  const slug = path?.replace(/\.html?$/i, '').replace(/[+−–—-]+/g, ' ') ?? '';
  const pathCondition = /(?<!video )\bdemo\b(?! video\b)/i.test(slug)
    ? 'open_box' : productCondition(slug);
  const snippetCondition = productCondition(snippet, false);
  const pathConflict = grade.test(slug) || negatedNew.test(slug) || germanCondition.test(slug)
    || (pathCondition !== 'unspecified' && pathCondition !== condition
      && !(pathCondition === 'new' && condition === 'unspecified'));
  const excluded = saleIssue(country, title, path ?? '')
    ?? (!relation || !path || (scarlett && mixedModels(labels)) || (catalog && conflictingDetails(title, path, kit)) ? 'variant'
      : pathConflict ? 'condition' : null);
  // A conflicting snippet can disqualify a price, but cannot identify the item or override the title.
  const conditionConflict = priceIsNew
    ? priorUse.test(snippet) || (condition !== 'unspecified' && condition !== 'new')
    : snippetCondition !== 'unspecified' && snippetCondition !== condition;
  const saleWarning = saleIssue(country, snippet);
  const expected = relation === 'alternative' ? labels : product + ' ' + labels;
  const modelConflict = scarlett && snippet !== '' && mixedModels(expected + ' ' + snippet);
  const conflict = conditionConflict || modelConflict
    || hasQualifiedPurchaseTerms(title, snippet) || (catalog && conflictingSnippet(title, snippet, kit)) || saleWarning
    || [title, snippet].some(text => negatedNew.test(text) || germanCondition.test(text))
    || grade.test(title) || (!priceIsNew && grade.test(snippet));
  return {
    title, condition, relation, excluded, snippetCondition, saleWarning, currency,
    priceCents: excluded || conflict ? null : priceCents,
  } as const;
}

type PageObservation = { page: URL; listing: ReturnType<typeof interpretListing> };

const trackingParameters = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_term', 'utm_content',
  'utm_source_platform', 'utm_creative_format', 'utm_marketing_tactic',
  'gclid', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'twclid',
]);

function listingPageKey(page: URL): string {
  const selectors = new URLSearchParams();
  for (const [name, value] of page.searchParams) {
    if (!trackingParameters.has(name.toLowerCase())) selectors.append(name, value);
  }
  const host = page.host.replace(/^www\./, '');
  const path = page.pathname.replace(/\/$/, '');
  const search = selectors.size ? `?${selectors}` : '';
  return `${page.protocol}//${host}${path}${search}${page.hash}`;
}

// Group before eligibility or seller limits can hide contradictory observations.
// Use URL normalization only for comparison so the shopper keeps the original link.
export function groupListingsByPage<T extends PageObservation>(observations: T[]) {
  const pages = new Map<string, T[]>();
  for (const observation of observations) {
    const key = listingPageKey(observation.page);
    const rows = pages.get(key);
    if (rows) rows.push(observation);
    else pages.set(key, [observation]);
  }
  return [...pages.values()].map(rows => {
    const { listing: first } = rows[0];
    const conditionClaim = first.snippetCondition === 'unspecified' ? first.condition : first.snippetCondition;
    const conflict = rows.some(({ listing }) => listing.title !== first.title || listing.condition !== first.condition
      || listing.priceCents !== first.priceCents || listing.excluded !== first.excluded
      || (listing.snippetCondition === 'unspecified' ? listing.condition : listing.snippetCondition) !== conditionClaim);
    return { rows, conflict };
  });
}
