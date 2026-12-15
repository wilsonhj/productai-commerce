import { cards } from './cards.ts';

export type RetailerSnapshot = {
  merchant: string;
  url: string;
  currency: 'USD' | 'EUR' | 'GBP';
  priceCents: number | null;
  stock: 'in_stock' | 'out_of_stock' | 'unknown';
  checkedAt: string;
};

type Source = Pick<RetailerSnapshot, 'url' | 'currency'> & { sku?: string; microdata?: boolean };
type Fields = Record<string, unknown>;
const byteLimit = 4 * 1024 * 1024;

// A link without a configured lookup SKU is for manual checkout only. No request uses shopper input.
function sources(cardId: string): Source[] {
  const card = cards.find(entry => entry.id === cardId);
  if (!card) return [];
  const us = (url: string, sku?: string): Source => ({ url, currency: 'USD', sku });
  const camera = (adorama: string, sku?: string) => [
    us(card.retailerUrl), us('https://www.adorama.com/' + adorama), us(card.sourceUrl, sku),
  ];
  switch (card.id) {
    case 'scarlett-2i2': return [us(card.retailerUrl, '1500000401653'), us(card.sourceUrl, 'MOSC0033')];
    case 'scarlett-solo': return [us(card.retailerUrl, '1500000401654'), us(card.sourceUrl, 'MOSC0032')];
    case 'sony-a7-v': return camera('sony-alpha-a7-v-mirrorless-camera/p/isoa7m5');
    case 'canon-r6-iii': return camera('canon-eos-r6-mark-iii-mirrorless-camera-body-only/p/car6m3');
    case 'nikon-z6-iii': return camera('nikon-z6iii-mirrorless-camera/p/nkz6m3', '1890');
    case 'nord-electro-7-hp': return [
      us(card.retailerUrl, '1500000477627'),
      { url: 'https://www.andertons.co.uk/nord-electro-7-hp-stage-piano/', currency: 'GBP', sku: 'NOR0055' },
      { url: 'https://www.thomann.de/de/clavia_nord_electro_7_hp.htm', currency: 'EUR', sku: '634971', microdata: true },
      { url: 'https://www.thomannmusic.com/clavia_nord_electro_7_hp.htm', currency: 'USD', sku: '634971', microdata: true },
    ];
    default: return [];
  }
}

// Show link-only groups immediately, without spending a lookup.
export function retailerPlan(cardId: string) {
  const rows = sources(cardId);
  return { automatic: rows.some(row => row.sku), links: rows.map(row => row.url) };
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
  for (const [, key, double, single, bare] of text.matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)) {
    const name = key.toLowerCase();
    if (fields.has(name)) throw new Error('Ambiguous attribute');
    fields.set(name, double ?? single ?? bare);
  }
  return fields;
}

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesSku(value: unknown, sku: string): boolean {
  return value === sku || (Number.isSafeInteger(value) && String(value) === sku);
}

// Accept one matching Product and its own single Offer. Ignore recommendations,
// price ranges, arbitrary nested objects and unrelated scripts.
function offerFields(html: string, sku: string, microdata: boolean): Fields | undefined {
  const meta = new Map<string, string>();
  const products: Fields[] = [];
  const tags = /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)|<(meta|link)\b([^>]*)>/gi;
  for (const [, script, body, tag, raw] of html.matchAll(tags)) {
    if (microdata && tag) {
      const attrs = attributes(raw);
      const key = attrs.get('itemprop');
      if (!key || !['sku', 'price', 'priceCurrency', 'availability'].includes(key)) continue;
      const link = key === 'availability';
      if (meta.has(key) || tag.toLowerCase() !== (link ? 'link' : 'meta')) return;
      meta.set(key, attrs.get(link ? 'href' : 'content') ?? '');
    } else if (!microdata && script && attributes(script).get('type')?.toLowerCase() === 'application/ld+json') {
      let data: unknown;
      try { data = JSON.parse(body); } catch { continue; }
      const nodes = record(data) && Array.isArray(data['@graph']) ? data['@graph'] : Array.isArray(data) ? data : [data];
      for (const node of nodes) {
        if (record(node) && node['@type'] === 'Product' && matchesSku(node.sku, sku)) products.push(node);
      }
    }
  }
  if (microdata) return meta.size === 4 && meta.get('sku') === sku ? Object.fromEntries(meta) : undefined;
  if (products.length !== 1) return;
  const offers = products[0].offers;
  const offer = Array.isArray(offers) && offers.length === 1 ? offers[0] : offers;
  if (!record(offer) || offer['@type'] !== 'Offer' || (offer.sku !== undefined && !matchesSku(offer.sku, sku))) return;
  return offer;
}

function cents(price: unknown): number | null {
  if (typeof price !== 'number' && typeof price !== 'string') return null;
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(price));
  if (!match) return null;
  return (Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))) || null;
}

export async function retailerSnapshots(cardId: string, fetchProvider = globalThis.fetch): Promise<RetailerSnapshot[]> {
  return Promise.all(sources(cardId).map(async source => {
    const url = new URL(source.url);
    const row: RetailerSnapshot = {
      merchant: url.hostname.replace(/^www\./, ''), url: url.href, currency: source.currency,
      priceCents: null, stock: 'unknown', checkedAt: new Date().toISOString(),
    };
    if (!source.sku || url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) return row;
    try {
      const html = await readPage(url, fetchProvider);
      const offer = offerFields(html, source.sku, source.microdata ?? false);
      if (offer?.priceCurrency !== source.currency) return row;
      row.priceCents = cents(offer.price);
      if (offer.availability === 'https://schema.org/InStock' || offer.availability === 'http://schema.org/InStock') row.stock = 'in_stock';
      if (offer.availability === 'https://schema.org/OutOfStock' || offer.availability === 'http://schema.org/OutOfStock') row.stock = 'out_of_stock';
    } catch {
      // A blocked, malformed or unavailable page is still a link the shopper can check.
    }
    return row;
  }));
}
