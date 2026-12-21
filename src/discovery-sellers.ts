import { reconcileSellers } from './reader/discovery-stock.js';
import { japanCameraTargets, japanCameraSnapshots } from './japan-camera.ts';
import { merchantFeedTargets, merchantFeedSnapshots, type FeedItem } from './merchant-feeds.ts';
import { readInventory, type Inventory } from './merchant-inventory.ts';

export type SellerSettings = { inventory?: Inventory; fetch?: typeof fetch; includeIdentifiers?: boolean };

/** Only the server's catalog supplies outbound destinations. File URLs are never fetched. */
export function sellerPlan(item: FeedItem, { inventory }: SellerSettings) {
  const pages = item.market === 'JP' ? japanCameraTargets(item) : merchantFeedTargets(item);
  const feed = item.partNumber && inventory ? inventory.host : undefined;
  return { pages, feed };
}

export async function readSellers(item: FeedItem, plan: ReturnType<typeof sellerPlan>, settings: SellerSettings, now: () => number) {
  const allowed = new Set(plan.pages.map(page => page.url));
  const send: typeof fetch = async (target, init) => {
    const url = typeof target === 'string' ? target : target instanceof URL ? target.href : target.url;
    if (init?.method !== 'GET' || !allowed.delete(url)) throw new Error('Unapproved seller request');
    return (settings.fetch ?? globalThis.fetch)(url, { ...init, credentials: 'omit', redirect: 'error' });
  };
  const lookup = item.market === 'JP' ? japanCameraSnapshots : merchantFeedSnapshots;
  const [observations, inventory] = await Promise.all([
    plan.pages.length ? lookup(item, send, settings.includeIdentifiers).catch(() => []) : [],
    plan.feed && settings.inventory ? readInventory(settings.inventory, item, now()) : undefined,
  ]);
  const listings = plan.pages.map(page => {
    const found = observations.find(row => row.url === page.url && row.currency === item.currency);
    if (!found || found.reason) return { ...page, reason: found?.reason ?? 'unavailable' };
    return { ...page, ...found, priceCents: found.stock === 'in_stock' ? found.priceCents : null };
  });
  reconcileSellers([{ listings, inventory }]);
  return { listings, inventory };
}
