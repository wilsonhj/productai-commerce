import { modelRelation } from '../models.ts';

type Fields = Record<string, unknown>;
function record(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Retailer SKUs, manufacturer part numbers and UPCs are distinct. PROCAM
// sometimes uses the UPC in Product.mpn, but never in the offer's part field.
const products = new Map<string, { brand: string; part: string; upc?: string }>([
  ['sony-a7-v', { brand: 'Sony', part: 'ILCE7M5B', upc: '027242934061' }],
  ['canon-r6-iii', { brand: 'Canon', part: '7084C002', upc: '013803385540' }],
  ['nikon-z6-iii', { brand: 'Nikon', part: '1890', upc: '018208018901' }],
  ['scarlett-2i2', { brand: 'Focusrite', part: 'MOSC0033' }],
  ['scarlett-solo', { brand: 'Focusrite', part: 'MOSC0032' }],
  ['nord-electro-7-hp', { brand: 'Nord', part: 'ELECTRO7HP' }],
]);

const normalized = (text: string) => text.replace(/[-/ ]/g, '').toUpperCase();
const host = (page: URL) => page.hostname.replace(/^www\./, '');
function sameStore(value: unknown, page: URL) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false;
  const link = URL.parse(value);
  return !!link && !link.username && !link.password && !link.port && host(link) === host(page);
}

function sellerMatches(value: unknown, page: URL) {
  // A free-standing graph reference or a list of sellers needs manual review.
  const seller = record(value) ? value : { name: value };
  const { name, url } = seller;
  if (url !== undefined && !sameStore(url, page)) return false;
  if (seller['@id'] !== undefined && !sameStore(seller['@id'], page)) return false;
  if (name === undefined) return url !== undefined;
  if (typeof name !== 'string') return false;
  const label = name.trim().toLowerCase().replace(/[ ’']/g, '');
  const store = host(page);
  return label === store || label === store.replace(/^us\./, '').split('.')[0] || sameStore(name, page);
}

function matchesName(name: unknown, cardId: string, part: string) {
  const text = record(name) ? name.name : name;
  if (typeof text !== 'string') return false;
  if (normalized(text) === part) return true;
  const words = text.replace(/[-_]/g, ' ');
  const tokens = new Set(words.toUpperCase().split(/[^A-Z0-9]+/));
  for (const [id, other] of products) {
    if (id === cardId) continue;
    if (tokens.has(other.part) || (other.brand !== products.get(cardId)?.brand && tokens.has(other.brand.toUpperCase()))) return false;
  }
  if (/\b(?:used|renewed|refurb(?:ished)?|like new|not new|pre ?owned|open ?box|b stock|kits?|bundles?|demo|gebraucht)\b/i.test(words)) return false;
  if (cardId.startsWith('scarlett-')) {
    const model = cardId === 'scarlett-2i2' ? '2i2' : 'solo';
    const models = words.toLowerCase().match(/\b(?:solo|\d+i\d+)\b/g);
    return /\bscarlett\b/i.test(words) && !!models?.every(value => value === model)
      && !/\b(?:[1235-9](?:st|nd|rd|th) gen(?:eration)?|gen(?:eration)? [1235-9]|studio)\b/i.test(words);
  }
  return modelRelation(text, cardId) === 'matching_title';
}

function agrees(fields: Fields, cardId: string, sku: string, page: URL) {
  const product = products.get(cardId);
  if (!product) return false;
  const { brand, name, model, itemCondition, seller, mpn } = fields;
  if (seller !== undefined && !sellerMatches(seller, page)) return false;
  if (fields.url !== undefined) {
    const link = typeof fields.url === 'string' && URL.parse(fields.url);
    if (!link || !sameStore(fields.url, page) || link.pathname !== page.pathname) return false;
  }
  if (itemCondition !== undefined) {
    const state = record(itemCondition) ? itemCondition['@id'] : itemCondition;
    if (typeof state !== 'string' || !/^(?:https?:\/\/schema\.org\/)?NewCondition$/.test(state)) return false;
  }
  if (brand !== undefined) {
    const text = record(brand) ? brand.name : brand;
    if (typeof text !== 'string' || text.trim().toLowerCase().replace(/^clavia nord$/, 'nord') !== product.brand.toLowerCase()) return false;
  }
  if (name !== undefined && !matchesName(name, cardId, product.part)) return false;
  if (model !== undefined && !matchesName(model, cardId, product.part)) return false;
  if (mpn !== undefined) {
    if (typeof mpn !== 'string' && !Number.isSafeInteger(mpn)) return false;
    const alias = host(page) === 'procam.com' && fields['@type'] === 'Product' && name && mpn === product.upc;
    if (!alias && normalized(String(mpn)) !== product.part && !(product.brand === 'Nord' && mpn === sku)) return false;
  }
  for (const key of ['gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14']) {
    const value = fields[key];
    if (value === undefined) continue;
    if (!product.upc || typeof value !== 'string' || !/^\d{12,14}$/.test(value)
      || (key !== 'gtin' && key !== 'gtin' + value.length)
      || value.padStart(14, '0') !== product.upc.padStart(14, '0')) return false;
  }
  return true;
}

// JSON.parse keeps only the last copy of a key. Each unquoted colon must
// correspond to one surviving property, even for escaped key names.
function unambiguousJson(body: string): unknown {
  let fields = 0;
  const data: unknown = JSON.parse(body, (_, value) => {
    if (record(value)) fields += Object.keys(value).length;
    return value;
  });
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    if (quoted && body[i] === '\\') i++;
    else if (body[i] === '"') quoted = !quoted;
    else if (!quoted && body[i] === ':' && --fields < 0) throw new Error('Ambiguous metadata');
  }
  return data;
}

// This is a veto on a page already accepted by the worksheet reader. It
// never supplies its own stock, infers a price, or fetches a seller link.
export function matchesListing(html: string, cardId: string, sku: string, url: string) {
  const page = new URL(url);
  if (host(page) === 'thomann.de') {
    // Keep microdata with ambiguous nested sellers or identities manual.
    for (const [, attrs] of html.matchAll(/<[a-z][\w:-]*\b([^<>]*\sitemprop\s*=[^<>]*)>/gi)) {
      const fields = new Map<string, string>();
      for (const [, key, quoted, single, bare] of attrs.matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
        fields.set(key.toLowerCase(), quoted ?? single ?? bare);
      }
      for (const key of fields.get('itemprop')?.split(/\s+/) ?? []) {
        if (!/^(?:name|model|mpn|brand|seller|itemCondition|gtin\d*)$/.test(key)) continue;
        const value = fields.get('content') ?? fields.get('href');
        if (!value || !agrees({ [key]: value }, cardId, sku, page)) return false;
      }
    }
    return true;
  }
  let found = false;
  const scripts = /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi;
  for (const [, attrs, body] of html.matchAll(scripts)) {
    if (!attrs || !/\stype\s*=\s*["']?application\/ld\+json["']?(?:\s|$)/i.test(attrs)) continue;
    const data = unambiguousJson(body);
    const nodes = record(data) && Array.isArray(data['@graph']) ? data['@graph'] : Array.isArray(data) ? data : [data];
    for (const node of nodes) {
      if (!record(node) || node['@type'] !== 'Product' || String(node.sku) !== sku) continue;
      const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
      if (!record(offer) || !agrees(node, cardId, sku, page) || !agrees(offer, cardId, sku, page)) return false;
      if (offer.offers !== undefined || node.itemOffered !== undefined) return false;
      const item = offer.itemOffered;
      if (record(item) && (item.offers !== undefined || item.itemOffered !== undefined || !agrees(item, cardId, sku, page))) return false;
      found = true;
    }
  }
  return found;
}
