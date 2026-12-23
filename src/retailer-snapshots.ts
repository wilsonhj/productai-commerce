import { readUniqueJson } from './unique-json.ts';
import { products, type SellerTarget } from './cards.ts';
import type { MerchantProduct } from './merchant-feeds.ts';
import { conflictingDetails, conflictingVariant } from './models.ts';
import { offerExpiry, deliveryKeys, deliveryTerms, type ObservationWindow } from './retailer-terms.ts';
import type { DeclaredCondition, RetailerSnapshot } from './contract.ts';
export type { RetailerSnapshot } from './contract.ts';

type Source = Exclude<SellerTarget, { format: 'manual' }>;
type Fields = Record<string, unknown>;
type LinkedIdentities = Map<string, Fields[]>;
type ObservedParts = { mpn?: string; gtin?: string };
type Identifiers = ObservedParts | { conflict: true };
type Snapshot = RetailerSnapshot & { identifiers?: Identifiers };
type ParsedOffer = { identifiers: Identifiers; expiry: number; price: unknown; priceCurrency: unknown; availability: unknown; isNew: boolean };
const gtinLengths = { gtin: [8, 12, 13, 14], gtin8: [8], gtin12: [12], gtin13: [13], gtin14: [14] };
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

// Date and Age both bound the same cached observation. Do not count Age twice.
function pageTime(headers: Headers, started: number) {
  const age = headers.get('age') ?? '0';
  const date = headers.get('date');
  if (!/^\d+$/.test(age)) return;
  const observed = Math.min(started - Number(age) * 1000, date === null ? started : Date.parse(date));
  if (Number.isFinite(observed) && started - observed < 86_400_000) return observed;
}

export async function readPage(url: URL, fetchProvider: typeof fetch, started: number,
  encoding: 'utf-8' | 'shift_jis' = 'utf-8') {
  const response = await fetchProvider(url.href, {
    method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { Accept: 'text/html' },
  });
  const observed = pageTime(response.headers, started);
  const type = response.headers.get('content-type') ?? '';
  if (observed === undefined || response.status !== 200 || response.redirected || !response.body
    || (response.url && response.url !== url.href)
    || (encoding === 'shift_jis' && !/^text\/html\s*;\s*charset\s*=\s*(?:"shift[_-]jis"|shift[_-]jis)\s*$/i.test(type))
    || Number(response.headers.get('content-length')) > byteLimit
    || !/^text\/html(?:\s*;|$)/i.test(type)) {
    void response.body?.cancel().catch(() => {});
    throw new Error('No retailer page');
  }
  const decoder = new TextDecoder(encoding, { fatal: encoding === 'shift_jis' });
  let bytes = 0;
  let html = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > byteLimit) throw new Error('Retailer page too large');
    html += decoder.decode(chunk, { stream: true });
  }
  return { html: html + decoder.decode(), observed };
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

// Scan both formats in the same HTML contexts. In particular a script inside a
// template or a string in a textarea is not metadata for the active page.
function* pageTags(html: string) {
  const tags = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
  let templates = 0;
  for (let match; (match = tags.exec(html));) {
    if (!match[2]) continue;
    const tag = match[2].toLowerCase();
    const closing = Boolean(match[1]);
    if (tag === 'template') {
      templates = Math.max(0, templates + (closing ? -1 : 1));
      continue;
    }
    const start = tags.lastIndex;
    let body: string | undefined;
    if (!closing && /^(?:script|style|textarea|title|noscript|iframe|xmp|noembed|noframes)$/.test(tag)) {
      const end = new RegExp('</' + tag + '\\s*>', 'gi');
      end.lastIndex = start;
      const close = end.exec(html);
      if (!close) return;
      tags.lastIndex = end.lastIndex;
      if (tag !== 'script') continue;
      body = html.slice(start, close.index);
    }
    if (!templates) yield { tag, closing, raw: match[3], start, body };
  }
}

// Normalize padding before comparing identifiers. An absent GTIN is fine;
// a supplied field must have a valid width and check digit.
function gtinIdentity(expected: string | undefined, rows: readonly (Fields | undefined)[]): string | undefined | null {
  let identity = expected?.padStart(14, '0');
  for (const fields of rows) {
    if (!fields) continue;
    for (const [key, lengths] of Object.entries(gtinLengths)) {
      if (!Object.hasOwn(fields, key)) continue;
      const value = fields[key];
      if (typeof value !== 'string' || !lengths.includes(value.length) || /[^0-9]/.test(value) || !/[1-9]/.test(value)) return null;
      const gtin = value.padStart(14, '0');
      let weighted = 0;
      for (let i = 0; i < gtin.length; i++) weighted += Number(gtin[i]) * (i % 2 === 0 ? 3 : 1);
      if (weighted % 10 !== 0 || (identity !== undefined && gtin !== identity)) return null;
      identity = gtin;
    }
  }
  return identity;
}

// Project only fields present in the validated offer. Catalog defaults, seller
// SKUs and shops using the UPC as Product.mpn cannot establish an observed MPN.
const notNew = new Map<string, DeclaredCondition>([
  ['UsedCondition', 'used'], ['RefurbishedCondition', 'refurbished'], ['DamagedCondition', 'damaged'],
  ['OpenBox', 'open_box'], ['OpenBoxCondition', 'open_box'],
]);
type Declare = (condition: DeclaredCondition | undefined) => void;

// What the data for one offer calls a unit that is not new. Values that disagree with each
// other, and values this reader does not know, declare nothing.
function declaredNotNew(values: unknown[]): DeclaredCondition | undefined {
  const kinds = new Set(values.map(value => {
    const id = record(value) ? value['@id'] : value;
    return typeof id === 'string' ? notNew.get(id.replace(/^https?:\/\/schema\.org\//, '')) : undefined;
  }));
  const [kind] = kinds;
  return kinds.size === 1 ? kind : undefined;
}

// The one offer a matching Product makes. itemOffered may identify the product, but cannot
// introduce a second offer.
function soleOffer(product: Fields, sku: string): { offer: Fields; item?: Fields } | undefined {
  const offers = product.offers;
  const offer = Array.isArray(offers) && offers.length === 1 ? offers[0] : offers;
  if (!record(offer) || offer['@type'] !== 'Offer' || (offer.sku !== undefined && !matchesSku(offer.sku, sku))) return;
  const item = offer.itemOffered;
  if (offer.offers !== undefined || product.itemOffered !== undefined) return;
  if (item !== undefined && (!record(item) || !matchesSku(item.sku, sku)
    || item.offers !== undefined || item.itemOffered !== undefined
    || (item['@type'] !== undefined && item['@type'] !== 'Product'))) return;
  return { offer, ...(record(item) && { item }) };
}

function observedIdentifiers(product: MerchantProduct, rows: Fields[]): Identifiers {
  const ids: ObservedParts = {};
  const parts = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(gtinLengths)) {
      if (typeof row[key] === 'string') ids.gtin ??= row[key];
    }
    if (product.mpn && row.mpn !== undefined) {
      const value = String(row.mpn);
      const part = value.replace(/[-/ ]/g, '').toUpperCase();
      if (product.mpn.test(part)) {
        parts.add(part);
        if (value.length <= 40) ids.mpn ??= value;
      }
    }
  }
  // A shared GTIN cannot resolve two distinct manufacturer part numbers.
  return parts.size > 1 ? { conflict: true } : ids;
}

function contradicts(product: MerchantProduct, source: Source, fields: Fields, stock: RetailerSnapshot['stock'], exception?: 'mpn' | 'name') {
  const { name, brand, model, mpn, itemCondition } = fields;
  const conflicts = (label: unknown) => 'verify' in product
    ? label !== undefined && label !== source.sku && label !== product.productName
    : conflictingVariant(product, label, stock, source.country);
  if (exception !== 'name' && conflicts(name)) return true;
  if (brand !== undefined) {
    const label = record(brand) ? brand.name : brand;
    if (typeof label !== 'string') return true;
    const normalized = label.trim().toLowerCase();
    if (normalized !== product.brand.toLowerCase() && normalized !== source.brandAlias?.toLowerCase()) return true;
  }
  if (model !== undefined) {
    const label = record(model) ? model.name : model;
    if (typeof label !== 'string' || conflicts(label)) return true;
  }
  if (exception !== 'mpn' && mpn !== undefined) {
    if (typeof mpn !== 'string' && !Number.isSafeInteger(mpn)) return true;
    // Without a catalog part number only the seller's exact SKU can corroborate it.
    if (product.mpn ? !product.mpn.test(String(mpn).replace(/[-/ ]/g, '')) : !matchesSku(mpn, source.sku)) return true;
  }
  if (itemCondition !== undefined) {
    const value = record(itemCondition) ? itemCondition['@id'] : itemCondition;
    if (typeof value !== 'string' || !/^(?:https?:\/\/schema\.org\/)?NewCondition$/.test(value)) return true;
  }
  return false;
}

// Thomann wraps a product description in a list of features. Keep all the
// text for restriction checks. An unfamiliar element, nested scope, entity or
// broken boundary leaves the listing manual. Never use description as identity.
function descriptionText(html: string, start: number) {
  // One German template omits the closing angle before its exclusion notice.
  const text = html.slice(start, start + 32768)
    .replaceAll('</a - nicht im Lieferumfang enthalten)', '</a> - nicht im Lieferumfang enthalten)');
  const stack = ['div'];
  let end = 0;
  let result = '';
  for (const match of text.matchAll(/<(\/?)([a-z0-9]+)\b([^<>]*)>/gi)) {
    const [, close, tag, attrs] = match;
    result += text.slice(end, match.index);
    if (!/^(?:div|ul|li|h2|span|a|button|svg|use)$/.test(tag) || /\bitem(?:prop|scope|type|ref)\b/i.test(attrs)) return;
    if (close) {
      if (attrs.trim() || stack.pop() !== tag) return;
      if (!stack.length) return result.includes('<') ? undefined : result.replaceAll('&nbsp;', ' ');
    } else stack.push(tag);
    if (tag !== 'a' && tag !== 'span') result += ' ';
    end = match.index + match[0].length;
  }
}

// Thomann uses both flat metadata and a Product with one nested Offer.
// Never fill a missing field from another scope or combine two partial offers.
function microdataOffer(html: string, expectedProduct: MerchantProduct, source: Source, window: ObservationWindow,
  declare: Declare): ParsedOffer | undefined {
  type Owner = 'brand' | 'page' | 'product' | 'offer' | 'other';
  const scopes: { tag: string; owner: Owner }[] = [];
  const meta = new Map<string, string>();
  const identities: Fields[] = [];
  const flatIdentities: Fields[] = [];
  const identityKeys = [...deliveryKeys, 'seller', 'offeredBy', 'name', 'model', 'mpn', 'brand', 'itemCondition', ...Object.keys(gtinLengths)];
  const tracked = new Set([...identityKeys, 'sku', 'price', 'priceCurrency', 'availability', 'offers']);
  let brand: 'flat' | 'pending' | 'named' | undefined;
  let isNew = false;
  let product = false;
  let offer = false;
  for (const { tag, closing, raw, start } of pageTags(html)) {
    if (tag === 'script') continue;
    const parent = scopes.at(-1);
    if (closing) {
      if (parent?.tag === tag) scopes.pop();
      continue;
    }
    if (parent?.owner === 'other') {
      if (parent.tag === tag) scopes.push({ tag, owner: 'other' });
      continue;
    }
    const attrs = /\sitem(?:scope|type|prop)\b/i.test(raw) ? attributes(raw) : undefined;
    // itemprop is a list. A second price or stock value can share its tag with another property.
    const properties = attrs?.get('itemprop');
    // This reader does not decode HTML entities. An encoded character could hide a duplicate price.
    if (properties?.includes('&')) return;
    let keys = properties?.trim().split(/\s+/).filter(key => tracked.has(key));
    // A seller can use a single value as both its SKU and part number.
    const sharedPartNumber = keys?.includes('sku') && keys.includes('mpn');
    if (sharedPartNumber) keys = keys?.filter(key => key !== 'mpn');
    if (keys && keys.length > 1) return;
    const key = keys?.[0];
    let owner: Owner = parent?.owner ?? 'page';
    const scoped = attrs?.has('itemscope') || attrs?.has('itemtype') || key === 'offers';
    if (owner === 'brand' && (scoped || (key && key !== 'name'))) return;
    if (key === 'brand') {
      if (brand) return;
      brand = scoped ? 'pending' : 'flat';
    }
    if (scoped) {
      const type = attrs?.get('itemtype')?.replace(/^https?:\/\/schema\.org\//, '');
      if (key === 'brand') {
        if (owner !== 'product' || !attrs?.has('itemscope')
          || !/^https?:\/\/schema\.org\/Brand$/.test(attrs.get('itemtype') ?? '')) return;
        owner = 'brand';
      } else if (type === 'Product') {
        if (product || meta.size) return;
        product = true;
        owner = 'product';
      } else if (type === 'Offer' || key === 'offers') {
        if (offer || owner !== 'product' || key !== 'offers' || type !== 'Offer' ||
            meta.has('price') || meta.has('priceCurrency') || meta.has('availability')) return;
        offer = true;
        owner = 'offer';
      } else if (type !== 'WebPage' || owner !== 'page') owner = 'other';
    }
    // Same-name wrappers must close before the enclosing scope closes.
    if (scoped || parent?.tag === tag) scopes.push({ tag, owner });
    if (!attrs || !key || key === 'offers' || (scoped && key === 'brand')) continue;
    if (identityKeys.includes(key)) {
      if (scoped) return;
      if (owner === 'other') continue;
      // Identity fields require literal metadata or plain text. Only a description can contain markup.
      let title = attrs.get('content');
      if (tag === 'link' && ['itemCondition', 'availableDeliveryMethod', 'businessFunction'].includes(key)) title = attrs.get('href');
      else if (key === 'description' && tag === 'div' && owner === 'product') title = descriptionText(html, start);
      else if (tag === 'time') title = attrs.get('datetime');
      else if (tag !== 'meta') {
        const text = /^([^<]+)<\/([a-z0-9:-]+)\s*>/i.exec(html.slice(start, start + 512));
        title = text?.[2].toLowerCase() === tag ? text[1] : undefined;
      }
      const literal = title?.trim() && !title.includes('&');
      // Flat metadata can describe its sole offer. For scoped offers, use the
      // Product and Offer scopes for condition, GTINs and delivery terms.
      if (owner === 'page' && (key === 'itemCondition' || Object.hasOwn(gtinLengths, key) || deliveryKeys.includes(key) || key === 'seller' || key === 'offeredBy')) {
        flatIdentities.push({ [key]: literal ? title : null });
        continue;
      }
      if (!literal) return;
      if (key === 'itemCondition') isNew = true;
      if (owner === 'brand') {
        if (brand !== 'pending') return;
        brand = 'named';
        identities.push({ brand: title });
      } else identities.push({ [key]: title });
      continue;
    }
    const expected = !product ? 'page' : key === 'sku' || !offer ? 'product' : 'offer';
    const link = key === 'availability';
    if (owner !== expected || meta.has(key) || tag !== (link ? 'link' : 'meta')) return;
    const value = attrs.get(link ? 'href' : 'content') ?? '';
    if (sharedPartNumber) identities.push({ mpn: value });
    meta.set(key, value);
  }
  const stock = stockStatus(meta.get('availability'));
  const identityFields = product ? identities : identities.concat(flatIdentities);
  const storefront = new URL(source.url);
  // Reaching here means the page scoped at most one Product and one Offer.
  if (!scopes.length && meta.get('sku') === source.sku) {
    declare(declaredNotNew(identityFields.flatMap(fields => fields.itemCondition === undefined ? [] : [fields.itemCondition])));
  }
  if (brand === 'pending' || gtinIdentity(expectedProduct.gtin12, identityFields) === null
    || identityFields.some(fields => contradicts(expectedProduct, source, fields, stock)
      || !deliveryTerms(fields, window, expectedProduct.productName, source.country)
      || (fields.seller !== undefined && !sellerName(fields.seller, storefront))
      || (fields.offeredBy !== undefined && !sellerName(fields.offeredBy, storefront)))) return;
  if (!scopes.length && meta.size === 4 && meta.get('sku') === source.sku) {
    const { priceCurrent, expiry } = offerExpiry(identityFields, window);
    return { identifiers: observedIdentifiers(expectedProduct, identityFields),
      expiry, price: priceCurrent ? meta.get('price') : null,
      priceCurrency: meta.get('priceCurrency'), availability: meta.get('availability'),
      isNew: isNew || (!product && flatIdentities.some(fields => Object.hasOwn(fields, 'itemCondition'))) };
  }
}

// Lists and JSON-LD value objects cannot establish a single exact SKU, but
// a mention of the requested SKU in one can still contradict another offer.
function mentionsSku(value: unknown, sku: string): boolean {
  const pending = [value];
  while (pending.length) {
    const entry = pending.pop();
    if (matchesSku(entry, sku)) return true;
    if (Array.isArray(entry)) {
      for (const item of entry) pending.push(item);
    } else if (record(entry)) {
      pending.push(entry['@value'], entry['@set'], entry['@list']);
    }
  }
  return false;
}

// Only a Product in a page or graph relationship may supply an offer. Nested
// identities under another seller's offer can disqualify it but cannot supply it.
function* matchingProducts(root: unknown, sku: string, conflictingIds: Set<string>, identityKey: (id: string) => string) {
  const pending = [{ node: root, identityOnly: false }];
  function related(fields: unknown, identityOnly: boolean) {
    if (!record(fields)) return;
    for (const key of ['@graph', '@included', 'mainEntity', 'hasVariant', 'isVariantOf']) {
      if (fields[key]) pending.push({ node: fields[key], identityOnly });
    }
  }
  while (pending.length) {
    const { node, identityOnly } = pending.pop()!;
    if (Array.isArray(node)) {
      for (const entry of node) pending.push({ node: entry, identityOnly });
      continue;
    }
    if (!record(node)) continue;
    // JSON-LD containers preserve the relationship, even under itemOffered.
    for (const key of ['@set', '@list']) {
      if (node[key]) pending.push({ node: node[key], identityOnly });
    }
    related(node, identityOnly);
    if (node.sku !== undefined && mentionsSku(node.sku, sku)) {
      if (identityOnly || node['@type'] !== 'Product' || !matchesSku(node.sku, sku)) throw new Error('Conflicting SKU');
      const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
      related(offer, true);
      if (record(offer)) related(offer.itemOffered, true);
      yield node;
      continue;
    }
    // A bare reference to the product is harmless. A second definition is ambiguous.
    if (typeof node['@id'] === 'string' && (identityOnly || Object.keys(node).length > 1)) {
      conflictingIds.add(identityKey(node['@id']));
    }
    for (const key of ['offers', 'itemOffered']) {
      if (node[key]) pending.push({ node: node[key], identityOnly: true });
    }
  }
}

function readJsonLd(body: string, identityKey: (id: string) => string, identities: LinkedIdentities): unknown {
  return readUniqueJson(body, value => {
    if (typeof value['@id'] !== 'string') return;
    const id = identityKey(value['@id']);
    const definitions = identities.get(id);
    if (definitions) definitions.push(value);
    else identities.set(id, [value]);
  });
}

const bareSellerHost = /^(?:[a-z0-9-]+\.)+[a-z]{2,}\.?(?=[:/?#]|$)/i;
const sellerLinkPrefix = /^(?:[a-z][a-z0-9+.-]*:|[\\/#]|\.{1,2}\/)/i;

// Compare the parsed hosts to the reviewed storefront, allowing its www alias.
function storefrontLink(value: unknown, storefront: URL): URL | null {
  const link = record(value) ? value['@id'] : value;
  if (typeof link !== 'string' || !link.trim() || /[\s\\]/.test(link.trim())) return null;
  const address = link.trim();
  const parsed = URL.parse(bareSellerHost.test(address) ? '//' + address : address, storefront);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    || parsed.username || parsed.password || parsed.port
    || parsed.hostname.replace(/^www\./, '') !== storefront.hostname.replace(/^www\./, '')) return null;
  return parsed;
}

function localIdentifier(value: unknown, storefront: URL): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (/^_:[\w.-]+$/.test(id)) return id; // A JSON-LD blank-node identifier is local.
  return storefrontLink(id, storefront)?.href ?? null;
}

function sellerName(name: unknown, storefront: URL) {
  if (typeof name !== 'string') return false;
  const label = name.trim().toLowerCase().replace(/[ ’']/g, '');
  const host = storefront.hostname.replace(/^www\./, '');
  const store = host.replace(/^us\./, '').split('.')[0];
  if (host === 'abt.com' && label === 'abtelectronics') return true;
  if (host === 'glazerscamera.com' && label === 'glazer&#39;scamera') return true;
  return label === host || label === store || label === store + 'store';
}

type Resolve = (id: unknown) => Fields | undefined;

function conflictingSeller(seller: unknown, storefront: URL, resolve: Resolve): boolean {
  if (seller === undefined) return false;
  if (typeof seller === 'string') {
    if (sellerName(seller, storefront)) return false;
    if (!sellerLinkPrefix.test(seller) && !bareSellerHost.test(seller)) return true;
    // A storefront URL can stand alone, but a linked organization must agree.
    if (/^https?:\/\//i.test(seller) && !seller.includes('#') && !resolve(seller)) return !storefrontLink(seller, storefront);
    seller = { '@id': seller };
  }
  if (!record(seller)) return true;
  // An ID alone must resolve to one local seller with a name or storefront URL.
  const party = seller['@id'] === undefined ? seller : resolve(seller['@id']);
  if (!party || (party.name === undefined && party.url === undefined)) return true;
  return (party.name !== undefined && !sellerName(party.name, storefront))
    || (party.url !== undefined && !storefrontLink(party.url, storefront))
    || party['@list'] !== undefined || party['@set'] !== undefined;
}

function conflictingLinks(fields: Fields, product: MerchantProduct, storefront: URL, resolve: Resolve): boolean {
  if (fields.url !== undefined) {
    const page = storefrontLink(fields.url, storefront);
    if (!page || page.pathname !== storefront.pathname || conflictingDetails(product.productName, decodeURIComponent(page.pathname))) return true;
    for (const [key, value] of page.searchParams) {
      if (/^(?:item_?)?condition$/i.test(key) && !/^new(?:condition)?$/i.test(value)) return true;
    }
  }
  return conflictingSeller(fields.seller, storefront, resolve) || conflictingSeller(fields.offeredBy, storefront, resolve);
}

// Require a single Offer per matching Product. Ignore recommendations,
// price ranges, arbitrary nested objects and unrelated scripts.
function jsonLdOffer(html: string, expected: MerchantProduct, source: Extract<Source, { format: 'json-ld' }>, window: ObservationWindow,
  declare: Declare): ParsedOffer | undefined {
  const { sku, repeated, mpnIsGtin, placeholderOfferName } = source;
  const gtin = expected.gtin12;
  const storefront = new URL(source.url);
  const mpnAlias = mpnIsGtin === 'unpadded' ? gtin?.replace(/^0+/, '') : mpnIsGtin && gtin;
  const matches: Fields[] = [];
  const identities: LinkedIdentities = new Map();
  const conflictingIds = new Set<string>();
  // Resolve local references against the page. Opaque IDs can still conflict by exact spelling.
  const identityKey = (id: string) => localIdentifier(id, storefront) ?? id;
  for (const { body, raw } of pageTags(html)) {
    if (body && attributes(raw).get('type')?.toLowerCase() === 'application/ld+json') {
      for (const product of matchingProducts(readJsonLd(body, identityKey, identities), sku, conflictingIds, identityKey)) {
        matches.push(product);
        if (matches.length > (repeated ? 2 : 1)) return;
      }
    }
  }
  // Read before the checks below, which refuse any condition but new.
  declare(declaredNotNew(matches.flatMap(product => {
    const sole = soleOffer(product, sku);
    // A copy without one offer of its own leaves the listing undeclared.
    if (!sole) return [null];
    return [product.itemCondition, sole.offer.itemCondition, sole.item?.itemCondition].filter(value => value !== undefined);
  })));
  const resolve = (reference: unknown) => {
    const id = localIdentifier(reference, storefront);
    const definitions = id ? identities.get(id) : undefined;
    if (definitions && definitions.length > 1) {
      // Abt repeats its Organization as a four-field summary and a full
      // definition. Only this exact local identity may be repeated.
      if (id !== 'https://www.abt.com/#organization' || definitions.length !== 2
        || !definitions.some(row => Object.keys(row).length === 4)
        || !definitions.every(row => row['@type'] === 'Organization' && row['@id'] === id
          && row.name === 'Abt Electronics' && row.url === 'https://www.abt.com/')) {
        throw new Error('Ambiguous linked identity');
      }
    }
    return definitions?.[0];
  };
  // PROCAM emits two representations of the same offer. A different field
  // in either copy or an array of variants makes the observation ambiguous.
  let result: Fields | undefined;
  const checked = new Set<Fields>();
  let priceCurrent = true;
  let expiry = Infinity;
  let observedGtin = gtin;
  const validated: Fields[] = [];
  let isNew = false;
  for (const product of matches) {
    const sole = soleOffer(product, sku);
    if (!sole) return;
    const { offer, item } = sole;
    if ('verify' in expected && !expected.verify(product, offer)) return;
    const stock = stockStatus(offer.availability);
    const records = item ? [product, offer, item] : [product, offer];
    const models = records.map(fields => fields.model).filter(record);
    for (const model of models) {
      if (model.model !== undefined || (model.sku !== undefined && !matchesSku(model.sku, sku))
        || contradicts(expected, source, model, stock)) return;
    }
    records.push(...models);
    for (const fields of records) {
      const terms = deliveryTerms(fields, window, expected.productName, source.country, resolve);
      if (!terms || conflictingLinks(fields, expected, storefront, resolve)) return;
      const bounds = offerExpiry(terms, window);
      expiry = Math.min(expiry, bounds.expiry);
      if (!bounds.priceCurrent) priceCurrent = false;
      checked.add(fields);
      if (record(fields.brand)) checked.add(fields.brand);
    }
    const identity = gtinIdentity(observedGtin, records);
    if (identity === null) return;
    observedGtin = identity;
    validated.push(...records);
    // These shops publish the camera UPC in Product.mpn. Never accept it as
    // the seller SKU or in place of an Offer's manufacturer part number.
    const alias = mpnAlias && product.mpn === mpnAlias && typeof product.name === 'string';
    // Pictureline's placeholder requires both identifiers and a named product.
    const placeholder = placeholderOfferName && offer.name === placeholderOfferName && gtin && offer.gtin12 === gtin
      && matchesSku(offer.sku, sku) && typeof product.name === 'string';
    // Exact-product adapters already checked the full seller title.
    const exception = 'verify' in expected ? 'name' : alias ? 'mpn' : undefined;
    if (contradicts(expected, source, product, stock, exception)
      || contradicts(expected, source, offer, stock, placeholder ? 'name' : undefined)
      || (item && contradicts(expected, source, item, stock))) return;
    isNew ||= product.itemCondition !== undefined || offer.itemCondition !== undefined;
    // Compare what the copies mean, not how they are written. conflictingLinks has already required each copy's
    // seller and offeredBy to name this storefront or be absent, so the copies cannot disagree on the seller.
    if (result && (cents(result.price) === null || cents(result.price) !== cents(offer.price)
      || result.priceCurrency !== offer.priceCurrency || !sameAvailability(result.availability, offer.availability))) return;
    result = offer;
  }
  // JSON-LD merges all definitions of an ID, even under an unrelated key.
  // Only the representations checked above may define this listing.
  for (const fields of checked) {
    const id = fields['@id'];
    if (typeof id !== 'string') continue;
    const key = identityKey(id);
    if (conflictingIds.has(key) || identities.get(key)?.some(node => !checked.has(node))) return;
  }
  return result && { identifiers: observedIdentifiers(expected, validated),
    expiry, price: priceCurrent ? result.price : null,
    priceCurrency: result.priceCurrency, availability: result.availability, isNew };
}

function cents(price: unknown): number | null {
  if (typeof price !== 'number' && typeof price !== 'string') return null;
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(price));
  if (!match) return null;
  return (Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))) || null;
}

// A sold-out or discontinued offer cannot be ordered, so it holds the listing like any other missing stock.
// Only a full schema.org identifier establishes stock; a bare name can still withhold it.
function stockStatus(availability: unknown): RetailerSnapshot['stock'] {
  return availability === 'https://schema.org/InStock' || availability === 'http://schema.org/InStock'
    ? 'in_stock' : typeof availability === 'string' && /^(?:https?:\/\/schema\.org\/)?(?:OutOfStock|SoldOut|Discontinued)$/.test(availability)
    ? 'out_of_stock' : 'unknown';
}

// An in-store-only offer is not an online sale, like a pickup-only delivery method. Leave it for manual review.
function inStoreOnly(availability: unknown) {
  return typeof availability === 'string' && /^(?:https?:\/\/schema\.org\/)?InStoreOnly$/.test(availability);
}

// Unknown is a display state. Two unresolved values (e.g. PreOrder and BackOrder) must still agree.
function sameAvailability(first: unknown, second: unknown) {
  const stock = stockStatus(first);
  return stock === 'unknown' ? first === second : stock === stockStatus(second);
}

// Both formats must prove a single matching offer in the configured currency.
// No provider text or parsing error crosses this interface.
function observation(html: string, product: MerchantProduct, source: Source, window: ObservationWindow, includeIdentifiers: boolean,
  declare: Declare)
  : Pick<Snapshot, 'priceCents' | 'stock' | 'condition' | 'expiresAt' | 'identifiers'> | undefined {
  try {
    const offer = source.format === 'microdata' ? microdataOffer(html, product, source, window, declare)
      : jsonLdOffer(html, product, source, window, declare);
    if (offer?.priceCurrency !== source.currency || inStoreOnly(offer.availability)) return;
    const priceCents = cents(offer.price);
    const stock = stockStatus(offer.availability);
    if (priceCents || stock !== 'unknown') return { priceCents, stock, ...(offer.isNew === true && { condition: 'new' }),
      ...(includeIdentifiers && { identifiers: offer.identifiers }),
      ...(Number.isFinite(offer.expiry) && { expiresAt: new Date(offer.expiry).toISOString() }) };
  } catch {
    return;
  }
}

// The standalone check covers the full card. Research and case searches request
// only the storefronts for the selected markets, before opening any connection.
export type StorefrontScope = { countries: readonly string[]; includeExports: boolean };
export type ReadCatalog = (id: string, scope: StorefrontScope) => Promise<RetailerSnapshot[]>;

export function retailerSnapshotsForMarkets(cardId: string, scope: StorefrontScope) {
  return retailerSnapshots(cardId, globalThis.fetch, products, scope);
}

export async function retailerSnapshots(cardId: string, fetchProvider = globalThis.fetch,
  catalog: readonly MerchantProduct[] = products, scope?: StorefrontScope, includeIdentifiers = false): Promise<Snapshot[]> {
  const product = catalog.find(row => row.id === cardId);
  if (!product) return [];
  const targets = product.targets.filter(validTarget).filter(row =>
    (!scope || (scope.countries.includes(row.country ?? 'US') && (!row.exportFrom || scope.includeExports))));
  return Promise.all(targets.map(source => snapshot(product, source, fetchProvider, Date.now(), Date.now, includeIdentifiers)));
}

// Why an approved page gave no stock observation: no current copy was read, the page stated
// no stock, or its data did not identify a single offer for this model.
export type StockMiss = 'not_loaded' | 'not_stated' | 'unconfirmed';

// Approval belongs to the caller. A single approved page must still match its
// catalog SKU, can never redirect, and supplies no price or condition claim.
export async function deliverySnapshot(cardId: string, url: string, sku: string, fetchProvider: typeof fetch, now: () => number,
  missed?: (why: StockMiss) => void) {
  const product = products.find(row => row.id === cardId);
  const source = product?.targets.find(target => target.format !== 'manual' && target.url === url
    && target.sku === sku && !target.exportFrom && validTarget(target));
  if (!product || !source) return;
  const started = now();
  const row = await snapshot(product, source, fetchProvider, started, now);
  if (row.stock === 'unknown') {
    missed?.(row.reason === 'unavailable' ? 'not_loaded' : row.reason ? 'unconfirmed' : 'not_stated');
    return;
  }
  const { merchant, currency, stock } = row;
  return { merchant, url, currency, stock, priceCents: null, checkedAt: new Date(started).toISOString(), observedAt: row.checkedAt };
}

async function snapshot(product: MerchantProduct, source: SellerTarget, fetchProvider: typeof fetch,
  started: number, now = Date.now, includeIdentifiers = false): Promise<Snapshot> {
  const url = new URL(source.url);
  const row = {
    merchant: url.hostname.replace(/^www\./, ''), url: url.href, currency: source.currency,
    ...(source.exportFrom && { exportFrom: source.exportFrom }),
    priceCents: null, stock: 'unknown' as const, checkedAt: new Date(started).toISOString(),
  };
  if (source.format === 'manual' || !source.sku) return { ...row, reason: 'manual' };
  const page = await readPage(url, fetchProvider, started).catch(() => null);
  const retrieved = now();
  if (!page || retrieved - page.observed >= 86_400_000) return { ...row, reason: 'unavailable' };
  let declared: DeclaredCondition | undefined;
  const facts = observation(page.html, product, source, { observed: page.observed, retrieved }, includeIdentifiers,
    condition => { declared = condition; });
  return facts ? { ...row, ...facts, checkedAt: new Date(page.observed).toISOString() }
    : { ...row, reason: 'ambiguous', ...(declared && { declaredCondition: declared }) };
}
