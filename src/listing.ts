import { conditionsConflict, germanCondition, grade, negatedNew, openBox, priorUse, refurbished, statedCondition as productCondition, used } from './condition-labels.ts';
export { productCondition };
import { catalogSearch, conflictingDetails, conflictingSnippet, mixedModels, modelRelation, requestedKit, saleIssue } from './models.ts';
import { conflictingCurrencyField, hasQualifiedPurchaseTerms } from './price-context.ts';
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
const nonNew = [openBox, refurbished, used, grade].map(pattern => pattern.source).join('|');
export const otherCondition = new RegExp(nonNew, 'i');
// Directly after an amount, even “used with care” qualifies the price.
export const conditionRightAfter = new RegExp(String.raw`^[\s(\[:,–—-]*used\b|^[\s(\[·:,–—-]*(?:${nonNew})`, 'i');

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
  const condition = country === 'JP' && /中古/.test(title) ? 'used'
    : country === 'JP' && /【新品】|\[新品\]/.test(title) ? 'new' : productCondition(title);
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
    : conditionsConflict(condition, snippetCondition);
  const saleWarning = saleIssue(country, snippet);
  const expected = relation === 'alternative' ? labels : product + ' ' + labels;
  const modelConflict = scarlett && snippet !== '' && mixedModels(expected + ' ' + snippet);
  const yenConflict = currency === 'JPY' && /中古|整備済|展示品|開封|訳あり|月額|会員|分割|下取|割引|クーポン|売り切れ|在庫なし|レンズキット|専用|対応|用ケース|から|最安/.test(labels + ' ' + snippet);
  const conflict = yenConflict || conditionConflict || modelConflict || conflictingCurrencyField(currency, title, snippet)
    || hasQualifiedPurchaseTerms(title, snippet) || (catalog && conflictingSnippet(title, snippet, kit)) || saleWarning
    || [title, snippet].some(text => negatedNew.test(text) || germanCondition.test(text))
    || grade.test(title) || (!priceIsNew && grade.test(snippet) && condition !== 'refurbished');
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
