import { demoLabel, openBox } from './condition-labels.ts';
import { catalogSearch, conflictingDetails, modelRelation, rentalOrGreyMarket } from './models.ts';
import { createHash } from 'node:crypto';
import type { Card } from './contract.ts';
import { hasQualifiedPurchaseTerms } from './price-context.ts';
import { directProduct, mixedModels, perplexitySearch, productSites, snippetPrice, standalone } from './perplexity.ts';

export type ComparisonRequest = { prompt: string; zip?: string };
export type ComparisonOption = {
  id: string; title: string; merchant: string; priceCents: number; currency: 'USD'; url: string;
  relation: 'matching_title' | 'alternative';
  condition: 'new' | 'open_box' | 'used' | 'refurbished' | 'unspecified';
  observedAt: string;
};
export type ComparisonEvidence = {
  merchant: string;
  field: 'product_page' | 'online_availability' | 'pickup' | 'delivery' | 'tax' | 'condition' | 'returns' | 'warranty' | 'deals';
  status: 'published' | 'needs_confirmation';
  text: string; url: string | null;
};
export type ComparisonResult = {
  mode: 'fixture' | 'live'; options: ComparisonOption[]; evidence: ComparisonEvidence[]; notice: string;
};
export type ComparisonAdapter = (card: Card, input: ComparisonRequest) => Promise<ComparisonResult>;

const SHOPPING = 'https://google.serper.dev/shopping';
const SEARCH = 'https://google.serper.dev/search';
const RESPONSE_LIMIT = 512 * 1024;
const LISTING_TEXT_LIMIT = 8192;
const TIMEOUT_MS = 6500;
const SHOPPING_TIME_MS = 4000;
const retailerDomains = new Map([
  ['apple', 'apple.com'], ['apple store', 'apple.com'], ['b h photo video audio', 'bhphotovideo.com'],
  ['b h photo video', 'bhphotovideo.com'], ['b h photo', 'bhphotovideo.com'], ['best buy', 'bestbuy.com'],
  ['costco', 'costco.com'], ['crutchfield', 'crutchfield.com'], ['focusrite', 'focusrite.com'],
  ['guitar center', 'guitarcenter.com'], ['micro center', 'microcenter.com'],
  ['musician s friend', 'musiciansfriend.com'], ['adorama', 'adorama.com'],
  ['rei', 'rei.com'], ['reverb', 'reverb.com'], ['sweetwater', 'sweetwater.com'],
  ['target', 'target.com'], ['the home depot', 'homedepot.com'], ['walmart', 'walmart.com'],
]);
const unknowns: Record<Exclude<ComparisonEvidence['field'], 'product_page'>, string> = {
  online_availability: 'Confirm that this exact item is available to order.',
  pickup: 'Confirm pickup and stock with the selected store.',
  delivery: 'Confirm shipping cost and arrival date for the item and destination.',
  tax: 'Use a retailer checkout quote for destination-specific tax.',
  condition: 'Confirm condition, included accessories, and any open-box terms.',
  returns: 'Check the return window, fees, and exceptions for this item.',
  warranty: 'Check warranty eligibility, term, and coverage with the seller.',
  deals: 'Check eligibility and final discounts in the retailer cart.',
};

function text(value: unknown, limit: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, limit)
    : '';
}

function normalized(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\d]+/gu)?.join(' ') ?? '';
}

function titleKey(value: string): string {
  return normalized(value)
    .replace(/\b(\d)(?:st|nd|rd|th) gen(?:eration)?\b/g, 'gen $1')
    .replace(/\bgeneration (\d)\b/g, 'gen $1')
    .replace(/\b(?:usb (?:c )?)?audio interface\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function publicLink(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 1800 || !/^https:\/\//i.test(value)
    || /[\s\\\u0000-\u001f\u007f]/u.test(value) || value.slice(8).split(/[/?#]/, 1)[0]?.includes('@')) return null;
  const url = URL.parse(value);
  if (!url || url.port || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i.test(url.hostname)
    || /(?:^|\.)(?:local|internal|localhost|invalid)$/i.test(url.hostname)) return null;
  return url;
}

function officialHost(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
}

function shoppingLink(value: unknown, seller: string, anchorMerchant: string, retailers: ReadonlyMap<string, string>): string | null {
  const url = publicLink(value);
  if (!url || typeof value !== 'string') return null;
  if (url.hostname === 'www.google.com' || url.hostname === 'google.com') {
    const shoppingSearch = url.pathname === '/search'
      && (url.searchParams.has('prds') || url.searchParams.get('udm') === '28' || url.searchParams.get('tbm') === 'shop');
    return shoppingSearch || /^\/shopping\/product\/\d+\/?$/.test(url.pathname) ? value : null;
  }
  const domain = retailers.get(normalized(seller));
  return url.pathname !== '/' && ((domain && officialHost(url, domain))
    || (seller.toLowerCase() === anchorMerchant && officialHost(url, anchorMerchant)))
    ? value : null;
}

function dollars(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^\s*(?:US\s*)?\$\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?(?:\s*USD)?\s*$/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1].replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return amount > 0 && amount <= 100_000_000 ? amount : null;
}

/**
 * The condition a listing's text states. `label` marks a title or path, whose first or last word labels the
 * unit; a snippet's first word may be about the page instead ("Demo video available"), so it is read for
 * stated conditions only.
 */
function productCondition(value: string, label = true): ComparisonOption['condition'] {
  if (openBox.test(value) || (label && demoLabel(value))) return 'open_box';
  if (/\b(?:refurbished|renewed|reconditioned)\b/i.test(value)) return 'refurbished';
  // Ignore the verb in "can be used with" without losing a separate "Used" label.
  const labels = value.replace(/\b(?:be|when|never)\s+used\b/gi, ' ');
  if (/\b(?:used|pre[- ]?owned|second[- ]?hand|like[- ]new)\b/i.test(labels)) return 'used';
  if (/\b(?:brand[- ]new|new in box|new condition)\b|(?:\s[-–—|:]\s*new|\(new\))$/i.test(value)) return 'new';
  return 'unspecified';
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function category(productName: string): string {
  const search = catalogSearch(productName);
  if (search) return search.category;
  if (/\b(?:scarlett|audio interface)\b/i.test(productName)) return 'USB audio interface';
  return normalized(productName).split(' ').slice(0, 5).join(' ');
}

function related(title: string, productName: string): boolean {
  const search = catalogSearch(productName);
  if (search) return modelRelation(title, search.model) !== null;
  const words = normalized(title);
  if (/\b(?:adapter|bag|bracket|case|cover|mount|replacement|repair|skin|stand|sticker)\b/.test(words)) return false;
  if (/audio interface/i.test(category(productName))) {
    const mainItem = normalized(title.split(/\b(?:for|with|includes?|including|plus)\b|[+&]/i, 1)[0]!);
    return !/\b(?:cables?|power suppl(?:y|ies)|manuals?|pdf|user guides?)\b/.test(mainItem)
      && /\baudio interface\b|\bscarlett (?:solo|2i2|4i4|8i6|16i16|18i20)\b/.test(mainItem);
  }
  const anchor = new Set(titleKey(productName).split(' ').filter(word => word.length > 2));
  const overlap = new Set(words.split(' ').filter(word => anchor.has(word)));
  return overlap.size >= 2 && overlap.size * 2 >= anchor.size;
}

// A related title can still name another model, such as a Nikon body on a Sony card or a Scarlett Solo on a 2i2 card.
function sameModel(title: string, productName: string): boolean {
  const search = catalogSearch(productName);
  if (search) return modelRelation(title, search.model) === 'matching_title';
  const model = normalized(productName).match(/\bscarlett (?:solo|\d+i\d+)\b/)?.[0];
  if (!model) return titleKey(title) === titleKey(productName);
  if (!normalized(title).includes(model)) return false;
  return !mixedModels(`${productName} ${title}`);
}

const leadBudget = /\b(?:under|below|up to|no more than|max(?:imum)?(?: of)?|budget(?: is| of)?:?)\s*(\$\s*)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(?![\p{L}\d%]|[.,]\d)/giu;
const trailingBudget = /(\$)\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s*(?:max(?:imum)?|or less)\b/giu;
const measure = /^\s*(?:[-–]\s*)?(?:lbs?|pounds?|oz|kg|g|in(?!\s+total\b)|inch(?:es)?|ft|feet|mm|cm|m|gb|tb|mb|ch|channels?|inputs?|outputs?|hz|khz|w|watts?|v|volts?|db|ms|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|(?:(?:business|working)\s+)?days?|wks?|weeks?|months?|years?)\b/i;

// A number without a dollar sign is read as money only when nothing after it names a unit,
// and only up to four digits so that a ZIP code is not taken for a budget.
function budget(prompt: string): number | null {
  const candidates = [...prompt.matchAll(leadBudget), ...prompt.matchAll(trailingBudget)]
    .sort((a, b) => a.index - b.index);
  const found = candidates.find(match => match[1])
    ?? candidates.find(match => !/^\d{5,}$/.test(match[2]) && !measure.test(prompt.slice(match.index + match[0].length)));
  return found ? dollars(`$${found[2]}${found[3] ?? ''}`) : null;
}

// A shopper can request "new" even though the same word in a model name proves nothing.
const promptConditions: Record<string, ComparisonOption['condition']> = {
  'open box': 'open_box',
  refurbished: 'refurbished', renewed: 'refurbished', reconditioned: 'refurbished',
  used: 'used', preowned: 'used', 'pre owned': 'used', secondhand: 'used', 'second hand': 'used', 'like new': 'used',
  'brand new': 'new', 'new in box': 'new', 'new condition': 'new', new: 'new',
};
const conditionTerm = String.raw`\b(?:${Object.keys(promptConditions).join('|').replaceAll(' ', '[- ]')})\b`;
const conditionTerms = new RegExp(conditionTerm, 'gi');

function requestedCondition(term: string) {
  return promptConditions[term.toLowerCase().replaceAll('-', ' ')];
}

const conditionNoun = String.raw`(?:units?|items?|listings?|options?)`;
const conditionItem = String.raw`${conditionTerm}(?:\s+${conditionNoun}\b)?`;
const conditionList = String.raw`${conditionItem}(?:\s*(?:,\s*(?:(?:or|and)\s+)?|\b(?:or|and)\s+)${conditionItem})*`;
const onlyConditions = new RegExp(String.raw`\bonly\s+(${conditionList})|(${conditionList})\s+only\b(?!\s+if\b)`, 'gi');
const acceptedCondition = new RegExp(String.raw`^(?:(?:or|and)\s+)*(?:${conditionNoun}\s+)?(?:(?:is|are|would be)\s+)?(?:only(?!\s+if\b)|fine|ok(?:ay)?|acceptable|preferred|works?)\b`, 'i');

function preferences(input: ComparisonRequest) {
  const prompt = text(input.prompt, 600);
  const budgetCents = budget(prompt);
  const required = new Set<ComparisonOption['condition']>(
    [...prompt.matchAll(onlyConditions)].flatMap(match => ((match[1] ?? match[2]).match(conditionTerms) ?? []).map(requestedCondition)),
  );
  const excluded = new Set<ComparisonOption['condition']>();
  const preferred = new Map<ComparisonOption['condition'], string>();
  let excludedEnd = -1;
  for (const match of prompt.matchAll(conditionTerms)) {
    const kind = requestedCondition(match[0]);
    const before = prompt.slice(0, match.index).split(/[.;!?,]|\bbut\b|\band\s+(?=only\b)/i).at(-1)!;
    const end = match.index + match[0].length;
    const separator = prompt.slice(excludedEnd, match.index).trim();
    const listContinues = excludedEnd >= 0 && /^(?:,|,?\s*(?:or|and))$/i.test(separator);
    // An affirmative predicate or an explicit requirement can start a new request after an exclusion.
    const predicate = prompt.slice(end).split(/[.;!?,]|\bbut\b/i, 1)[0]!.replace(conditionTerms, '').trim();
    const accepted = acceptedCondition.test(predicate);
    if (/\b(?:no(?! more than)|not|without|avoid|don[’']?t want|do not want|nothing|never)\b(?:\s+\S+){0,3}\s*$/i.test(before)
      || (listContinues && !accepted)) {
      excluded.add(kind);
      excludedEnd = end;
    } else if (kind !== 'new') {
      preferred.set(kind, kind === 'open_box' ? 'open box' : match[0]);
    }
  }
  function accepts(priceCents: number | null, kind: ComparisonOption['condition']): boolean {
    return (priceCents === null || budgetCents === null || priceCents <= budgetCents)
      && (!required.size || required.has(kind)) && !excluded.has(kind);
  }
  // Retailer product pages rarely say "new" in the title. When the shopper requires new items, a page that
  // states no condition can still be linked, but its condition stays unconfirmed and it never sets a price.
  function unconfirmedNew(kind: ComparisonOption['condition']): boolean {
    return kind === 'unspecified' && required.has('new') && !excluded.has('new');
  }
  for (const kind of excluded) preferred.delete(kind);
  const labels = [...required].filter(kind => !excluded.has(kind)).map(kind => kind.replace('_', ' '));
  const condition = required.size
    ? (labels.length > 1 ? `(${labels.join(' OR ')})` : labels[0] ?? '')
    : preferred.get('open_box') ?? preferred.values().next().value ?? '';
  const policy = /\b(?:warranty|protection)\b/i.test(prompt) ? 'warranty returns shipping policy'
    : /\b(?:sale|deals?|discount)\b/i.test(prompt) ? 'deals discounts shipping policy' : 'shipping returns warranty policy';
  return { budgetCents, condition, accepts, unconfirmedNew, policy, zip: /^\d{5}$/.test(input.zip ?? '') ? input.zip : undefined };
}

function optionsFrom(rows: unknown[], card: Card, observedAt: string, accepts: ReturnType<typeof preferences>['accepts'],
  retailers: ReadonlyMap<string, string>): ComparisonOption[] {
  const offers = new Map<string, ComparisonOption>();
  const anchor = titleKey(card.productName);
  const model = catalogSearch(card.productName)?.model;
  for (const row of rows) {
    if (!object(row) || typeof row.title !== 'string' || row.title.length > LISTING_TEXT_LIMIT
      || (typeof row.snippet === 'string' && row.snippet.length > LISTING_TEXT_LIMIT)) continue;
    const title = text(row.title, LISTING_TEXT_LIMIT);
    const snippet = text(row.snippet, LISTING_TEXT_LIMIT);
    const merchant = text(row.source, 85);
    const priceCents = dollars(row.price);
    const url = shoppingLink(row.link, merchant, card.merchant, retailers);
    const condition = productCondition(title);
    if (!title || !merchant || !priceCents || !url || !accepts(priceCents, condition)) continue;
    const path = new URL(url).pathname;
    if (rentalOrGreyMarket(title, path, snippet) || hasQualifiedPurchaseTerms(title, snippet)
      || (model && conflictingDetails(title, path))) continue;
    const snippetCondition = productCondition(snippet, false);
    if (snippetCondition !== 'unspecified' && snippetCondition !== condition) continue;
    const name = titleKey(title);
    const relation = model ? modelRelation(title, model) : name === anchor && name ? 'matching_title' : 'alternative';
    if (!relation) continue;
    if (relation === 'alternative' && !related(title, card.productName)) continue;
    const fingerprint = JSON.stringify([name, normalized(merchant), priceCents]);
    const existing = offers.get(fingerprint);
    if (existing && (!existing.url.includes('google.com/') || url.includes('google.com/'))) continue;
    offers.set(fingerprint, {
      id: createHash('sha256').update(fingerprint).digest('hex').slice(0, 20),
      title: title.slice(0, 180), merchant, priceCents, currency: 'USD', url, relation, condition, observedAt,
    });
  }
  const items = [...offers.values()];
  const result: ComparisonOption[] = [];
  for (const relation of ['matching_title', 'alternative'] as const) {
    const merchants = new Map<string, number>();
    let count = 0;
    for (const item of items) {
      if (item.relation !== relation) continue;
      const key = normalized(item.merchant);
      const used = merchants.get(key) ?? 0;
      if (used >= 2) continue;
      merchants.set(key, used + 1);
      result.push(item);
      if (++count === 4) break;
    }
  }
  return result;
}

type MerchantScope = { domain: string; options: ComparisonOption[] };

function merchantScopes(card: Card, options: ComparisonOption[], retailers: ReadonlyMap<string, string>,
  pages: ReadonlyMap<string, ComparisonEvidence> = new Map()): MerchantScope[] {
  const scopes = new Map<string, MerchantScope>();
  const primary = publicLink(card.retailerUrl);
  if (primary && officialHost(primary, card.merchant)) {
    scopes.set(card.merchant, { domain: card.merchant, options: [] });
  }
  const limit = scopes.size + 2;
  for (const option of options) {
    const domain = retailers.get(normalized(option.merchant))
      ?? (option.merchant.toLowerCase() === card.merchant ? card.merchant : undefined);
    if (!domain || publicLink(`https://${domain}/`)?.hostname !== domain || (!scopes.has(domain) && scopes.size >= limit)) continue;
    const scope = scopes.get(domain) ?? { domain, options: [] };
    scope.options.push(option);
    scopes.set(domain, scope);
  }
  for (const domain of pages.keys()) {
    if (scopes.size >= limit) break;
    if (!scopes.has(domain)) scopes.set(domain, { domain, options: [] });
  }
  return [...scopes.values()];
}

// The same words the prompt matcher knows, as they appear once a title is normalized.
const titleLabel = Object.keys(promptConditions).join('|');
const conditionLabel = new RegExp(`^(?:${titleLabel}) | (?:${titleLabel})$`, 'g');

function itemTitle(value: string, condition: ComparisonOption['condition']): string {
  const name = titleKey(value);
  return condition === 'unspecified' ? name : name.replace(conditionLabel, '').trim();
}

function retailerPageTitle(value: string, domain: string): string {
  const parts = value.split(/\s+[|–—-]\s+/);
  const suffix = normalized(parts.at(-1)!).replaceAll(' ', '');
  return parts.length > 1 && suffix === domain.split('.')[0] ? parts.slice(0, -1).join(' - ') : value;
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december'];
// An end phrase followed by a full date with a four-digit year: MM/DD/YYYY (US order), YYYY-MM-DD or "Month D, YYYY".
const endDate = new RegExp(String.raw`\b(?:ends?|ended|expires?|expired|valid (?:through|thru|until)|through|thru)\s+(?:on\s+)?`
  + String.raw`(?:(\d{1,2})/(\d{1,2})/(\d{4})|(\d{4})-(\d{2})-(\d{2})|(${monthNames.join('|')})\s+(\d{1,2}),?\s+(\d{4}))\b`, 'gi');

function passedEndDate(excerpt: string, nowMs: number): boolean {
  const today = Math.floor(nowMs / 86_400_000) * 86_400_000;
  for (const match of excerpt.matchAll(endDate)) {
    const [year, month, day] = match[3] ? [match[3], match[1], match[2]]
      : match[4] ? [match[4], match[5], match[6]]
      : [match[9], String(monthNames.indexOf(match[7]!.toLowerCase()) + 1), match[8]];
    const date = Date.UTC(Number(year), Number(month) - 1, Number(day));
    const parsed = new Date(date);
    if (parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) continue;
    // More than one full day in the past, so no shopper time zone can still be on that date.
    if (date < today - 86_400_000) return true;
  }
  return false;
}

const returnWords = /\b(?:return|refund|exchange)(?:s|ed)?\b/;
const offerNoun = String.raw`\b(?:coupons?|promo codes?|discounts?|clearance|special offers?)\b`;
// Up to three words between the verb and the offer noun; a decimal amount such as 20.00 is one word.
const offerAction = new RegExp(String.raw`\b(?:use|apply|redeem|claim|get|receive|enjoy|take|save)(?: (?:\d+(?:\.\d+)?|\w+)){0,3} ${offerNoun}`);
const offerStatus = new RegExp(String.raw`${offerNoun} (?:(?:is|are|now) )*(?:available|offered|active|valid)\b`);

function affirmativeOffer(excerpt: string, nowMs: number): boolean {
  if (passedEndDate(excerpt, nowMs)) return false;
  // Keep the sentence terminator for questions and keep decimal percentages with their qualifiers.
  const sentences = excerpt.split(/(?<=[!?;])|(?<=\.)(?!\d)/);
  return sentences.some((sentence, index) => {
    if (sentence.endsWith('?')) return false;
    // An adjacent notice can withdraw the preceding offer without invalidating a later one.
    if (/^\s*(?:(?:this|that|the) )?(?:offer|deal|coupon|discount|promotion|promo code|it) (?:(?:has|is|now|already) )*expired\b/i.test(sentences[index + 1] ?? '')) return false;
    const words = sentence.toLowerCase().replace(/[^\p{L}\d%.]+/gu, ' ').trim();
    if (returnWords.test(words) || /\b(?:no|not|never|without|cannot|(?:can|couldn|didn|doesn|don|isn|aren|won|wasn|weren|wouldn) t|except|unavailable|unable|fail(?:s|ed)?|ineligible|exclu(?:des?|ded|ding|sions?)|expired)\b/.test(words)) return false;
    return /\b\d+(?:\.\d+)? *% *(?:off|discount)\b/.test(words) || offerAction.test(words) || offerStatus.test(words);
  });
}

function evidenceFor(scope: MerchantScope, rows: unknown[], nowMs: number): ComparisonEvidence[] {
  const policy = new Map<ComparisonEvidence['field'], ComparisonEvidence>();
  for (const row of rows) {
    if (!object(row)) continue;
    const url = publicLink(row.link);
    const title = retailerPageTitle(text(row.title, 200), scope.domain);
    const excerpt = text(row.snippet, 500);
    if (!url || !officialHost(url, scope.domain) || !excerpt || !title) continue;
    const surface = normalized(`${url.pathname} ${title}`);
    if (/\b(?:privacy|cookies?)\b/.test(surface) || excerpt.split('·').length > 3) continue;
    const terms = normalized(excerpt);
    const condition = productCondition(title);
    const name = itemTitle(title, condition);
    const isItem = name !== '' && scope.options.some(option => {
      if (name !== itemTitle(option.title, option.condition)) return false;
      const listingUrl = new URL(option.url);
      // When Shopping points to the retailer, the URL can select a configuration even if the title does not.
      if (officialHost(listingUrl, scope.domain)) {
        return url.href === listingUrl.href
          && (condition === option.condition || condition === 'unspecified' || option.condition === 'unspecified');
      }
      return condition === option.condition;
    });
    const heading = normalized(title);
    const isPolicy = /^(?:(?:our|customer|store|in store|order|domestic|online|curbside|sales) )*(?:polic(?:y|ies)|returns?|refunds?|exchanges?|shipping|delivery|pickup|warranty|help|faq|support|terms|tax)\b/.test(heading);
    const isPromotion = /^(?:(?:current|online|store|weekly|exclusive) )?(?:deals?|promotions?|coupons?|discounts?|clearance|special offers?)(?: (?:and|deals?|promotions?|coupons?|discounts?|offers?|terms|policy))*$/.test(heading);
    if (!isItem && (condition !== 'unspecified' || (!isPolicy && !isPromotion))) continue;
    const returnsContext = returnWords.test(surface);
    function add(field: ComparisonEvidence['field'], available: boolean, copy: string): void {
      if (available && !policy.has(field)) {
        policy.set(field, { merchant: scope.domain, field, status: 'published', text: copy, url: url!.href });
      }
    }
    add('returns', returnsContext && returnWords.test(terms),
      'The retailer publishes return terms. Check the item-specific window, fees, and exceptions.');
    add('warranty', /\bwarranty\b/.test(surface) && /\b(?:warranty|coverage|guarantee)\b/.test(terms),
      'The retailer publishes warranty information. Confirm product and seller eligibility.');
    add('tax', /\b(?:sales tax|taxes? at checkout|applicable taxes)\b/.test(terms) && !/\b(?:import|customs|canada)\b/.test(terms),
      'The retailer discusses sales tax. Obtain a destination-specific checkout quote.');
    add('deals', !returnsContext && (isPromotion || isItem) && affirmativeOffer(excerpt, nowMs),
      'The retailer advertises offer terms. Verify eligibility and the final price in the cart.');
    add('online_availability', isItem && /\b(?:in stock|out of stock|available to order|sold out)\b/.test(terms),
      'An indexed item page mentions availability. Confirm current online stock on that page.');
    add('condition', isItem && condition !== 'unspecified',
      'The retailer item title specifies a condition. Confirm the variant and included items on the product page.');
    add('pickup', !returnsContext && /\b(?:store pickup|curbside pickup|pick up at)\b/.test(terms)
      && /\b(?:available|eligible|pick up at|ready|select|offered)\b/.test(terms),
    'The retailer describes pickup. Store-specific inventory and timing need confirmation.');
    add('delivery', !returnsContext && /\b(?:domestic shipping|free shipping|shipping rates?|delivery options?|ships? within)\b/.test(terms)
      && !/\b(?:return shipping|shipping on (?:your |a )?return|ship it back)\b/.test(terms),
    'The retailer describes shipping terms. Confirm the cost and arrival date for the destination.');
  }
  return (Object.keys(unknowns) as (keyof typeof unknowns)[]).map(field => policy.get(field)
    ?? { merchant: scope.domain, field, status: 'needs_confirmation', text: unknowns[field], url: null });
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Comparison provider unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const blocks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > RESPONSE_LIMIT) throw new Error('Comparison response too large');
      blocks.push(decoder.decode(value, { stream: true }));
    }
    blocks.push(decoder.decode());
    return JSON.parse(blocks.join('')) as unknown;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export const fixtureComparison: ComparisonAdapter = async (card, input) => {
  const observedAt = '2026-01-01T00:00:00.000Z';
  const profile = catalogSearch(card.productName);
  const options: ComparisonOption[] = [
    { id: 'example-matching', title: card.productName, merchant: 'example.com', priceCents: profile ? 240000 : 14900, currency: 'USD',
      url: 'https://example.com/sample-listing', relation: 'matching_title', condition: 'unspecified', observedAt },
    { id: 'example-alternative', title: `Example alternative: ${category(card.productName)}`, merchant: 'example.org',
      priceCents: profile ? 189900 : 9900, currency: 'USD', url: 'https://example.org/sample-alternative', relation: 'alternative',
      condition: 'open_box', observedAt },
  ];
  const { accepts } = preferences(input);
  const examples = {
    delivery: 'Example data. A sample shipping policy describes delivery options. Confirm a real price and date at checkout.',
    returns: 'Example data. A sample return policy shows where conditions and fees would appear.',
  };
  const evidence: ComparisonEvidence[] = (Object.keys(unknowns) as (keyof typeof unknowns)[]).map(field =>
    field === 'delivery' || field === 'returns'
      ? { merchant: 'example.com', field, status: 'published', text: examples[field], url: `https://example.com/sample-${field}` }
      : { merchant: 'example.com', field, status: 'needs_confirmation', text: unknowns[field], url: null });
  return {
    mode: 'fixture', options: options.filter(option => accepts(option.priceCents, option.condition)), evidence,
    notice: 'Example data. These sample listing prices illustrate comparison. Verify real checkout totals with the retailer.',
  };
};

// Keep search results separate from structured Shopping rows. In particular,
// never consume provider-supplied merchant, price or link fields here.
function productResults(rows: unknown[], card: Card, intent: ReturnType<typeof preferences>,
  retailers: ReadonlyMap<string, string>) {
  const pages = new Map<string, ComparisonEvidence>();
  type Observation = { title: string; source: string; link: string; path: string; price?: string; snippet: string;
    condition: ComparisonOption['condition']; snippetCondition: ComparisonOption['condition']; eligible: boolean; unconfirmed: boolean };
  const observations = new Map<string, Observation[]>();
  const domains = new Set([card.merchant, ...retailers.values()]);
  for (const row of rows) {
    if (!object(row) || typeof row.url !== 'string' || typeof row.title !== 'string' || row.title.length > 180
      || typeof row.snippet !== 'string' || row.snippet.length > LISTING_TEXT_LIMIT) continue;
    const url = publicLink(row.url);
    if (!url) continue;
    const domain = url.hostname.replace(/^(?:www|us)\./, '');
    if (!domains.has(domain) || !directProduct(url, card.retailerUrl)) continue;
    const title = retailerPageTitle(text(row.title, 180), domain);
    const path = url.pathname.replaceAll('_', '-');
    const matches = standalone(title, path) && related(title, card.productName) && !conflictingDetails(title, path);
    const condition = productCondition(title);
    const pathCondition = /(?:^|[-/])demo(?=$|[-/.])/i.test(path) ? 'open_box' : productCondition(path);
    const snippetCondition = productCondition(row.snippet, false);
    const accepted = intent.accepts(null, condition);
    const unconfirmed = !accepted && intent.unconfirmedNew(condition);
    const eligible = matches && (accepted || unconfirmed)
      && (pathCondition === 'unspecified' || pathCondition === condition)
      && (snippetCondition === 'unspecified' || intent.accepts(null, snippetCondition));
    // A snippet that calls the unit a rental or grey-market item leaves an unpriced link.
    const price = matches && !conflictingDetails(title, row.snippet) && !rentalOrGreyMarket(row.snippet)
      && (snippetCondition === 'unspecified' || snippetCondition === condition)
      ? snippetPrice(title, path, row.snippet) : undefined;
    const item = { title, source: domain, link: row.url, path, price, snippet: row.snippet,
      condition, snippetCondition, eligible, unconfirmed };
    const group = observations.get(url.href);
    if (group) group.push(item);
    else observations.set(url.href, [item]);
  }

  const listings: Observation[] = [];
  for (const group of observations.values()) {
    const item = group.find(row => row.eligible);
    if (!item) continue;
    // Compare all observations for this URL, including those excluded by the shopper's condition.
    const conflict = group.some(other => other.title !== item.title || other.condition !== item.condition
      || (other.snippetCondition !== 'unspecified' && other.snippetCondition !== item.condition)
      || dollars(other.price) !== dollars(item.price));
    if (!conflict && !item.unconfirmed && dollars(item.price)) {
      listings.push(item);
      continue;
    }
    // The product page stands for the card's own item, so another model never fills it.
    if (pages.has(item.source) || !sameModel(item.title, card.productName)
      || mixedModels(`${card.productName} ${item.title} ${item.path}`)) continue;
    const check = 'Check the exact configuration and current price on the retailer’s page.';
    const note = conflict ? `Search results conflict for this page. ${check}`
      : item.unconfirmed ? `The page title states no condition. Confirm it is new. ${check}` : check;
    pages.set(item.source, {
      merchant: item.source, field: 'product_page', status: 'published', url: item.link, text: `${item.title}. ${note}`,
    });
  }
  return { listings, pages };
}

export function createLiveComparison(
  key: string, {
    provider = 'perplexity', fetch: fetchProvider = globalThis.fetch, now = Date.now, retailers: sellers = retailerDomains,
  }: { provider?: 'perplexity' | 'serper'; fetch?: typeof fetch; now?: () => number; retailers?: ReadonlyMap<string, string> } = {},
): ComparisonAdapter {
  const credential = key.trim();
  const perplexity = provider === 'perplexity';
  const retailers = perplexity ? new Map([...sellers.values()].map(domain => [normalized(domain), domain])) : sellers;
  return async (card, input) => {
    if (!credential) {
      const evidence = merchantScopes(card, [], retailers).flatMap(scope => evidenceFor(scope, [], now()));
      return { mode: 'live', options: [], evidence, notice: 'Live comparison is unavailable.' };
    }
    const intent = preferences(input);
    const product = text(card.productName, 120).replace(/[^\p{L}\d-]+/gu, ' ').trim();
    const price = intent.budgetCents === null ? '' : ` under $${(intent.budgetCents / 100).toFixed(2)}`;
    const profile = catalogSearch(card.productName);
    const exact = [product, profile?.kind === 'camera' ? 'body only' : '', intent.condition].filter(Boolean).join(' ');
    const alternatives = [category(card.productName), intent.condition].filter(Boolean).join(' ') + price;
    const policy = intent.zip ? `${intent.policy} store pickup ${intent.zip}` : intent.policy;
    const signal = AbortSignal.timeout(TIMEOUT_MS);

    async function query(q: string, kind: 'shopping' | 'organic', deadline: AbortSignal): Promise<unknown[]> {
      const endpoint = perplexity ? perplexitySearch : kind === 'shopping' ? SHOPPING : SEARCH;
      const response = await fetchProvider(endpoint, {
        method: 'POST', redirect: 'error', signal: deadline,
        headers: perplexity ? { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` }
          : { 'Content-Type': 'application/json', 'X-API-KEY': credential },
        body: JSON.stringify(perplexity ? { query: q, country: 'US', max_results: 12 } : { q, gl: 'us', hl: 'en', num: 12 }),
      });
      const data = await boundedJson(response);
      const field = perplexity ? 'results' : kind;
      if (!object(data) || data.error != null || !Array.isArray(data[field])) throw new Error('Invalid comparison response');
      const rows: unknown[] = data[field].slice(0, perplexity ? 12 : 24);
      if (!perplexity || kind === 'shopping') return rows;
      return rows.filter(object).map(({ title, snippet, url }) => ({ title, snippet, link: url }));
    }

    const shoppingSignal = AbortSignal.any([signal, AbortSignal.timeout(SHOPPING_TIME_MS)]);
    const searches = [...new Set([exact, alternatives])].filter(Boolean)
      .map(q => query(perplexity ? `${q} price USD buy ${profile?.sites ?? productSites}` : q, 'shopping', shoppingSignal));
    const shopping = await Promise.allSettled(searches);
    const found = shopping.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    const products = perplexity ? productResults(found, card, intent, retailers) : undefined;
    const options = optionsFrom(products?.listings ?? found, card, new Date(now()).toISOString(), intent.accepts, retailers);
    const scopes = merchantScopes(card, options, retailers, products?.pages);
    const sites = scopes.map(scope => `site:${scope.domain}`);
    const scopeQuery = sites.length === 1 ? sites[0] : `(${sites.join(' OR ')})`;
    const [research] = scopes.length
      ? await Promise.allSettled([query(`${scopeQuery} ${policy}`, 'organic', signal)]) : [];
    if (shopping.every(result => result.status === 'rejected') && research?.status !== 'fulfilled') {
      throw new Error('Comparison provider unavailable');
    }
    const sources = research?.status === 'fulfilled' ? research.value : [];
    const evidenceRows = products ? [...sources, ...products.listings] : sources;
    const evidence = scopes.flatMap(scope => {
      const page = products?.pages.get(scope.domain);
      const facts = evidenceFor(scope, evidenceRows, now());
      return page ? [page, ...facts] : facts;
    });
    let notice = (perplexity ? 'Prices from Perplexity Search snippets may be outdated.' : 'Google Shopping listing prices can change.')
      + ' Confirm exact configuration, inventory, shipping, tax, and final checkout total with the retailer.';
    if (!options.length) notice = evidence.some(row => row.field === 'product_page')
      ? 'Perplexity Search found product pages. Check prices and availability directly with each seller.'
      : `No usable live listings were found. ${notice}`;
    if (shopping.some(result => result.status === 'rejected') || research?.status === 'rejected') {
      notice = `Some live sources were unavailable. ${notice}`;
    }
    return { mode: 'live', options, evidence, notice };
  };
}
