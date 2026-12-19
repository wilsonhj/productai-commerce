import type { Card } from '../contract.ts';
import { retailerSnapshots } from '../retailer-snapshots.ts';

// A change to a worksheet's seller list must not expand an approved shortlist
// check. Pin exact pages and markets here. Exports and manual links stay out.
export function targets(card: Card, market: string) {
  const page = (url: string, sku: string) => ({ url, sku });
  if (card.id === 'nord-electro-7-hp') {
    if (market === 'DE') return [page('https://www.thomann.de/de/clavia_nord_electro_7_hp.htm', '634971')];
    if (market === 'GB') return [page('https://www.andertons.co.uk/nord-electro-7-hp-stage-piano/', 'NOR0055')];
  }
  if (market !== 'US') return [];
  switch (card.id) {
    case 'scarlett-2i2': return [page(card.retailerUrl, '1500000401653'), page(card.sourceUrl, 'MOSC0033')];
    case 'scarlett-solo': return [page(card.retailerUrl, '1500000401654'), page(card.sourceUrl, 'MOSC0032')];
    case 'sony-a7-v': return [
      page('https://procam.com/products/sony-a7-v-mirrorless-camera', 'ILCE7M5/B'),
      page('https://www.glazerscamera.com/products/sony-a7v-body', '32317'),
    ];
    case 'canon-r6-iii': return [
      page('https://procam.com/products/canon-eos-r6-mark-iii-mirrorless-camera', '7084C002'),
      page('https://www.pictureline.com/products/canon-eos-r6-mark-iii-mirrorless-camera-body', '7084C002'),
    ];
    case 'nikon-z6-iii': return [
      page(card.sourceUrl, '1890'),
      page('https://procam.com/products/nikon-z6-iii-mirrorless-camera', '1890'),
    ];
    case 'nord-electro-7-hp': return [page(card.retailerUrl, '1500000477627')];
    default: return [];
  }
}

// The worksheet adapter normally reads every storefront. Restrict its transport
// before it opens a connection, even if new sellers are added to the catalog.
export async function onlineStock(cardId: string, url: string, send: typeof fetch, signal: AbortSignal, now: () => number) {
  const checkedAt = new Date(now()).toISOString();
  let dispatched = false;
  const rows = await retailerSnapshots(cardId, async (target, init) => {
    if (dispatched || target !== url || init?.method !== 'GET' || signal.aborted) throw new Error('Out of scope');
    dispatched = true;
    const response = await send(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', headers: { Accept: 'text/html' },
      signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
    // A newly retrieved, already stale page is not a new stock signal.
    const age = response.headers.get('age');
    const date = Date.parse(response.headers.get('date') ?? '');
    if ((age !== null && (!/^\d+$/.test(age) || Number(age) >= 86_400)) || now() - date >= 86_400_000) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Stale page');
    }
    return response;
  });
  const row = rows.find(entry => entry.url === url);
  if (!dispatched || !row || row.stock === 'unknown') return;
  // A page's SKU availability cannot establish a unit, condition, local
  // pickup, price qualification or the time the seller last updated stock.
  const { merchant, currency, stock } = row;
  return { merchant, url, currency, stock, checkedAt, priceCents: null };
}
