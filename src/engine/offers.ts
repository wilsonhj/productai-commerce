// Offer leads: one shopping search for the case item, across whatever sellers the search returns.
// A lead says where to look. Its price is what a search listing showed, never a confirmed price,
// and it says nothing about stock, tax or fees.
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
// A "$" says dollars, not whose. The currency of a listing is taken from the country it was searched or
// published in, and a price is kept only when that is the case currency. Any other pairing keeps no price.
const countryCurrency: Record<string, string> = {
  US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', SG: 'SGD', HK: 'HKD', MX: 'MXN', GB: 'GBP',
  ...Object.fromEntries(['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT'].map(code => [code, 'EUR'])),
};
const currencySymbol: Record<string, string> = { USD: '$', CAD: '$', AUD: '$', NZD: '$', SGD: '$', HKD: '$', MXN: '$', GBP: '£', EUR: '€' };
/** The symbol a price must carry to be kept for this country and case currency, or null when none can be. */
function expectedSymbol(country: string, currency: string): string | null {
  return countryCurrency[country.toUpperCase()] === currency ? currencySymbol[currency] ?? null : null;
}
const unavailable = () => new OfferError('unavailable');

function clean(value: unknown, limit: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/gu, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, limit)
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

function priceIn(value: unknown, symbol: string | null): number | null {
  if (typeof value !== 'string' || !symbol) return null;
  const match = /^\s*([$£€])\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?\s*$/.exec(value);
  if (!match || match[1] !== symbol) return null;
  const cents = Number(match[2].replaceAll(',', '')) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

// A condition is read only from words that state it. A title that says nothing is unspecified, never new.
function conditionIn(title: string): Condition {
  if (/\bopen[- ]box\b/i.test(title)) return 'open_box';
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
      let response: Response;
      try {
        response = await fetchProvider(endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', 'X-API-KEY': credential },
          // The country localises listings and prices. No postal code is ever sent.
          body: JSON.stringify({ q: text, gl: /^[a-z]{2}$/i.test(country) ? country.toLowerCase() : 'us', hl: 'en', num: 20 }),
        });
      } catch {
        throw unavailable();
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new OfferError('access');
        if (response.status === 429) {
          const wait = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
          throw new OfferError('rate_limited', Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : undefined);
        }
        throw unavailable();
      }
      let data: unknown;
      try {
        const body = await response.text();
        if (body.length > responseLimit) throw unavailable();
        data = JSON.parse(body);
      } catch {
        throw unavailable();
      }
      if (typeof data !== 'object' || data === null || (data as { error?: unknown }).error != null) throw unavailable();
      const rows = (data as { shopping?: unknown }).shopping;
      if (!Array.isArray(rows)) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      const perSeller = new Map<string, number>();
      const leads: OfferLead[] = [];
      for (const row of rows.slice(0, 40)) {
        if (typeof row !== 'object' || row === null) continue;
        const { title: rawTitle, source, price, link } = row as Record<string, unknown>;
        const title = clean(rawTitle, 180), seller = clean(source, 85);
        const url = publicLink(link);
        if (!title || !seller || !url) continue;
        // A shopping search matches loosely: with a part number to go on, a listing that never names it is something else.
        const names = namesPart(title, partNumber);
        if (wanted && !names) continue;
        const key = seller.toLowerCase();
        const kept = perSeller.get(key) ?? 0;
        if (kept >= 2) continue;
        perSeller.set(key, kept + 1);
        const host = url.hostname.toLowerCase();
        leads.push({
          seller, title, url: link as string,
          domain: /(?:^|\.)google\.[a-z.]+$/.test(host) ? null : host.replace(/^www\./, ''),
          priceCents: priceIn(price, expectedSymbol(country, currency)), condition: conditionIn(title),
          namesPartNumber: names,
        });
        if (leads.length === 8) break;
      }
      return leads;
    },
  };
}

// Pages that discuss a product rather than sell it. A heuristic: a shop can still file a product page under one of these.
const articlePath = /\/(?:blogs?|news|reviews?|articles?|guides?|forums?|community)(?:\/|$)|\/20\d{2}\/\d{1,2}\//i;

/**
 * The country a page is published for, read from a country domain this code knows. Any other domain is
 * taken as the United States: a heuristic, since a shop elsewhere can sell from a generic domain.
 */
function pageCountry(domain: string): string {
  const tld = domain.slice(domain.lastIndexOf('.') + 1).toUpperCase();
  const code = tld === 'UK' ? 'GB' : tld;
  return code in countryCurrency ? code : 'US';
}

// Words that make an amount something other than the price to pay: a starting or old price, a saving,
// an instalment, a threshold or a credit.
const qualifiedBefore = /\b(?:from|saves?|savings?|starting at|starts at|as low as|up to|under|over|above|below|was|reg(?:ular(?:ly)?)?\.?|list(?: price)?|msrp|deposit|least|minimum|min\.?|spend)\s*:?\s*$/i;
const qualifiedAfter = /^\s*(?:off\b|monthly|\/\s*mo|per mo|a mo|\/\s*wk|per week|weekly|down\b|back\b|credit|gift card|or more|and up|\+|in savings|savings|rebate|cash ?back|trade)/i;

/**
 * The one plain price a page's text shows with the expected symbol. Null when it shows none or several,
 * or when any amount in the text is qualified, since a snippet with a saving or an instalment in it
 * cannot be read for the price to pay.
 */
function singlePrice(text: string, symbol: string | null): number | null {
  if (!symbol) return null;
  const found = new Set<number>();
  // The amount must end where its digits end: a further digit group after a comma, dot or space
  // (1.499,00 or 1 499,00) is a format this does not read, so that text gives no price rather than 1.
  for (const match of text.matchAll(/([$£€])\s?(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{2}))?(?![\d,.]*\d)(?!\s\d{3}(?!\d))/g)) {
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 20);
    if (qualifiedBefore.test(before) || qualifiedAfter.test(after)) return null;
    if (match[1] !== symbol) continue;
    const cents = Number(match[2].replaceAll(',', '')) * 100 + Number(match[3] ?? '0');
    if (cents > 0 && cents <= 100_000_000) found.add(cents);
  }
  return found.size === 1 ? [...found][0] : null;
}

const tavilyCountries: Record<string, string> = {
  US: 'united states', CA: 'canada', MX: 'mexico', GB: 'united kingdom', IE: 'ireland', AU: 'australia', NZ: 'new zealand',
  SG: 'singapore', HK: 'hong kong', DE: 'germany', FR: 'france', ES: 'spain', IT: 'italy', NL: 'netherlands', BE: 'belgium',
  AT: 'austria', PT: 'portugal', FI: 'finland', GR: 'greece', LU: 'luxembourg',
};
type WebProvider = {
  endpoint: string;
  // The request body. `country` is an ISO 3166-1 alpha-2 code.
  body(text: string, country: string): object;
  // Status codes that mean the account's plan or balance is used up.
  limitStatuses: number[];
  snippetField: 'content' | 'snippet';
};
const tavily: WebProvider = {
  endpoint: 'https://api.tavily.com/search', limitStatuses: [432, 433], snippetField: 'content',
  // Tavily boosts results from a country it names in lower case; a code it has no name for is left out.
  body: (text, country) => ({ query: `${text} buy price`, max_results: 10, search_depth: 'basic',
    ...(tavilyCountries[country.toUpperCase()] ? { country: tavilyCountries[country.toUpperCase()] } : {}) }),
};
const perplexity: WebProvider = {
  endpoint: 'https://api.perplexity.ai/search', limitStatuses: [402], snippetField: 'snippet',
  body: (text, country) => ({ query: `${text} price`, max_results: 10, max_tokens_per_page: 512,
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
      let response: Response;
      try {
        response = await fetchProvider(provider.endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
          body: JSON.stringify(provider.body(text, country)),
        });
      } catch {
        throw unavailable();
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new OfferError('access');
        if (provider.limitStatuses.includes(response.status)) throw new OfferError('limit_reached');
        if (response.status === 429) {
          const wait = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
          throw new OfferError('rate_limited', Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : undefined);
        }
        throw unavailable();
      }
      let data: unknown;
      try {
        const body = await response.text();
        if (body.length > responseLimit) throw unavailable();
        data = JSON.parse(body);
      } catch {
        throw unavailable();
      }
      const rows = typeof data === 'object' && data !== null ? (data as { results?: unknown }).results : undefined;
      if (!Array.isArray(rows)) throw unavailable();

      const wanted = partNumber ? alphanumeric(partNumber) : '';
      const seen = new Set<string>();
      const leads: OfferLead[] = [];
      for (const row of rows.slice(0, 20)) {
        if (typeof row !== 'object' || row === null) continue;
        const fields = row as Record<string, unknown>;
        const url = publicLink(fields.url);
        const title = clean(fields.title, 180), snippet = clean(fields[provider.snippetField], 2000);
        if (!url || !title || articlePath.test(url.pathname)) continue;
        const names = namesPart(`${title} ${snippet}`, partNumber);
        // With a part number to go on, a page that never names it is about something else.
        if (wanted && !names) continue;
        const domain = url.hostname.toLowerCase().replace(/^www\./, '');
        if (seen.has(domain)) continue;
        seen.add(domain);
        const symbol = pageCountry(domain) === country.toUpperCase() ? expectedSymbol(country, currency) : null;
        leads.push({ seller: domain, domain, title, url: fields.url as string, priceCents: singlePrice(`${title} ${snippet}`, symbol), condition: conditionIn(title), namesPartNumber: names });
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
