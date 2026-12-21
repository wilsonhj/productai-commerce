import { products, type Product, type SellerTarget } from './cards.ts';
import { retailerSnapshots, type ReadCatalog } from './retailer-snapshots.ts';

// Reviewed listings can participate in a requested check without publishing
// a recommendation card. No item field becomes an address or request header.
export type FeedItem = {
  name: string; partNumber?: string; variant?: string; condition: string; market: string; currency: string;
};

type ExactProduct = {
  id: string; productName: string; brand: string; mpn: RegExp; gtin12: string;
  targets: SellerTarget[];
  matches: (item: FeedItem) => boolean;
  // Check the complete seller definition, including variant-specific fields.
  verify: (fields: Record<string, unknown>, offer: Record<string, unknown>) => boolean;
};
export type MerchantProduct = Product | ExactProduct;

function macbook(chip: 'M5 Pro' | 'M6', part: string, gtin12: string, cores: number, gpu: number, page: number): ExactProduct {
  const name = `Apple MacBook Pro Laptop 14.2-Inch ${chip} Chip ${cores}-Core CPU ${gpu}-Core GPU 24GB RAM 1TB SSD in Silver`;
  const code = part.replace('/', '');
  const mpn = new RegExp('^' + code + '$', 'i');
  const url = 'https://www.abt.com/' + name.replaceAll(' ', '-') + '-' + code + '/p/' + page + '.html';
  const specs = new Map<string, string | number>([
    ['Processor Core', cores], ['Processor Model', 'Apple ' + chip], ['System Memory (RAM)', '24GB'],
    ['Storage Size', '1TB'], ['Screen Size', 14.2], ['Color', 'Silver'],
  ]);
  const optional = new Map<string, string>([
    ['Processor Type', 'Apple ' + chip], ['Storage Type', 'SSD'], ['Processor Manufacturer', 'Apple'],
    ['Graphics Card (GPU)', 'Apple ' + chip + (chip === 'M6' ? ' Chip' : '') + ' (' + gpu + '-Core)'],
  ]);

  function matchesText(value: unknown, product: boolean) {
    if (value === undefined) return true;
    if (typeof value !== 'string') return false;
    let text = value.normalize('NFKC').toUpperCase().replace(/[\s–‑-]+/g, ' ');
    // The product overview describes both chips in this family. That wording
    // cannot establish the configuration or qualify an individual offer.
    if (product && chip === 'M5 Pro') text = text.replace('M5 PRO OR M5 MAX', 'M5 PRO');
    for (const [label] of text.matchAll(/\bM\d+(?: ?(?:PRO|MAX|ULTRA))?\b/g)) {
      if (label.replace(' ', '') !== chip.toUpperCase().replace(' ', '')) return false;
    }
    for (const [label] of text.matchAll(/\b[A-Z0-9]{5}LL\/?A\b/g)) {
      if (!mpn.test(label.replace('/', ''))) return false;
    }
    for (const [, count, component] of text.matchAll(/\b(\d+) CORE (CPU|GPU)\b/g)) {
      if (Number(count) !== (component === 'CPU' ? cores : gpu)) return false;
    }
    for (const [, count, unit] of text.matchAll(/(\d+(?:\.\d+)?) ?(MB|GB|TB|INCH(?:ES)?\b|["″])/g)) {
      if (unit === 'GB' && count === '24') continue;
      if (unit === 'TB' && count === '1') continue;
      if (!unit.endsWith('B') && (count === '14' || count === '14.2')) continue;
      return false;
    }
    return !/\b(?:BLACK|GR[EA]Y|BLUE|GOLD|MIDNIGHT|STARLIGHT|AIR)\b/.test(text);
  }

  function matchesConfiguration(row: Record<string, unknown>, product = false) {
    if ((row.color !== undefined && row.color !== 'Silver') || (row.model !== undefined && row.model !== part)
      || !matchesText(row.description, product) || !matchesText(row.title, false)
      || ['size', 'memory', 'ram', 'storage', 'processor', 'chip', 'configuration', 'variant'].some(key => key in row)) return false;
    const props = row.additionalProperty;
    if (props === undefined) return !product;
    if (!Array.isArray(props)) return false;
    const seen = new Set<string>();
    for (const prop of props) {
      if (!prop || typeof prop.name !== 'string' || seen.has(prop.name)) return false;
      seen.add(prop.name);
      const expected = specs.get(prop.name) ?? optional.get(prop.name);
      if (expected !== undefined) {
        if (prop.value !== expected) return false;
      } else if (!product || /^(?:color|colour|chip|ram|memory|storage|sku|mpn|model|processor|cpu|gpu|size)$/i.test(prop.name.trim())) {
        return false;
      }
    }
    return !product || [...specs.keys()].every(key => seen.has(key));
  }

  return {
    id: 'abt-' + code.toLowerCase(), brand: 'Apple', mpn, gtin12,
    productName: `Apple MacBook Pro 14.2-inch ${chip}, 24GB, 1TB, Silver (${part})`,
    targets: [{ format: 'json-ld', currency: 'USD', sku: part, url }],
    matches({ name, variant, partNumber }) {
      if (!/^(?:apple )?macbook pro\b/i.test(name)) return false;
      const options = (name.replace(/^(?:apple )?macbook pro\b/i, '') + ' ' + (variant ?? ''))
        .replace(/[,()"”–-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
      const rest = options.replace(chip.toUpperCase(), ' ')
        .replace(/\b14(?:\.2)?(?: ?INCH)?\b/, ' ').replace(/\b24 ?GB(?: (?:UNIFIED MEMORY|RAM))?\b/, ' ')
        .replace(/\b1 ?TB(?: SSD)?\b/, ' ').replace(/\bSILVER\b/, ' ');
      return !rest.trim() && !!partNumber && mpn.test(partNumber.replace('/', ''));
    },
    verify(fields, offer) {
      const seller = offer.seller;
      if (!seller || typeof seller !== 'object' || !('@id' in seller) || seller['@id'] !== 'https://www.abt.com/#organization'
        || offer.itemCondition !== 'https://schema.org/NewCondition' || offer.url !== url
        || offer.priceSpecification !== undefined || offer.priceComponent !== undefined) return false;
      const item = offer.itemOffered;
      if (item !== undefined && (!item || typeof item !== 'object' || Array.isArray(item)
        || !matchesConfiguration(item as Record<string, unknown>))) return false;
      if (!fields.brand || typeof fields.brand !== 'object' || !('name' in fields.brand) || fields.brand.name !== 'Apple'
        || fields.name !== name + ' - ' + part || fields.mpn !== part || fields.model !== part
        || fields.gtin13 !== '0' + gtin12 || fields.color !== 'Silver' || fields.url !== url) return false;
      return matchesConfiguration(fields, true) && matchesConfiguration(offer);
    },
  };
}

const catalog: MerchantProduct[] = [...products,
  macbook('M6', 'MHWX4LL/A', '195951082172', 12, 12, 252915),
  macbook('M5 Pro', 'MGDN4LL/A', '195950717266', 15, 16, 240247),
];

// Preserve unfamiliar words and symbols. Dropping them could turn a kit,
// foreign edition or used condition into an exact domestic match.
const normalize = (name: string) => name.normalize('NFKC').replace(/[\s\p{P}]+/gu, ' ').trim().toLowerCase();

export function merchantProduct(item: FeedItem, gtin?: string) {
  if (!['new', 'any'].includes(item.condition)) return;
  const name = normalize(item.name + ' ' + (item.variant ?? ''));
  const product = catalog.find(product => {
    if (gtin !== undefined && (!product.gtin12 || !/^\d{12,14}$/.test(gtin)
      || gtin.padStart(14, '0') !== product.gtin12.padStart(14, '0'))) return false;
    if (item.partNumber && !product.mpn?.test(item.partNumber.replace(/[-/ ]/g, ''))) return false;
    if ('matches' in product) return product.matches(item);
    if (name === normalize(product.productName)) return true;
    const label = product.profile.kind === 'keyboard' ? name.replace(/^clavia /, '') : name;
    const match = product.aliases.exec(label);
    if (!match || match.index) return false;
    const rest = label.slice(match[0].length).trim();
    if (product.profile.kind === 'camera') return /^(?:(?:mirrorless camera )?body(?: only)?|mirrorless camera)?$/.test(rest);
    if (product.profile.kind === 'keyboard') return /^(?:73\b *)?(?:hammer action\b *)?(?:stage piano|keyboard)?$/.test(rest);
    return false;
  });
  if (!product) return;
  const targets = product.targets.filter(target => target.format !== 'manual' && !target.exportFrom
    && (target.country ?? 'US') === item.market && target.currency === item.currency).slice(0, 2);
  if (!targets.length) return;
  const [first, ...rest] = targets;
  const selected: MerchantProduct = { ...product, targets: [first, ...rest] };
  return selected;
}

export function merchantFeedTargets(item: FeedItem) {
  const product = merchantProduct(item);
  return product?.targets.flatMap(target => target.format === 'manual' ? []
    : [{ url: target.url, sku: target.sku, productName: product.productName }]) ?? [];
}

export async function merchantFeedSnapshots(item: FeedItem, fetchProvider = globalThis.fetch, includeIdentifiers = false) {
  const product = merchantProduct(item);
  return product ? retailerSnapshots(product.id, fetchProvider, [product], undefined, includeIdentifiers) : [];
}

export const readMerchantCatalog: ReadCatalog = (id, scope) => retailerSnapshots(id, globalThis.fetch, catalog, scope);
