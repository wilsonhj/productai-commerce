// Compare catalog product paths without changing the original outbound links.
export function stockKey(value) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
  return url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '');
}

// Direct checks and research can finish in either order. Unknown stock never
// reverses a known observation. A tie requires a later check to lift a hold.
export function supersedesStock(time, stock, previous) {
  return Number.isFinite(time) && (stock === 'in_stock' || stock === 'out_of_stock')
    && (!previous || time > previous.time || (time === previous.time && stock === 'out_of_stock'));
}

const priced = cents => Number.isSafeInteger(cents) && cents > 0;

export function createStockTracker() {
  const latestStock = new Map();
  // The newest check that said anything about a listing, for the evidence on a copied quote.
  const latestObservation = new Map();
  return {
    update(observations) {
      for (const { url, stock, checkedAt, currency, priceCents, exportFrom } of observations) {
        const key = stockKey(url);
        const time = Date.parse(checkedAt);
        if (!key) continue;
        const previous = latestStock.get(key);
        if (supersedesStock(time, stock, previous)) {
          latestStock.set(key, { time, stock });
        }
        const known = priced(priceCents) || stock === 'in_stock' || stock === 'out_of_stock';
        if (known && Number.isFinite(time) && !(latestObservation.get(key)?.time >= time)) {
          latestObservation.set(key, { url, stock, checkedAt, currency, priceCents, exportFrom, time });
        }
      }
    },
    soldOut: url => latestStock.get(stockKey(url))?.stock === 'out_of_stock',
    latest: url => latestObservation.get(stockKey(url)),
  };
}
