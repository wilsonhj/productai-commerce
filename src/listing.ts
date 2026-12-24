import { conditionsConflict, germanCondition, grade, negatedNew, openBox, priorUse, refurbished, statedCondition as productCondition, used } from './condition-labels.ts';
export { productCondition };
import { catalogSearch, conflictingDetails, conflictingSnippet, mixedModels, modelRelation, requestedKit, saleIssue } from './models.ts';
import { anotherModel, notTheItem, severalUnits } from './item-labels.ts';
import { conflictingCurrencyField, excludesSalesTax, hasQualifiedPurchaseTerms } from './price-context.ts';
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

// A core count is not a screen size. Check features separately, before the
// snippet is discarded. A snippet can contradict a title but cannot complete it.
function notebookConflict(product: string, title: string, path: string, snippet: string) {
  if (!/\bmacbook\b/i.test(product)) return false;
  const accessory = /\b(?:sleeves?|cases?|covers?|skins?|chargers?|bags?|protectors?|adapters?|shells?)\b/i;
  if (!accessory.test(product) && accessory.test(title + ' ' + path)) return true;
  const chips = (text: string) => [...text.matchAll(/\bm\d+\b(?:[ -]+(?:pro|max|ultra)\b)?/gi)]
    .map(match => match[0].toLowerCase().replace(/[ -]/g, ''));
  const sizes = (text: string) => [...text.matchAll(/\b(1[2-7])(?:[ -]*(?:in(?:ch(?:es)?)?\b|["″])|\b(?![ -]*(?:core|gb|tb|cpu|gpu)\b))/gi)]
    .map(match => match[1]);
  // Compare notebook memory independently from the SSD, even when both use GB.
  const capacities = (storage: boolean) => (text: string) => [...text.matchAll(/\b(\d+(?:\.\d+)?)[ -]*(gb|tb)\b/gi)]
    .filter(match => (match[2].toLowerCase() === 'tb' || Number(match[1]) >= 256) === storage)
    .map(match => match[1] + match[2].toLowerCase());
  // Two Apple part numbers can identify different chips even when only one is named.
  const parts = (text: string) => [...text.matchAll(/\b[mfz][a-z\d]{4}(?:ll\/?a|[a-z]{2}\/a)\b/gi)]
    .map(match => match[0].toUpperCase().replace('/', ''));
  for (const values of [chips, sizes, capacities(false), capacities(true), parts]) {
    const requested = values(product);
    const listed = values(title);
    if (requested.length && (!listed.length || !requested.every(value => listed.includes(value)))) return true;
    if (new Set([...listed, ...values(path), ...values(snippet)]).size > 1) return true;
  }
  return false;
}

// Words that say there is nothing to buy at this price: a sellout, a sale already made or an item withdrawn.
// "Sold by", "best sold", "12 sold", "never discontinued" and "Discontinued By Manufacturer : No" say otherwise.
const unavailable = new RegExp([
  String.raw`\b(?:out[ -]+of[ -]+stock|not[ -]+in[ -]+stock|sold[ -]+out|(?:currently|temporarily)[ -]+unavailable)\b`,
  String.raw`\b(?:no[ -]+longer[ -]+(?:available|sold|for sale|in stock)|(?:not currently|currently not) available`
    + String.raw`|(?:item|product) (?:is )?(?:unavailable|not available))\b`,
  String.raw`\b(?:(?:this )?listing (?:has )?ended|no longer (?:carry|stock|sell)|when (?:it(?: i|['’])s )?back in stock|notify me when (?:it(?: i|['’])s )?available)\b`,
  // "Replaces the discontinued ESP-800" speaks of another item.
  String.raw`(?<!\b(?:never|not)(?: been)? )(?<!\b(?:replaces|replacing|successor to|replacement for|upgrade from) (?:the |our )?)\bdiscontinued\b(?!(?: (?:by|from) (?:the )?manufacturer)?\s*(?:[:?]\s*)?no\b)`,
  // "Sold for $900", "Sold: $900", "Last sold price".
  String.raw`\blast sold\b|(?<!\b(?:best|most|top)[ -])(?<!\d[km]?\+? )\bsold(?: on ebay)?(?: (?:for|at))?\s*(?:[:–—-]\s*)?`
    + String.raw`(?=(?:(?:US|AU|C|CA|NZ) ?)?\p{Sc}\s*\d|\d[\d.,]*\s*(?:€|EUR\b|GBP\b))`,
  // A label of its own: "SOLD - …", "(sold)", "Item sold.", "… · Sold".
  String.raw`[([]\s*sold\s*[)\]]|^\s*sold\s*(?:[:!|]|[-–—]\s)|(?<=[.|·•]\s)sold(?=\s*(?:[.!|·•]|$))`
    // "Item is sold new in box" and "sold without battery" say how it is sold, not that it was.
    + String.raw`|\bitem (?:has (?:been )?|is )?sold(?=\s*(?:$|[.!,;|·•)\]]|[-–—]\s|out\b))`,
  // The same in the other supported markets' languages. \b does not see accented letters.
  // "Fast ausverkauft" is nearly, not yet, sold out.
  String.raw`(?<!\p{L})(?<!\b(?:fast|bald|beinahe|nahezu|presque|quasi|casi|bijna|bientôt) )(?:ausverkauft|victime de son succès|nicht mehr im sortiment|(?:artikel|bereits) verkauft(?! von)|nicht (?:mehr )?(?:lieferbar|verfügbar|erhältlich|auf lager)|épuisée?s?|rupture de stock|indisponible`
    + String.raw`|non (?:più )?disponibil[ei]|non disponible|esaurito|agotado|no disponible|sin stock|uitverkocht`
    + String.raw`|niet (?:op voorraad|leverbaar|beschikbaar)|esgotado|indisponível)(?!\p{L})`,
].join('|'), 'iu');
// A delivery option or a service that is not offered says nothing about the item: "Store pickup unavailable".
const serviceNotOffered = new RegExp(String.raw`(?<!\p{L})(?:pick[ -]?up|click (?:and|&) collect|collection|delivery|shipping|gift[ -]?wrap(?:ping)?`
  + String.raw`|abholung|lieferung|retrait|livraison|ritiro|spedizione|consegna|recogida|entrega|env[ií]o|ophalen|bezorging|levering)`
  + String.raw`(?:[ :-]{1,3}(?!(?:item|product|artikel)\b)\p{L}+){0,4}?[ :]{1,3}`
  + String.raw`(?:(?:(?:currently|temporarily) )?unavailable|no longer available|not currently available|nicht (?:mehr )?verfügbar`
  + String.raw`|indisponible|non (?:più )?disponibil[ei]|non disponible|no disponible|niet (?:meer )?beschikbaar|indisponível)(?!\p{L})`, 'giu');
// Snippets join page fields with a space. "Free delivery Currently unavailable" is an offer followed by the
// item's own notice, which a free service or a new capital after a lower-case word gives away.
const freeService = /(?<!\p{L})(?:free|kostenlos\p{L}*|kostenfrei\p{L}*|gratis|gratuit\p{L}*)(?!\p{L})/iu;
const newNotice = /^\p{Ll}[^:]*\s(?:Currently|Temporarily)\b/u;
function aboutService(phrase: string, index: number, text: string): boolean {
  const before = text.slice(0, index).trimEnd().split(/\s/).at(-1)!;
  return !freeService.test(before) && !freeService.test(phrase) && !newNotice.test(phrase);
}
const saysUnavailable = (text: string) => unavailable.test(text.replace(serviceNotOffered,
  (phrase: string, index: number) => aboutService(phrase, index, text) ? ' ' : phrase));
// A separate new price can survive a sellout explicitly scoped to non-new units.
const nonNewSellout = /\b(?:used|refurbished|open[ -]box)\s+(?:units?|models?)\s+(?:sold out|out of stock)\b/gi;

const japaneseNonNew = /中古|整備済|整備品|展示品|開封|訳あり|新品同様/;
const japaneseSaleTerms = /月額|会員|分割|下取|割引|クーポン|から|最安|ポイント利用後|店頭受取限定|法人限定|現金限定/;
const japaneseUnavailable = /売り?切|在庫なし|品切れ|予約商品|予約受付中|販売停止|入荷未定/;
const japaneseVariant = /レンズキット|専用|対応|用ケース|保護(?:フィルム|ガラス)|海外仕様|海外向けモデル|日本国外モデル/;

// Adapters validate links and parse the provider's price format in the requested market.
// Evaluate the same facts before either interface selects listings or limits sellers.
export function interpretListing({ product, partNumber, title: raw, url, snippet: given = '', country, currency, priceCents, priceIsNew }: ListingInput) {
  // Composed accents, so a decomposed "Épuisé" reads like the usual one.
  const title = retailerPageTitle(raw, url.hostname).normalize('NFC'), snippet = given.normalize('NFC');
  const catalog = catalogSearch(product);
  const kit = catalog?.kind === 'camera' ? requestedKit(product, partNumber) : undefined;
  const stated = productCondition(title);
  const markedNew = country === 'JP' && /【新品】|\[新品\]/.test(title);
  const mixedCondition = markedNew && (japaneseNonNew.test(title) || (stated !== 'new' && stated !== 'unspecified'));
  const condition = mixedCondition ? 'unspecified' : markedNew ? 'new'
    : country === 'JP' && /中古/.test(title) ? 'used' : stated;
  const path = pathLabels(url);
  // An internally consistent alternative can appear in browser comparisons
  // but cannot supply a case lead for the requested Scarlett.
  const scarlett = /\bscarlett\b/i.test(product) || /\bscarlett\b/i.test(title);
  const labels = title + ' ' + (path ?? '');
  const cataloged = !!catalog || scarlett;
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
    // Accessories, boxes, manuals and parts units of a catalog product are not the product, in a title or a path.
    ?? (!relation || !path || (scarlett && mixedModels(labels)) || (catalog && conflictingDetails(title, path, kit))
      || (cataloged && [title, slug].some(label => notTheItem(label, product, partNumber, true))) ? 'variant'
      : pathConflict ? 'condition' : null);
  // A conflicting snippet can disqualify a price, but cannot identify the item or override the title.
  const conditionConflict = priceIsNew
    ? priorUse.test(snippet) || (condition !== 'unspecified' && condition !== 'new')
    : conditionsConflict(condition, snippetCondition);
  const saleWarning = saleIssue(country, snippet);
  const expected = relation === 'alternative' ? labels : product + ' ' + labels;
  const modelConflict = scarlett && snippet !== '' && mixedModels(expected + ' ' + snippet);
  const yenConflict = currency === 'JPY' && [japaneseNonNew, japaneseSaleTerms, japaneseUnavailable, japaneseVariant]
    .some(pattern => pattern.test(labels + ' ' + snippet));
  const soldOut = saysUnavailable(labels) || saysUnavailable(priceIsNew ? snippet.replace(nonNewSellout, '') : snippet);
  // Outside the catalog, a title selling something for the item keeps the lead and loses the price.
  const otherThing = !cataloged && (notTheItem(title, product, partNumber) || anotherModel(title, product, partNumber));
  const conflict = soldOut || otherThing || severalUnits(title, product) || mixedCondition || yenConflict || notebookConflict(product, title, slug, snippet)
    || conditionConflict || modelConflict || conflictingCurrencyField(currency, title, snippet)
    || excludesSalesTax(country, title, snippet)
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
