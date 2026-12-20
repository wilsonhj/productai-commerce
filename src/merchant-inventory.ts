import { readUniqueJson } from './unique-json.ts';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sellerDomain, sellerHost } from './engine/policy.ts';

export type Inventory = { host: string; file: string };
type Item = { name: string; partNumber?: string; variant?: string; market: string; currency: string; condition: string };
type Observation = {
  merchant: string; url: string; sku: string; unitId?: string; currency: string; stock: 'in_stock' | 'out_of_stock';
  priceCents: number | null; condition: 'new' | 'open-box'; checkedAt: string; expiresAt: string;
};
type Result = { status: 'matched' | 'no_match' | 'unavailable'; rows: Observation[] };

// Only an operator can select the file and its exact trusted seller. No file content goes to a provider.
export function inventorySettings(env: NodeJS.ProcessEnv, localLive: boolean): Inventory | undefined {
  if (!localLive) return;
  const file = env.MERCHANT_FEED_FILE?.trim();
  const host = env.MERCHANT_FEED_HOST?.trim();
  if (!file && !host) return;
  if (!file || !host || sellerHost(host) !== host || !sellerDomain(host)
      || /\.(?:localhost|local|internal|invalid)$/.test(host)) {
    throw new Error('Set MERCHANT_FEED_FILE and MERCHANT_FEED_HOST to a local file and one lowercase merchant hostname.');
  }
  return { file: resolve(file), host };
}

const maxBytes = 2 * 1024 * 1024;
async function load(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes || stat.size === 0) return;
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(data);
    if (bytesRead !== stat.size) return;
    const body: unknown = readUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, bytesRead)));
    if (record(body) && body.version === 1 && Array.isArray(body.offers) && body.offers.length <= 5000
        && Object.keys(body).length === 2) return body.offers as unknown[];
  } finally {
    await handle.close();
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function time(text: unknown) {
  if (typeof text !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(text)) return NaN;
  const t = Date.parse(text);
  const canonical = text.includes('.') ? text : text.slice(0, -1) + '.000Z';
  return Number.isFinite(t) && new Date(t).toISOString() === canonical ? t : NaN;
}

const fields = new Set(['name', 'partNumber', 'variant', 'condition', 'unitId', 'market', 'currency', 'sku', 'url',
  'price', 'stock', 'observedAt', 'expiresAt']);
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/.test(v);
const same = (a: unknown, b?: string) => typeof a === 'string' && !!b && a.toLowerCase() === b.toLowerCase();

function match(row: Record<string, unknown>, item: Item, host: string, now: number): Observation | undefined {
  const { url, sku, unitId, condition, stock, price, observedAt, expiresAt } = row;
  if (Object.keys(row).some(key => !fields.has(key)) || !same(row.name, item.name)
      || !same(row.partNumber, item.partNumber) || !identifier(row.partNumber)
      || (row.variant !== item.variant && !same(row.variant, item.variant))
      || item.market !== row.market || item.currency !== row.currency
      || (item.condition !== 'any' && item.condition !== condition) || (condition !== 'new' && condition !== 'open-box')
      || !identifier(sku) || (condition === 'open-box' ? !identifier(unitId) : unitId !== undefined)) return;
  const link = typeof url === 'string' && url.length <= 512 ? URL.parse(url) : null;
  if (!link || link.hostname !== host || url !== 'https://' + host + link.pathname
      || !/^\/(?:[a-z0-9_.~-]+\/)*[a-z0-9_.~-]+\/?$/i.test(link.pathname)) return;
  if (typeof observedAt !== 'string' || typeof expiresAt !== 'string') return;
  const at = time(observedAt);
  if (!(at <= now && now - at < 86_400_000 && time(expiresAt) > now)) return;

  if (stock !== 'in_stock' && stock !== 'out_of_stock') return;
  // The same hundredths convention as the discovery reader. Japanese sellers supply whole yen.
  if (typeof price !== 'string' || !/^(?:0|[1-9]\d{0,9})(?:\.\d{2})?$/.test(price)
      || (item.currency === 'JPY' && price.includes('.'))) return;
  const [major, fraction = '00'] = price.split('.');
  const cents = Number(major + fraction);
  if (cents <= 0) return;
  return { merchant: host, url: link.href, sku, ...(typeof unitId === 'string' && { unitId }), condition, stock,
    currency: item.currency, checkedAt: observedAt, expiresAt, priceCents: stock === 'in_stock' ? cents : null };
}

// Read a fresh snapshot for each approved check. Reject duplicates before filtering, so a conflicting
// or malformed replacement row cannot leave the old price on screen as a current offer.
export async function readInventory(config: Inventory, item: Item, now = Date.now()): Promise<Result> {
  const unavailable: Result = { status: 'unavailable', rows: [] };
  try {
    const offers = await load(config.file);
    if (!offers) return unavailable;
    const urls = new Set<string>();
    const ids = new Set<string>();
    const rows: Observation[] = [];
    for (const row of offers) {
      if (!record(row) || !identifier(row.sku) || typeof row.url !== 'string') return unavailable;
      const key = JSON.stringify([row.sku.toLowerCase(), row.unitId ?? null]);
      const url = row.url.replace(/\/$/, '');
      if (ids.has(key) || urls.has(url)) return unavailable;
      ids.add(key);
      urls.add(url);
      const observation = match(row, item, config.host, now);
      if (observation) rows.push(observation);
    }
    if (rows.length > 10) return unavailable;
    return { status: rows.length ? 'matched' : 'no_match', rows };
  } catch {
    return unavailable;
  }
}
