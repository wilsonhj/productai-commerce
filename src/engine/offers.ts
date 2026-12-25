import { boundedJson } from '../comparison.ts';
import { demoLabel } from '../condition-labels.ts';
// Offer leads: one shopping search for the case item, with seller hints for supported markets.
// A lead says where to look. Its price is what a search listing showed, never a confirmed price,
// and it says nothing about stock, tax or fees.
import { products } from '../cards.ts';
import { asks } from '../item-labels.ts';
import { catalogSearch, requestedKit } from '../models.ts';
import { webAmounts } from './web-amounts.ts';
import { addOnLabel, isTablePrice, withoutUnrelatedTerms } from '../price-context.ts';
import { conditionRightAfter, groupListingsByPage, interpretListing, listingTextLimit, otherCondition } from '../listing.ts';
import type { Condition } from './case.ts';
import { maxLink } from './schema.ts';

export type OfferQuery = { text: string; partNumber?: string; country: string; currency: string };
export type OfferLead = {
  seller: string;
  // The seller's own host, or null when the listing links to the search provider instead.
  domain: string | null;
  title: string; url: string;
  // A plain amount in the case currency, or null. "From", monthly and other-currency prices are not kept.
  priceCents: number | null;
  condition: Condition;
  saleWarning?: 'rental' | 'import';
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
// The countries searched, each once: its currency, the symbol its prices carry and the name Tavily knows it by.
// A "$" says dollars, not whose. The currency of a listing is taken from the country it was searched or
// published in, and a price is kept only when that is the case currency. Any other pairing keeps no price.
type Market = { currency: string; symbol: string; tavilyName: string };
const dollar = (currency: string, tavilyName: string): Market => ({ currency, symbol: '$', tavilyName });
const euro = (tavilyName: string): Market => ({ currency: 'EUR', symbol: '€', tavilyName });
const markets: Record<string, Market> = {
  US: dollar('USD', 'united states'), CA: dollar('CAD', 'canada'), MX: dollar('MXN', 'mexico'),
  AU: dollar('AUD', 'australia'), NZ: dollar('NZD', 'new zealand'), SG: dollar('SGD', 'singapore'), HK: dollar('HKD', 'hong kong'),
  JP: { currency: 'JPY', symbol: '¥', tavilyName: 'japan' },
  GB: { currency: 'GBP', symbol: '£', tavilyName: 'united kingdom' },
  AT: euro('austria'), BE: euro('belgium'), DE: euro('germany'), ES: euro('spain'), FI: euro('finland'), FR: euro('france'),
  GR: euro('greece'), IE: euro('ireland'), IT: euro('italy'), LU: euro('luxembourg'), NL: euro('netherlands'), PT: euro('portugal'),
};
export const offerMarkets = Object.entries(markets).map(([market, { currency }]) => ({ market, currency }));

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
  if (!response.ok || response.redirected) {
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
    return await boundedJson(response);
  } catch {
    throw unavailable();
  }
}

function clean(value: unknown, limit: number): string {
  return typeof value === 'string'
    // HTML strikethrough is kept as Markdown's, so a replaced price still reads as one.
    ? value.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/gu, ' ').replace(/<\/?(?:del|s|strike)\b[^<>]*>/gi, '~~').replace(/<[^<>]*>/g, '').replace(/\s+/gu,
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
  // A separator joined to another alphanumeric segment extends the code.
  // Keep ordinary sentence punctuation and spaced dashes outside the identifier.
  const whole = (form: string) => new RegExp('(?<![a-z0-9])(?<![a-z0-9][./_-])' + form + '(?![./_-]?[a-z0-9])').test(text.toLowerCase());
  if (wanted.length >= 4) {
    // One optional separator between characters: a space, dot, slash, hyphen or underscore.
    const spelled = [...wanted].join('[\\s./_-]?');
    return whole(spelled);
  }
  // As written (A-1) or run together (A1), with no letter or digit on either side.
  const written = partNumber!.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [written, wanted].some(whole);
}

function publicLink(value: unknown): URL | null {
  // The host as written holds letters, digits, dots and hyphens only, so no port, user name or password.
  if (typeof value !== 'string' || value.length > 1800 || !/^https:\/\/[a-z\d.-]+(?:[/?#]|$)/i.test(value)) return null;
  const url = /[\s\\\p{Cc}]/u.test(value) ? null : URL.parse(value);
  // A case stores the origin and path. Encoding can make them longer than the link was.
  if (!url || url.port || (url.origin + url.pathname).length > maxLink || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i.test(url.hostname)
    || /(?:^|\.)(?:local|internal|localhost|invalid|home|arpa|onion)$/i.test(url.hostname)) return null;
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
  if (symbol === '¥') {
    // The case contract counts hundredths even for whole-yen listings. Accept
    // one isolated amount only, never monthly, member or before/after prices.
    const yen = /^(?:価格|販売価格|Price)?\s*:?\s*(?:(?:¥|JPY)\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})|(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})\s*円)(?:\s*\(税込\))?$/i.exec(value.normalize('NFKC').trim());
    return yen ? plainCents(yen[1] ?? yen[2], undefined) : null;
  }
  const match = /^\s*([$£€])\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?\s*$/.exec(value);
  return match && match[1] === symbol ? plainCents(match[2], match[3]) : null;
}

type LeadObservation = Omit<OfferLead, 'priceCents' | 'condition'> & {
  page: URL;
  listing: ReturnType<typeof interpretListing>;
  eligible: boolean;
};

function offerLeads(observations: LeadObservation[], perSellerLimit: number): OfferLead[] {
  const leads: OfferLead[] = [];
  const perSeller = new Map<string, number>();
  for (const { rows, conflict } of groupListingsByPage(observations)) {
    const candidate = rows.find(row => row.eligible);
    if (!candidate) continue;
    const { listing, seller, domain, title, url, namesPartNumber } = candidate;
    const key = seller.toLowerCase();
    const kept = perSeller.get(key) ?? 0;
    if (kept >= perSellerLimit) continue;
    perSeller.set(key, kept + 1);
    const saleWarning = rows.find(row => row.listing.saleWarning)?.listing.saleWarning;
    leads.push({ seller, domain, title: title.slice(0, 180), url, namesPartNumber,
      ...(saleWarning && { saleWarning }),
      priceCents: conflict ? null : listing.priceCents,
      condition: conflict ? 'unspecified' : listing.condition,
    });
    if (leads.length === 8) break;
  }
  return leads;
}

function shoppingFields(text: string, country: string) {
  return { q: text, gl: /^[a-z]{2}$/i.test(country) ? country.toLowerCase() : 'us', hl: country === 'JP' ? 'ja' : 'en', num: 20 };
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
        shoppingFields(text, country), timeoutMs);
      if (typeof data !== 'object' || data === null || (data as { error?: unknown }).error != null) throw unavailable();
      const rows = (data as { shopping?: unknown }).shopping;
      if (!Array.isArray(rows)) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      const observations: LeadObservation[] = [];
      for (const row of rows.slice(0, 40)) {
        if (typeof row !== 'object' || row === null) continue;
        const { title: rawTitle, source, price, link, snippet: rawSnippet } = row as Record<string, unknown>;
        if (typeof rawTitle !== 'string' || rawTitle.length > listingTextLimit) continue;
        const title = clean(rawTitle, listingTextLimit), seller = clean(source, 85);
        const snippet = clean(rawSnippet, listingTextLimit);
        const oversized = typeof rawSnippet === 'string' && rawSnippet.length > listingTextLimit;
        const url = publicLink(link);
        if (!title || !seller || !url) continue;
        // A part number must be in the title before a shopping result can supply a lead.
        const names = namesPart(title, partNumber);
        const host = url.hostname.toLowerCase();
        const market = countrySuffix(host);
        const foreign = market && market !== country.toUpperCase();
        const listing = interpretListing({ country, product: text, partNumber, title, url, snippet, currency,
          priceCents: oversized || foreign ? null : priceIn(price, expectedSymbol(country, currency)) });
        observations.push({
          seller, title, url: link as string, page: url, listing, namesPartNumber: names,
          eligible: (!wanted || names) && !listing.excluded && listing.relation !== 'alternative',
          domain: /(?:^|\.)google\.[a-z.]+$/.test(host) ? null : host.replace(/^www\./, ''),
        });
      }
      return offerLeads(observations, 2);
    },
  };
}

// Pages that discuss a product rather than sell it. A heuristic: a shop can still file a product page under one of these.
const articlePath = /\/(?:price-history|blogs?|news|reviews?|articles?|guides?|forums?|community)(?:\/|$)|\/20\d{2}\/\d{1,2}\//i;

/**
 * Explicit country domains override shopping search localization. On general
 * web searches alone, generic domains and .io default to the United States.
 */
export function countrySuffix(domain: string) {
  const tld = domain.slice(domain.lastIndexOf('.') + 1).toUpperCase();
  const code = tld === 'UK' ? 'GB' : tld;
  return code.length === 2 && code !== 'IO' ? code : undefined;
}

function pageCountry(domain: string): string {
  return countrySuffix(domain) ?? 'US';
}

// Match member-rate labels directly beside an amount that snippet-wide purchase terms do not catch
// (singular "Member pays", a closed "(members)" tag or "(with membership)"),
// without mistaking unrelated shipping perks, staff or optional membership notes for restricted prices.
function memberPrice(before: string, after: string): boolean {
  const left = before.replace(/[\s\p{Pd}]+/gu, ' ').replace(/[’']/g, '').trimEnd().replace(/[:(]\s*$/, '');
  return /\bmembers?(?:hip)? (?:(?:only|exclusive|sale|special|discounted|club|deals?|pays?|pric(?:e|ing)|rates?) )*(?:only|exclusive|sale|special|discounted|deals?|pays?|pric(?:e|ing)|rates?)(?: (?:just|of|is))?$/i.test(left)
    || /^\s*\(\s*(?:(?:for|with)\s+)?(?:members?|membership)\s*\)/i.test(after);
}

// A price the item had before: "Originally $1,999", "Value: $999". "Great value $999" praises the price, and
// "Order before 5pm $1,499" does not put "before" beside the amount.
const formerPrice = String.raw`(?:previously|originally|formerly|normally)(?: priced)?(?: at)?|priced originally at|orig\.?|(?<!\border )before`
  + String.raw`|(?:previous|normal|former|old) price|retails (?:for|at)|retail value|valued at|worth|au lieu de`
  + String.raw`|(?<!\b(?:great|good|best|excellent|amazing|unbeatable|outstanding) )value:`
  // Amounts that were never asked: a gift's worth, a price history, a price alert's target.
  + String.raw`|gift(?: with purchase)?\s*\(?\s*(?:value|worth)(?: of)?|price history(?::? (?:low(?:est)?|high(?:est)?))?`
  + String.raw`|price(?: drop)? alert\b[^$£€.|]{0,20}?\btarget(?: price)?`
  // What it cost once, may cost later or has cost on average.
  + String.raw`|launch price(?: of)?|launched at|price when reviewed|expected price|last(?: known)? price|average price`;
// Other qualifiers describe the amount immediately following them.
const qualifiedBefore = new RegExp(String.raw`\b(?:from|saves?|savings?|start(?:s|ing)? at|starting price(?: of)?|as low as|up to|under|over|above|below|was|reg(?:ular(?:ly)?)?\.?|list(?: price)?|msrp|rrp|compare(?:d)? at|(?:typical|original|retail|student|education(?:al)?)(?: pric(?:e|ing))?|bundle(?: price)?|deposit|least|minimum|min\.?|spend|earn|rent(?:al)?(?: for)?|lease(?: for)?|trade[- ]in|\d+\s*[x×]|\d+\s*(?:months?|mos?\.?|weeks?|payments?)\s+(?:at|of)|(?:payments?|instal{1,2}ments?)\s+of`
  + String.raw`|${formerPrice})\s*:?\s*$`, 'i');
// An amount labelled new by the words just before it ("New $1,499.00", "brand new: $1,499.00"), but not a
// comparison with new ("like new", "like brand new", "good as new").
const labelledNew = /(?<!\b(?:like|as)[\s-]+(?:brand[\s-]+)?)\b(?:brand[\s-]+)?new\s*[:,–—-]?\s*$/i;
// A tax amount, or an amount the snippet files under something else: another product, an extra sold apart, a
// gift card. "Price includes tax: $499" still states the price.
const taxAmountBefore = /(?<!\b(?:incl?|including|includes|inclusive|inkl|inklusive|with|without|excl?|excluding|before|plus|after|no)\.?(?: of)? (?:(?:\d{1,2}(?:[.,]\d)? ?%|gesetzl\.|gesetzlicher?n?|der|the|UK) ?){0,3})\b(?:(?:sales|estimated|est\.?) (?:tax(?:es)?|vat|gst)(?: of)?|(?:tax(?:es)?|vat|gst|mwst\.?)(?: amount)?\s*(?::|of\b))\s*:?\s*$/i;
// A pairing is a clause about the item once a comma or a dash ends it ("Pairs well with any interface, $399"),
// and "sold separately" names the amount only when it follows directly.
const otherItemBefore = new RegExp([
  String.raw`\b(?:related(?: (?:products?|items?))?\s*:|similar (?:products?|items?)|also (?:bought|viewed)|you (?:may|might) also like|frequently bought together)`
    + String.raw`(?:(?![.!?](?:\s|$)|[|·•;)\n])[^$£€]){0,60}$`,
  String.raw`\b(?:pairs? (?:it )?(?:well )?with|goes (?:well )?with)(?:(?![.!?](?:\s|$)|[|·•;),\n]| [-–—] )[^$£€]){0,60}$`,
  String.raw`\bsold separately(?:\s+(?:for|at))?\s*(?::\s*)?$`,
].join('|'), 'i');
// "Due today: …" is a deposit or a first instalment. "Pay … today" can also be payment in full, so it is read
// as a part only when the text speaks of the rest, or the amount ends as a split does (.75), not a shelf price.
const dueBefore = /\b(?:due|pay(?:able)?) (?:today|now)\s*:?\s*$/i;
const payBefore = /\bpay(?: (?:just|only))?\s*$/i;
const restLater = /\b(?:then|later|remaining|balance|the rest|interest[- ]free)\b/i;

// An add-on, accessory or package named just before an amount ("Protection Plan: $249.00", "Descaler kit $19.99").
const addOnBefore = new RegExp(String.raw`\b(?:${addOnLabel}|(?:e-?)?gift ?cards?(?: value)?|store credit|(?<!\bearn )cash ?back|(?<!(?:\b(?:free|with|includes?|including|and)|&|\+) (?:[a-z-]{1,15} ){0,2})installation|trade[- ]in and get|reserve(?: it)?(?: now)?(?: for| with))(?:\s+for)?\s*[:,|–—-]?\s*$`, 'i');
const qualifiedAfter = /^\s*(?:off\b|at launch\b|before discounts?\b|monthly|\/\s*mo|per mo|a mo|mo\b|\/\s*wk|per week|weekly|down\b|back\b|credit|gift card|reward|or more|and up|\+|(?:in |instant |extra |additional |total |mail-in )?(?:savings|rebate|discount)\b|cash ?back|trade|(?:with|when)\b[^.;]{0,24}\b(?:trade|education|student|member)|for members|rental|for \d+\s*(?:months?|mos?\b|weeks?|payments?)|[x×]\s*\d)/i;

function hasQualifierAfter(after: string): boolean {
  // Staff assistance is a service, not a membership requirement.
  const terms = after.replace(/\b(?:help|support|assistance) from (?:a )?(?:staff|team) members?\b/gi, '');
  const label = qualifiedAfter.exec(terms)?.[0];
  if (!label) return false;
  // The qualifier matches the stem "member". Require a complete word.
  return !/members?$/i.test(label) || /\b(?:members?|membership)\b/i.test(terms);
}

// Explicit currency marks around an amount: letters joined to the symbol (US$, C$) or an ISO code beside it.
const prefixCurrency: Record<string, string> = {
  US: 'USD', C: 'CAD', CA: 'CAD', CAN: 'CAD', A: 'AUD', AU: 'AUD', NZ: 'NZD', S: 'SGD', SG: 'SGD', HK: 'HKD', MX: 'MXN', MEX: 'MXN',
};
// Listings also space the mark from the symbol ("C $3,399.00", "AU $2,499.00"). Only a capitalised mark counts,
// and not a lone A or S, which open ordinary sentences ("A $2,499 camera").
const spacedPrefix = /(?<![\p{L}\d])(US|C|CA|CAN|AU|NZ|SG|HK|MX|MEX) $/u;
const isoCodes = 'USD|CAD|AUD|NZD|SGD|HKD|MXN|EUR|GBP';
/** The currency an amount is explicitly marked with, '?' for a mark this does not know, or null when unmarked. */
function markedCurrency(before: string, after: string): string | null {
  const joined = /([A-Za-z]{1,3})$/.exec(before)?.[1] ?? spacedPrefix.exec(before)?.[1];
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
function singlePrice(request: string, title: string, snippet: string, symbol: string | null, currency: string, kitLabel?: RegExp) {
  if (!symbol) return null;
  if (symbol === '¥') {
    const priceCents = priceIn(snippet, symbol);
    return priceCents && !/[\p{Sc}円]|\b(?:JPY|CNY|USD|RMB)\b|\b(?:from|monthly|save|was|member)\b/iu.test(title)
      ? { priceCents, labelledAsNew: false } : null;
  }
  title = withoutUnrelatedTerms(title);
  snippet = withoutUnrelatedTerms(snippet);
  const text = title + '\n' + snippet;
  const found = new Set<number>();
  // A title can label the entire listing as used. A separate "Price: $…" field then
  // belongs to that listing, unless the snippet itself qualifies the amount.
  const listingPrice = /^price\s*:\s*(?:[A-Z]{2,3}\s*)?[$£€]/i.test(snippet) && !/\p{Sc}/u.test(title);
  const statesOtherCondition = otherCondition.test(listingPrice ? snippet : text) || (!listingPrice && demoLabel(title));
  let labelledAsNew = false;
  for (const { before, after, whole, fraction } of webAmounts(text, symbol, currency)) {
    // A currency mark between a qualifier and the amount ("From US$", "Starting at USD $") must not hide it.
    const unmarked = spacedPrefix.test(before) ? before.replace(spacedPrefix, '') : before.replace(new RegExp(`(?:\\b(?:${isoCodes})\\s*|[A-Za-z]{1,3})$`, 'i'), '');
    // Likewise after it: "$1,499.00 USD per month" is an instalment, whatever the code between.
    const unmarkedAfter = after.replace(new RegExp(`^\\s*(?:${isoCodes})\\b`, 'i'), '');
    // A fee or discount label can span title and snippet. Only a new-condition
    // label must stay on the same line as its amount.
    const left = unmarked.replaceAll('\n', ' ');
    if (memberPrice(unmarked, unmarkedAfter)) return null;
    // Struck through: the price it replaced.
    if (/~~\s*$/.test(unmarked) && /^[^~]{0,24}~~/.test(after)) return null;
    if (qualifiedBefore.test(before.replaceAll('\n', ' ')) || qualifiedBefore.test(left) || hasQualifierAfter(after) || hasQualifierAfter(unmarkedAfter)) return null;
    // Where the text states a used or refurbished condition anywhere, only an amount labelled new is the new item's price.
    if (conditionRightAfter.test(unmarkedAfter)) return null;
    // A new label counts only on the amount's own side of the title and snippet: a title ending "Brand New" never
    // labels an amount in the snippet.
    const ownLine = (value: string) => value.slice(value.lastIndexOf('\n') + 1);
    const isNew = labelledNew.test(ownLine(before)) || labelledNew.test(ownLine(unmarked));
    if (statesOtherCondition && !isNew) return null;
    labelledAsNew ||= isNew;
    const label = ownLine(unmarked);
    if (taxAmountBefore.test(label) || otherItemBefore.test(ownLine(before)) || dueBefore.test(label)
      || (payBefore.test(label) && (/^\s*today\b/i.test(unmarkedAfter) && !/^(?:00|95|99)?$/.test(fraction ?? '')
        || /^\s*(?:today|now)\b/i.test(unmarkedAfter) && restLater.test(snippet)))) return null;
    const addOn = addOnBefore.exec(label)?.[0];
    if (addOn) {
      const kit = kitLabel?.exec(label);
      // A shopper after that very add-on keeps its price. Under a lens kit request a "kit" is still the lens kit's.
      const wanted = !kitLabel && asks(request, /gift/i.test(addOn) ? 'gift' : /(\p{L}+)(?:\s+(?:for|value))?[^\p{L}]*$/u.exec(addOn)![1]);
      if (!wanted && (!kit || /\b(?:optional|add(?:[- ]on)?|extra|additional)(?:\s+an?)?\s*[:–—-]?\s*$/i.test(label.slice(0, kit.index)))) return null;
    }
    if (serviceCharge(left, unmarkedAfter)) return null;
    const marked = markedCurrency(before, after);
    if (marked !== null && marked !== currency) return null;
    const cents = plainCents(whole, fraction);
    if (cents == null) return null;
    found.add(cents);
  }
  return found.size === 1 ? { priceCents: [...found][0], labelledAsNew } : null;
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
  if (country === 'JP') return text + ' 日本 国内正規品 販売価格 JPY';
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

function webRequest(provider: WebProvider, text: string, partNumber: string | undefined, destination: string) {
  const catalog = requestedKit(text, partNumber) ? undefined : catalogSearch(text);
  const domains = sellerDomains(catalog?.model, destination);
  return { domains, fields: provider.body(searchTerms(text, destination), destination, domains) };
}

/** Build the same credential-free request for local approval and dispatch. */
export function offerRequest(provider: 'perplexity' | 'serper', { text, country, partNumber }: OfferQuery) {
  return provider === 'serper'
    ? { url: endpoint, fields: shoppingFields(text, country) }
    : { url: perplexity.endpoint, fields: webRequest(perplexity, text, partNumber, country.toUpperCase()).fields };
}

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
      const { domains, fields } = webRequest(provider, text, partNumber, destination);
      const data = await postJson(fetchProvider, provider.endpoint, { Authorization: `Bearer ${credential}` },
        fields, timeoutMs, provider.limitStatuses);
      const rows = typeof data === 'object' && data !== null ? (data as { results?: unknown }).results : undefined;
      if (!Array.isArray(rows) || (data as { error?: unknown }).error != null) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      // A lens kit can price its own focal range. A cleaning or travel kit is still an add-on.
      const kit = requestedKit(text, partNumber);
      const kitLabel = kit && new RegExp(kit.lens.source + String.raw`\s+(?:lens\s+)?kit\s*[:,–—-]?\s*$`, 'i');
      const observations: LeadObservation[] = [];
      for (const row of rows.slice(0, 20)) {
        if (typeof row !== 'object' || row === null) continue;
        const fields = row as Record<string, unknown>;
        const url = publicLink(fields.url);
        const title = clean(fields.title, 181), snippet = clean(fields[provider.snippetField], 8193);
        if (!url || !title || title.length > 180 || articlePath.test(url.pathname)) continue;
        const names = namesPart(title, partNumber);
        const domain = url.hostname.toLowerCase().replace(/^www\./, '');
        if (domains && pageCountry(domain) !== destination) continue;
        // Inspect the raw fields before clean() removes table markup and truncates long cells.
        const table = isTablePrice(fields.title) || isTablePrice(fields[provider.snippetField]);
        const ambiguous = table || snippet.length > 8192;
        const symbol = !ambiguous && pageCountry(domain) === destination ? expectedSymbol(country, currency) : null;
        const price = singlePrice(text, title, snippet, symbol, currency, kitLabel);
        const listing = interpretListing({ country, product: text, partNumber, title, url, snippet, currency,
          priceCents: price?.priceCents ?? null, priceIsNew: price?.labelledAsNew });
        // A snippet mention keeps the page as a lead. Only the title can identify the listing.
        const namesItem = !wanted || names || namesPart(snippet, partNumber);
        observations.push({ seller: domain, domain, title, url: fields.url as string, page: url, listing,
          eligible: namesItem && !listing.excluded && listing.relation !== 'alternative', namesPartNumber: names });
      }
      return offerLeads(observations, 1);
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
