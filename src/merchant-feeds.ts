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
      const props = fields.additionalProperty;
      if (!fields.brand || typeof fields.brand !== 'object' || !('name' in fields.brand) || fields.brand.name !== 'Apple'
        || fields.name !== name + ' - ' + part || fields.mpn !== part || fields.model !== part
        || fields.gtin13 !== '0' + gtin12 || fields.color !== 'Silver' || fields.url !== url
        || !Array.isArray(props)) return false;
      const required = new Map(specs);
      for (const prop of props) {
        if (!prop || typeof prop.name !== 'string') return false;
        if (specs.has(prop.name) && (!required.delete(prop.name) || specs.get(prop.name) !== prop.value)) return false;
      }
      return required.size === 0;
    },
  };
}

const catalog: MerchantProduct[] = [...products,
  macbook('M6', 'MHWX4LL/A', '195951082172', 12, 12, 252915),
  macbook('M5 Pro', 'MGDN4LL/A', '195950717266', 15, 16, 240247),
];

const normalize = (name: string) => name.replace(/[^a-z0-9α]+/gi, ' ').trim().toLowerCase();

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

export async function merchantFeedSnapshots(item: FeedItem, fetchProvider = globalThis.fetch) {
  const product = merchantProduct(item);
  return product ? retailerSnapshots(product.id, fetchProvider, [product]) : [];
}

export const readMerchantCatalog: ReadCatalog = (id, scope) => retailerSnapshots(id, globalThis.fetch, catalog, scope);
