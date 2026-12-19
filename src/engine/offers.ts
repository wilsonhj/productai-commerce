import { products } from '../cards.ts';
// Offer leads: one shopping search for the case item, with seller hints for supported markets.
// A lead says where to look. Its price is what a search listing showed, never a confirmed price,
// and it says nothing about stock, tax or fees.
import { catalogSearch, conflictingDetails, modelRelation, saleIssue } from '../models.ts';
import { webAmounts } from './web-amounts.ts';
import { demoLabel, openBox } from '../condition-labels.ts';
import { hasQualifiedPurchaseTerms, isTablePrice, withoutMemberShipping } from '../price-context.ts';
import type { Condition } from './case.ts';

export type OfferQuery = { text: string; partNumber?: string; country: string; currency: string };
export type OfferLead = {
  seller: string;
  // The seller's own host, or null when the listing links to the search provider instead.
  domain: string | null;
  title: string; url: string;
  // A plain amount in the case currency, or null. "From", monthly and other-currency prices are not kept.
  priceCents: number | null;
  condition: Condition;
  // Whether the listing title names the case's part number. Without it the item is not identified.
  namesPartNumber: boolean;
};
export class OfferError extends Error {
  code: 'access' | 'rate_limited' | 'limit_reached' | 'unavailable';
  retryAfterSeconds?: number;
  constructor(code: OfferError['code'], retryAfterSeconds?: number) { super(code); this.code = code; this.retryAfterSeconds = retryAfterSeconds; }
}
export type OfferSource = { find(query: OfferQuery): Promise<OfferLead[]> };

const endpoint = 'https://google.serper.dev/shopping';
const responseLimit = 512 * 1024;
const listingTextLimit = 8192;
// The countries searched, each once: its currency, the symbol its prices carry and the name Tavily knows it by.
// A "$" says dollars, not whose. The currency of a listing is taken from the country it was searched or
// published in, and a price is kept only when that is the case currency. Any other pairing keeps no price.
type Market = { currency: string; symbol: string; tavilyName: string };
const dollar = (currency: string, tavilyName: string): Market => ({ currency, symbol: '$', tavilyName });
const euro = (tavilyName: string): Market => ({ currency: 'EUR', symbol: '€', tavilyName });
const markets: Record<string, Market> = {
  US: dollar('USD', 'united states'), CA: dollar('CAD', 'canada'), MX: dollar('MXN', 'mexico'),
  AU: dollar('AUD', 'australia'), NZ: dollar('NZD', 'new zealand'), SG: dollar('SGD', 'singapore'), HK: dollar('HKD', 'hong kong'),
  GB: { currency: 'GBP', symbol: '£', tavilyName: 'united kingdom' },
  AT: euro('austria'), BE: euro('belgium'), DE: euro('germany'), ES: euro('spain'), FI: euro('finland'), FR: euro('france'),
  GR: euro('greece'), IE: euro('ireland'), IT: euro('italy'), LU: euro('luxembourg'), NL: euro('netherlands'), PT: euro('portugal'),
};
/** The symbol a price must carry to be kept for this country and case currency, or null when none can be. */
function expectedSymbol(country: string, currency: string): string | null {
  const market = markets[country.toUpperCase()];
  return market?.currency === currency ? market.symbol : null;
}
const unavailable = () => new OfferError('unavailable');

/**
 * One search request: a JSON POST with no redirects, under a deadline. Returns the parsed body, or throws an
 * OfferError: access for a refused key, limit_reached for a used-up plan, rate_limited with the wait, else unavailable.
 */
async function postJson(fetchProvider: typeof fetch, url: string, headers: Record<string, string>, body: object,
  timeoutMs: number, limitStatuses: number[] = []): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchProvider(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) throw new OfferError('access');
    if (limitStatuses.includes(response.status)) throw new OfferError('limit_reached');
    if (response.status === 429) {
      const wait = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
      throw new OfferError('rate_limited', Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : undefined);
    }
    throw unavailable();
  }
  try {
    const text = await response.text();
    if (text.length > responseLimit) throw unavailable();
    return JSON.parse(text);
  } catch {
    throw unavailable();
  }
}

function clean(value: unknown, limit: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/gu, ' ').replace(/<[^>]*>/g, '').replace(/\s+/gu,
      (space, at, text) => /^[\u00a0\u202f]$/.test(space) && /\d/.test(text[at - 1]) && /\d/.test(text[at + 1]) ? space : ' ').trim().slice(0, limit)
    : '';
}
const alphanumeric = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Whether a text names a part number, standing whole: no letter or digit may run on at either end, so
 * ESP-900XL does not match inside ESP-900XL2. A long one may be punctuated differently inside
 * (MJ2W4LL/A as mj2w4lla or ESP 900XL); a short one must appear as written or run together.
 */
function namesPart(text: string, partNumber: string | undefined): boolean {
  const wanted = partNumber ? alphanumeric(partNumber) : '';
  if (!wanted) return false;
  if (wanted.length >= 4) {
    // One optional separator between characters: a space, dot, slash, hyphen or underscore.
    const spelled = [...wanted].join('[\\s./_-]?');
    return new RegExp(`(?:^|[^a-z0-9])${spelled}(?:[^a-z0-9]|$)`).test(text.toLowerCase());
  }
  // As written (A-1) or run together (A1), with no letter or digit on either side.
  const written = partNumber!.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [written, wanted].some(form => new RegExp(`(?:^|[^a-z0-9])${form}(?:[^a-z0-9]|$)`).test(text.toLowerCase()));
}

function publicLink(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 1800 || !/^https:\/\//i.test(value)
    || /[\s\\\u0000-\u001f\u007f]/u.test(value) || value.slice(8).split(/[/?#]/, 1)[0]?.includes('@')) return null;
  const url = URL.parse(value);
  if (!url || url.port || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i.test(url.hostname)
    || /(?:^|\.)(?:local|internal|localhost|invalid)$/i.test(url.hostname)) return null;
  return url;
}

/** Cents from an amount's whole part (with or without comma groups) and its decimals, or null outside 1 cent to 1 million. */
function plainCents(whole: string, fraction: string | undefined): number | null {
  const cents = Number(whole.replaceAll(',', '')) * 100 + Number((fraction ?? '').padEnd(2, '0'));
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

/** A listing's price field, when the whole field is one amount with the expected symbol. */
function priceIn(value: unknown, symbol: string | null): number | null {
  if (typeof value !== 'string' || !symbol) return null;
  const match = /^\s*([$£€])\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?\s*$/.exec(value);
  return match && match[1] === symbol ? plainCents(match[2], match[3]) : null;
}

// A condition is read only from words that state it. A title that says nothing is unspecified, never new.
function conditionIn(title: string): Condition {
  if (openBox.test(title) || demoLabel(title)) return 'open_box';
  if (/\b(?:refurbished|renewed|reconditioned)\b/i.test(title)) return 'refurbished';
  if (/\b(?:pre[- ]?owned|second[- ]?hand|like[- ]new)\b|(?:[-–—|:(]\s*used\b)|^used\b/i.test(title)) return 'used';
  if (/\b(?:brand[- ]new|new in box)\b/i.test(title)) return 'new';
  return 'unspecified';
}

export function createShoppingOfferSource(
  apiKey: string | undefined,
  { fetch: fetchProvider = globalThis.fetch, timeoutMs = 8000 }: { fetch?: typeof fetch; timeoutMs?: number } = {},
): OfferSource {
  const credential = apiKey?.trim();
  return {
    async find({ text, partNumber, country, currency }) {
      if (!credential) throw new OfferError('access');
      // The country localises listings and prices. No postal code is ever sent.
      const data = await postJson(fetchProvider, endpoint, { 'X-API-KEY': credential },
        { q: text, gl: /^[a-z]{2}$/i.test(country) ? country.toLowerCase() : 'us', hl: 'en', num: 20 }, timeoutMs);
      if (typeof data !== 'object' || data === null || (data as { error?: unknown }).error != null) throw unavailable();
      const rows = (data as { shopping?: unknown }).shopping;
      if (!Array.isArray(rows)) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      const perSeller = new Map<string, number>();
      const leads: OfferLead[] = [];
      for (const row of rows.slice(0, 40)) {
        if (typeof row !== 'object' || row === null) continue;
        const { title: rawTitle, source, price, link, snippet: rawSnippet } = row as Record<string, unknown>;
        if (typeof rawTitle !== 'string' || rawTitle.length > listingTextLimit) continue;
        const title = clean(rawTitle, listingTextLimit), seller = clean(source, 85);
        const snippet = clean(rawSnippet, listingTextLimit);
        const url = publicLink(link);
        if (!title || !seller || !url) continue;
        if (saleIssue(country, title, url.pathname)) continue;
        // A shopping search matches loosely: with a part number to go on, a listing that never names it is something else.
        const names = namesPart(title, partNumber);
        if (wanted && !names) continue;
        const key = seller.toLowerCase();
        const kept = perSeller.get(key) ?? 0;
        if (kept >= 2) continue;
        perSeller.set(key, kept + 1);
        const host = url.hostname.toLowerCase();
        const condition = conditionIn(title);
        const snippetCondition = conditionIn(snippet);
        const holdPrice = (typeof rawSnippet === 'string' && rawSnippet.length > listingTextLimit)
          || saleIssue(country, snippet) || hasQualifiedPurchaseTerms(title, snippet)
          || (snippetCondition !== 'unspecified' && snippetCondition !== condition);
        leads.push({
          seller, title: title.slice(0, 180), url: link as string,
          domain: /(?:^|\.)google\.[a-z.]+$/.test(host) ? null : host.replace(/^www\./, ''),
          priceCents: holdPrice ? null : priceIn(price, expectedSymbol(country, currency)), condition,
          namesPartNumber: names,
        });
        if (leads.length === 8) break;
      }
      return leads;
    },
  };
}

// Pages that discuss a product rather than sell it. A heuristic: a shop can still file a product page under one of these.
const articlePath = /\/(?:price-history|blogs?|news|reviews?|articles?|guides?|forums?|community)(?:\/|$)|\/20\d{2}\/\d{1,2}\//i;

/**
 * The country a page is published for, read from a country domain. Generic domains and .io are
 * taken as the United States: a heuristic, since a shop elsewhere can sell from a generic domain.
 */
function pageCountry(domain: string): string {
  const tld = domain.slice(domain.lastIndexOf('.') + 1).toUpperCase();
  const code = tld === 'UK' ? 'GB' : tld;
  return code.length === 2 && code !== 'IO' ? code : 'US';
}

// A price can be qualified on either side. Do not mistake unrelated
// shipping perks, team members or a rewards club for a restricted price.
function memberPrice(before: string, after: string) {
  const words = (value: string) => value.replace(/[\s\p{Pd}]+/gu, ' ').replace(/[’']/g, '');
  // Cross a field break only for a restriction. “Shipping for members.
  // Price: …” still describes a public price.
  const left = words(before).replace(/\b(members? (?:only|exclusive))\s*[.·•|;:]\s*/gi, '$1 ');
  if (/\b(?:only )?members?(?:hip)?(?: (?:only|exclusive|sale|special|discounted|club|deals?|pays?|pric(?:e|ing)|rates?|just|for|available))*(?: (?:of|is))?\s*[:(]?\s*$/i.test(left)) return true;
  const right = words(after).replace(/^\s*[(,]?\s*/, '');
  if (/^(?:membership (?:is )?not required|members (?:get|receive) free (?:shipping|delivery))\b/i.test(right)) return false;
  return /^(?:(?:for|with|only) )?members?(?:hip)?\b/i.test(right)
    || /^\s*[.·•|;:]\s*(?:members? (?:only|exclusive)|(?:only )?for members?)\b/i.test(right);
}

// Other qualifiers describe the amount immediately following them.
const qualifiedBefore = /\b(?:from|saves?|savings?|start(?:s|ing)? at|starting price(?: of)?|as low as|up to|under|over|above|below|was|reg(?:ular(?:ly)?)?\.?|list(?: price)?|msrp|rrp|compare(?:d)? at|(?:typical|original|retail|student|education(?:al)?)(?: pric(?:e|ing))?|bundle(?: price)?|deposit|least|minimum|min\.?|spend|earn|rent(?:al)?(?: for)?|lease(?: for)?|trade[- ]in|\d+\s*[x×]|\d+\s*(?:months?|mos?\.?|weeks?|payments?)\s+(?:at|of)|(?:payments?|instal{1,2}ments?)\s+of)\s*:?\s*$/i;
const refurbished = /\b(?:refurb(?:ished)?|renewed|reconditioned)\b/i;
// Separate generic descriptions ("used on stage") from an owner, counted outings or a duration.
const count = /(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|several|a few|a couple of)/;
const owner = /(?:previous|prior|former|original|first|last)/;
const byOwner = String.raw`by (?:me|(?:the |its |${count.source} )?(?:${owner.source} )?owners?)`;
const duration = String.raw`for (?:(?:less than|more than|about|over|only|just|nearly|(?:the )?(?:past|last)) )?${count.source} (?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)`;
const priorUse = String.raw`(?:${byOwner}|on ${count.source} \w+|${duration})`;
const label = /(?! (?:by|to|with(?! (?:original )?box\b)|as(?! is\b)|on|for)\b)/;
// Apply negation and compatibility to each occurrence, both in titles and when scanning prices.
const used = new RegExp(String.raw`\b(?:(?<!\b(?:be|when|never|not)\s+)used(?: ${priorUse}|${label.source})|(?:one|single)[- ]owner|pre[- ]?owned|second[- ]?hand|like[- ]new)\b`, 'i');
const grade = /\b(?:grade[- ]?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i;
const nonNew = [openBox, refurbished, used, grade].map(pattern => pattern.source).join('|');
const otherCondition = new RegExp(nonNew, 'i');
// Directly after an amount, even “used with care” qualifies the price.
const conditionRightAfter = new RegExp(String.raw`^[\s(\[·:,–—-]*(?:used\b|${nonNew})`, 'i');

// An amount labelled new by the words just before it ("New $1,499.00", "brand new: $1,499.00"), but not "like new".
const labelledNew = /(?<!\blike[\s-]+)\b(?:brand[\s-]+)?new\s*[:,–—-]?\s*$/i;
const qualifiedAfter = /^\s*(?:off\b|monthly|\/\s*mo|per mo|a mo|mo\b|\/\s*wk|per week|weekly|down\b|back\b|credit|gift card|reward|or more|and up|\+|in savings|savings|rebate|cash ?back|trade|(?:with|when)\b[^.;]{0,24}\b(?:trade|education|student|member)|rental|for \d+\s*(?:months?|mos?\b|weeks?|payments?)|[x×]\s*\d)/i;

// Explicit currency marks around an amount: letters joined to the symbol (US$, C$) or an ISO code beside it.
const prefixCurrency: Record<string, string> = {
  US: 'USD', C: 'CAD', CA: 'CAD', CAN: 'CAD', A: 'AUD', AU: 'AUD', NZ: 'NZD', S: 'SGD', SG: 'SGD', HK: 'HKD', MX: 'MXN', MEX: 'MXN',
};
const isoCodes = 'USD|CAD|AUD|NZD|SGD|HKD|MXN|EUR|GBP';
/** The currency an amount is explicitly marked with, '?' for a mark this does not know, or null when unmarked. */
function markedCurrency(before: string, after: string): string | null {
  const joined = /([A-Za-z]{1,3})$/.exec(before)?.[1];
  const prefix = joined ? prefixCurrency[joined.toUpperCase()] ?? '?'
    : new RegExp(`\\b(${isoCodes})\\s*$`, 'i').exec(before)?.[1].toUpperCase();
  const suffix = new RegExp(`^\\s*(${isoCodes})\\b`, 'i').exec(after)?.[1].toUpperCase();
  if (prefix && suffix && prefix !== suffix) return '?';
  return prefix ?? suffix ?? null;
}

// Check the words immediately beside an amount after removing its currency code.
// Free or included delivery describes the item, whereas a delivery charge prices a service.
function serviceCharge(before: string, after: string): boolean {
  const left = before.trimEnd().replace(/:\s+(?=only\b|just\b)/i, ' ').replace(/\s*[:–—-]$/, '');
  const right = after.trimStart().replace(/^[(\[]\s*/, '');
  const charge = /\b(?:shipping|delivery|postage|handling|fees?|charges?|payments?|instal{1,2}ments?)(?: costs?)?(?: (?:of|for|is|are))?(?: (?:only|just))?$/i;
  const free = /\bfree (?:standard )?(?:shipping|delivery|postage|handling)$/i;
  if (charge.test(left) && !free.test(left)) return true;
  if (/^(?:for )?(?:shipping|delivery|postage|handling|fees?|charges?|payments?|instal{1,2}ments?)\b/i.test(right)
    && !/^(?:shipping|delivery|postage|handling) (?:is )?(?:included|free)\b/i.test(right)) return true;
  const recurring = /^(?:daily|(?:bi-?)?(?:weekly|monthly)|yearly|annually)$/i;
  if (recurring.test(left.split(/\s/).at(-1) ?? '') || recurring.test(right.split(/[^\w-]/, 1)[0])) return true;
  return /^(?:\/\s*|per |a |every (?:(?:\d+|two|other) )?)(?:days?|wks?|weeks?|mos?|months?|yrs?|years?)\b/i.test(right);
}

/**
 * The one plain price a page's text shows with the expected symbol. Null when it shows none or several,
 * or when any amount in the text is qualified or sits in a table, since a snippet with a saving, an
 * instalment or a table of plans in it cannot be read for the price to pay. A text that states a used,
 * refurbished or other non-new condition keeps a price only for an amount labelled new. An amount marked
 * with another currency (US$ on a Canadian page, or "USD") also leaves the text with no price, since the
 * symbol alone would relabel it.
 */
function singlePrice(text: string, symbol: string | null, currency: string): number | null {
  if (!symbol || hasQualifiedPurchaseTerms(text)) return null;
  text = withoutMemberShipping(text);
  const found = new Set<number>();
  const statesOtherCondition = otherCondition.test(text) || demoLabel(text.split('\n', 1)[0]);
  for (const { before, after, whole, fraction } of webAmounts(text, symbol, currency)) {
    // A currency mark between a qualifier and the amount ("From US$", "Starting at USD $") must not hide it.
    const unmarked = before.replace(new RegExp(`(?:\\b(?:${isoCodes})\\s*|[A-Za-z]{1,3})$`, 'i'), '');
    // Likewise after it: "$1,499.00 USD per month" is an instalment, whatever the code between.
    const unmarkedAfter = after.replace(new RegExp(`^\\s*(?:${isoCodes})\\b`, 'i'), '');
    // A fee or discount label can span title and snippet. Only a new-condition
    // label must stay on the same line as its amount.
    const left = unmarked.replaceAll('\n', ' ');
    if (memberPrice(unmarked, unmarkedAfter)) return null;
    if (qualifiedBefore.test(before.replaceAll('\n', ' ')) || qualifiedBefore.test(left) || qualifiedAfter.test(after) || qualifiedAfter.test(unmarkedAfter)) return null;
    // Where the text states a used or refurbished condition anywhere, only an amount labelled new is the new item's price.
    if (conditionRightAfter.test(unmarkedAfter)) return null;
    // A new label counts only on the amount's own side of the title and snippet: a title ending "Brand New" never
    // labels an amount in the snippet.
    const ownLine = (value: string) => value.slice(value.lastIndexOf('\n') + 1);
    if (statesOtherCondition && !labelledNew.test(ownLine(before)) && !labelledNew.test(ownLine(unmarked))) return null;
    if (serviceCharge(left, unmarkedAfter)) return null;
    const marked = markedCurrency(before, after);
    if (marked !== null && marked !== currency) return null;
    const cents = plainCents(whole, fraction);
    if (cents == null) return null;
    found.add(cents);
  }
  return found.size === 1 ? [...found][0] : null;
}

// These are search hints, never evidence that a result belongs to a seller,
// has the requested variant, or can be delivered in this market.
function sellerDomains(model: string | undefined, country: string) {
  const product = products.find(p => p.id === model);
  if (!product) return;
  const domains = product.targets.filter(t => (t.country ?? 'US') === country && !t.exportFrom)
    .map(t => new URL(t.url).hostname.replace(/^www\./, ''));
  if (!domains.length) return;
  if (country === 'US') {
    for (const match of product.profile.sites.matchAll(/site:([\w.-]+)/g)) domains.push(match[1]);
    if (product.profile.kind === 'keyboard') domains.push('musiciansfriend.com');
  }
  if (country === 'DE') domains.push('musicstore.de', 'musik-produktiv.de', 'schlaile.de', 'session.de');
  return [...new Set(domains)];
}

function searchTerms(text: string, country: string) {
  const market = markets[country];
  if (!market) return text + ' buy online price';
  return country === 'DE' ? text + ' Deutschland online kaufen Preis EUR'
    : text + ' buy online price ' + market.tavilyName + ' ' + market.currency;
}

type WebProvider = {
  endpoint: string;
  // The request body. `country` is an ISO 3166-1 alpha-2 code.
  body(query: string, country: string, domains?: string[]): object;
  // Status codes that mean the account's plan or balance is used up.
  limitStatuses: number[];
  snippetField: 'content' | 'snippet';
};
const tavily: WebProvider = {
  endpoint: 'https://api.tavily.com/search', limitStatuses: [432, 433], snippetField: 'content',
  // Tavily boosts results from a country it names in lower case; a code it has no name for is left out.
  body: (query, country, domains) => ({ query, ...(domains && { include_domains: domains }), max_results: 10, search_depth: 'basic',
    ...(markets[country.toUpperCase()] ? { country: markets[country.toUpperCase()].tavilyName } : {}) }),
};
const perplexity: WebProvider = {
  endpoint: 'https://api.perplexity.ai/search', limitStatuses: [402], snippetField: 'snippet',
  body: (query, country, domains) => ({ query, ...(domains && { search_domain_filter: domains }), max_results: 10, max_tokens_per_page: 512,
    ...(/^[A-Za-z]{2}$/.test(country) ? { country: country.toUpperCase() } : {}) }),
};

/**
 * Leads from a general web search. It finds pages that name the part number on a seller's own domain.
 * A search snippet is not a product record: the price is kept only when the snippet shows exactly one,
 * and the seller name is the page's domain.
 */
function webOfferSource(provider: WebProvider, apiKey: string | undefined,
  { fetch: fetchProvider = globalThis.fetch, timeoutMs = 10_000 }: { fetch?: typeof fetch; timeoutMs?: number } = {}): OfferSource {
  const credential = apiKey?.trim();
  return {
    async find({ text, partNumber, country, currency }) {
      if (!credential) throw new OfferError('access');
      const destination = country.toUpperCase();
      const kit = /\b(?:kits?|bundles?|ilce[- ]?7m5k)\b/i.test(text + ' ' + (partNumber ?? ''));
      const catalog = kit ? undefined : catalogSearch(text);
      const domains = sellerDomains(catalog?.model, destination);
      const data = await postJson(fetchProvider, provider.endpoint, { Authorization: `Bearer ${credential}` },
        provider.body(searchTerms(text, destination), destination, domains), timeoutMs, provider.limitStatuses);
      const rows = typeof data === 'object' && data !== null ? (data as { results?: unknown }).results : undefined;
      if (!Array.isArray(rows)) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      const seen = new Set<string>();
      const leads: OfferLead[] = [];
      for (const row of rows.slice(0, 20)) {
        if (typeof row !== 'object' || row === null) continue;
        const fields = row as Record<string, unknown>;
        const url = publicLink(fields.url);
        if (typeof fields.title !== 'string' || fields.title.length > listingTextLimit) continue;
        const rawSnippet = fields[provider.snippetField];
        const title = clean(fields.title, listingTextLimit), snippet = clean(rawSnippet, listingTextLimit);
        if (!url || !title || articlePath.test(url.pathname)) continue;
        if (catalog && domains && (modelRelation(title, catalog.model) !== 'matching_title'
          || conflictingDetails(title, url.pathname) || /\b(?:kits?|bundles?)\b/i.test(url.pathname))) continue;
        if (saleIssue(country, title, url.pathname)) continue;
        const names = namesPart(title, partNumber);
        // A snippet mention keeps the page as a lead. Only the title can identify the listing.
        if (wanted && !names && !namesPart(snippet, partNumber)) continue;
        const domain = url.hostname.toLowerCase().replace(/^www\./, '');
        if (seen.has(domain) || (domains && pageCountry(domain) !== destination)) continue;
        seen.add(domain);
        // Inspect the raw fields before clean() removes table markup and truncates long cells.
        const table = isTablePrice(fields.title) || isTablePrice(fields[provider.snippetField]);
        const ambiguous = table || (typeof rawSnippet === 'string' && rawSnippet.length > listingTextLimit);
        const symbol = !ambiguous && pageCountry(domain) === destination ? expectedSymbol(country, currency) : null;
        const priceCents = saleIssue(country, snippet)
          ? null : singlePrice(`${title}\n${snippet}`, symbol, currency);
        leads.push({ seller: domain, domain, title: title.slice(0, 180), url: fields.url as string, priceCents, condition: conditionIn(title), namesPartNumber: names });
        if (leads.length === 8) break;
      }
      return leads;
    },
  };
}

/** Leads from Tavily's web search. */
export function createWebOfferSource(apiKey: string | undefined, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): OfferSource {
  return webOfferSource(tavily, apiKey, options);
}

/** Leads from Perplexity's Search API: ranked pages with snippets, not a generated answer. */
export function createPerplexityOfferSource(apiKey: string | undefined, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): OfferSource {
  return webOfferSource(perplexity, apiKey, options);
}

/**
 * The offer source the server uses, by which key is set. In a live comparison on an exact part number,
 * Perplexity's search found the most seller pages naming it, Tavily fewer, and the shopping search none,
 * so they are tried in that order.
 */
export function offerSourceFor(env: Record<string, string | undefined>): { name: 'perplexity' | 'tavily' | 'serper'; source: OfferSource } | undefined {
  const key = (name: string) => env[name]?.trim() || undefined;
  const perplexityKey = key('PERPLEXITY_API_KEY'), tavilyKey = key('TAVILY_API_KEY'), serperKey = key('SERPER_API_KEY');
  if (perplexityKey) return { name: 'perplexity', source: createPerplexityOfferSource(perplexityKey) };
  if (tavilyKey) return { name: 'tavily', source: createWebOfferSource(tavilyKey) };
  if (serperKey) return { name: 'serper', source: createShoppingOfferSource(serperKey) };
  return undefined;
}
