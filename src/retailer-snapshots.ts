import { products, type Product, type SellerTarget } from './cards.ts';
import { conflictingVariant } from './models.ts';
import type { RetailerSnapshot } from './contract.ts';
export type { RetailerSnapshot } from './contract.ts';

type Fields = Record<string, unknown>;
const byteLimit = 4 * 1024 * 1024;

function validTarget({ url }: SellerTarget): boolean {
  const page = URL.parse(url);
  return !!page && page.protocol === 'https:' && page.pathname !== '/'
    && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(page.hostname)
    && url === 'https://' + page.hostname + page.pathname;
}

export function hasRetailerLookup(cardId: string): boolean {
  return products.some(product => product.id === cardId
    && product.targets.some(row => row.format !== 'manual' && validTarget(row)));
}

async function readPage(url: URL, fetchProvider: typeof fetch): Promise<string> {
  const response = await fetchProvider(url.href, {
    method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { Accept: 'text/html' },
  });
  if (response.status !== 200 || response.redirected || !response.body
    || Number(response.headers.get('content-length')) > byteLimit
    || !/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(() => {});
    throw new Error('No retailer page');
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let html = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > byteLimit) throw new Error('Retailer page too large');
    html += decoder.decode(chunk, { stream: true });
  }
  return html + decoder.decode();
}

function attributes(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [, key, double, single, bare] of text.matchAll(/\s([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
    const name = key.toLowerCase();
    if (fields.has(name)) throw new Error('Ambiguous attribute');
    fields.set(name, double ?? single ?? bare ?? '');
  }
  return fields;
}

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesSku(value: unknown, sku: string): boolean {
  return value === sku || (Number.isSafeInteger(value) && String(value) === sku);
}

// Thomann uses both flat metadata and a Product with one nested Offer.
// Never fill a missing field from another scope or combine two partial offers.
function microdataOffer(html: string, expectedProduct: Product, sku: string): Fields | undefined {
  type Owner = 'page' | 'product' | 'offer' | 'other';
  const scopes: { tag: string; owner: Owner }[] = [];
  const meta = new Map<string, string>();
  const titles: string[] = [];
  const tracked = new Set(['name', 'sku', 'price', 'priceCurrency', 'availability', 'offers']);
  let product = false;
  let offer = false;
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|template)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
  for (const match of html.matchAll(tags)) {
    const [, , closing, name, raw] = match;
    if (!name) continue;
    const tag = name.toLowerCase();
    const parent = scopes.at(-1);
    if (closing) {
      if (parent?.tag === tag) scopes.pop();
      continue;
    }
    const attrs = /\sitem(?:scope|type|prop)\b/i.test(raw) ? attributes(raw) : undefined;
    // itemprop is a list. A second price or stock value can share its tag with another property.
    const properties = attrs?.get('itemprop');
    // This reader does not decode HTML entities. An encoded character could hide a duplicate price.
    if (properties?.includes('&')) return;
    const keys = properties?.trim().split(/\s+/).filter(key => tracked.has(key));
    if (keys && keys.length > 1) return;
    const key = keys?.[0];
    let owner: Owner = parent?.owner ?? 'page';
    const scoped = attrs?.has('itemscope') || attrs?.has('itemtype') || key === 'offers';
    if (scoped) {
      const type = attrs?.get('itemtype')?.replace(/^https?:\/\/schema\.org\//, '');
      if (type === 'Product') {
        if (product || meta.size) return;
        product = true;
        owner = 'product';
      } else if (type === 'Offer' || key === 'offers') {
        if (offer || owner !== 'product' || key !== 'offers' || type !== 'Offer' ||
            meta.has('price') || meta.has('priceCurrency') || meta.has('availability')) return;
        offer = true;
        owner = 'offer';
      } else owner = 'other';
    }
    // Same-name wrappers must close before the enclosing scope closes.
    if (scoped || parent?.tag === tag) scopes.push({ tag, owner });
    if (!attrs || !key || key === 'offers') continue;
    if (key === 'name') {
      if (owner === 'other') continue;
      // Accept a literal meta value or plain text. Nested markup and entities need a manual check.
      let title = attrs.get('content');
      if (tag !== 'meta') {
        const start = match.index + match[0].length;
        const text = /^([^<]+)<\/([a-z0-9:-]+)\s*>/i.exec(html.slice(start, start + 512));
        if (!text || text[2].toLowerCase() !== tag) return;
        title = text[1];
      }
      if (!title?.trim() || title.includes('&')) return;
      titles.push(title);
      continue;
    }
    const expected = !product ? 'page' : key === 'sku' || !offer ? 'product' : 'offer';
    const link = key === 'availability';
    if (owner !== expected || meta.has(key) || tag !== (link ? 'link' : 'meta')) return;
    meta.set(key, attrs.get(link ? 'href' : 'content') ?? '');
  }
  const stock = stockStatus(meta.get('availability'));
  if (titles.some(title => conflictingVariant(expectedProduct, title, stock))) return;
  if (!scopes.length && meta.size === 4 && meta.get('sku') === sku) return Object.fromEntries(meta);
}

// A standalone offer or another product can refer to our SKU directly or
// reuse one of its IDs. Follow only the identity fields we accept below.
function conflictsWithSku(node: Fields, sku: string, ids: Set<string>): boolean {
  const pending: unknown[] = [node];
  while (pending.length) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const entry of value) pending.push(entry);
    } else if (record(value)) {
      if (matchesSku(value.sku, sku)) return true;
      if (typeof value['@id'] === 'string') ids.add(value['@id']);
      if (value.offers) pending.push(value.offers);
      if (value.itemOffered) pending.push(value.itemOffered);
    }
  }
  return false;
}

// JSON.parse silently keeps the last duplicate key. A valid JSON object has one
// unquoted colon per surviving property, even if a key uses a Unicode escape.
function readJsonLd(body: string): unknown {
  let properties = 0;
  let data: unknown;
  try {
    data = JSON.parse(body, (_, value) => {
      if (record(value)) properties += Object.keys(value).length;
      return value;
    });
  } catch {
    return undefined; // Ignore malformed, unrelated scripts.
  }
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    if (quoted && body[i] === '\\') i++;
    else if (body[i] === '"') quoted = !quoted;
    else if (!quoted && body[i] === ':' && --properties < 0) throw new Error('Ambiguous JSON-LD');
  }
  return data;
}

// Require a single Offer per matching Product. Ignore recommendations,
// price ranges, arbitrary nested objects and unrelated scripts.
function jsonLdOffer(html: string, expected: Product, sku: string, repeated = false): Fields | undefined {
  const matches: Fields[] = [];
  const conflictingIds = new Set<string>();
  const tags = /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi;
  for (const [, script, body] of html.matchAll(tags)) {
    if (script && attributes(script).get('type')?.toLowerCase() === 'application/ld+json') {
      const data = readJsonLd(body);
      // A graph can coexist with a product on the same node. Check both, including nested graphs.
      const nodes: unknown[] = [data];
      while (nodes.length) {
        const node = nodes.pop();
        if (Array.isArray(node)) {
          for (const entry of node) nodes.push(entry);
          continue;
        }
        if (!record(node)) continue;
        if (node['@graph']) nodes.push(node['@graph']);
        if (node['@type'] === 'Product' && matchesSku(node.sku, sku)) matches.push(node);
        else if (conflictsWithSku(node, sku, conflictingIds)) return;
      }
    }
  }
  // PROCAM emits two representations of the same offer. A different field
  // in either copy or an array of variants makes the observation ambiguous.
  if (matches.length > (repeated ? 2 : 1)) return;
  let result: Fields | undefined;
  for (const product of matches) {
    const offers = product.offers;
    const offer = Array.isArray(offers) && offers.length === 1 ? offers[0] : offers;
    if (!record(offer) || offer['@type'] !== 'Offer' || (offer.sku !== undefined && !matchesSku(offer.sku, sku))) return;
    // itemOffered may identify the product, but cannot introduce a second offer.
    const item = offer.itemOffered;
    if (offer.offers !== undefined || product.itemOffered !== undefined) return;
    if (item !== undefined && (!record(item) || !matchesSku(item.sku, sku)
      || item.offers !== undefined || item.itemOffered !== undefined
      || (item['@type'] !== undefined && item['@type'] !== 'Product'))) return;
    if ([product['@id'], offer['@id'], item?.['@id']].some(id => typeof id === 'string' && conflictingIds.has(id))) return;
    const stock = stockStatus(offer.availability);
    if ([product.name, offer.name, item?.name].some(name => conflictingVariant(expected, name, stock))) return;
    if (result && (cents(result.price) === null || cents(result.price) !== cents(offer.price)
      || result.priceCurrency !== offer.priceCurrency || result.availability !== offer.availability)) return;
    result = offer;
  }
  return result;
}

function cents(price: unknown): number | null {
  if (typeof price !== 'number' && typeof price !== 'string') return null;
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(price));
  if (!match) return null;
  return (Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))) || null;
}

function stockStatus(availability: unknown): RetailerSnapshot['stock'] {
  return availability === 'https://schema.org/InStock' || availability === 'http://schema.org/InStock'
    ? 'in_stock' : availability === 'https://schema.org/OutOfStock' || availability === 'http://schema.org/OutOfStock'
    ? 'out_of_stock' : 'unknown';
}

// Both formats must prove a single matching offer in the configured currency.
// No provider text or parsing error crosses this interface.
function observation(html: string, product: Product, source: Exclude<SellerTarget, { format: 'manual' }>)
  : Pick<RetailerSnapshot, 'priceCents' | 'stock'> | undefined {
  try {
    const offer = source.format === 'microdata' ? microdataOffer(html, product, source.sku)
      : jsonLdOffer(html, product, source.sku, source.repeated);
    if (offer?.priceCurrency !== source.currency) return;
    const priceCents = cents(offer.price);
    const stock = stockStatus(offer.availability);
    if (priceCents || stock !== 'unknown') return { priceCents, stock };
  } catch {
    return;
  }
}

export async function retailerSnapshots(cardId: string, fetchProvider = globalThis.fetch, catalog: readonly Product[] = products): Promise<RetailerSnapshot[]> {
  const product = catalog.find(row => row.id === cardId);
  if (!product) return [];
  return Promise.all(product.targets.filter(validTarget).map(async (source): Promise<RetailerSnapshot> => {
    const url = new URL(source.url);
    const row: RetailerSnapshot = {
      merchant: url.hostname.replace(/^www\./, ''), url: url.href, currency: source.currency,
      priceCents: null, stock: 'unknown', checkedAt: new Date().toISOString(),
    };
    if (source.format === 'manual' || !source.sku) return { ...row, reason: 'manual' };
    const html = await readPage(url, fetchProvider).catch(() => null);
    if (html === null) return { ...row, reason: 'unavailable' };
    const facts = observation(html, product, source);
    return facts ? { ...row, ...facts } : { ...row, reason: 'ambiguous' };
  }));
}
