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
  const latest = new Map();
  // The newest check that said anything about a listing, for the evidence on a copied quote.
  const observed = new Map();
  return {
    update(observations) {
      for (const { url, stock, checkedAt, currency, priceCents, exportFrom } of observations) {
        const key = stockKey(url);
        const time = Date.parse(checkedAt);
        if (!key) continue;
        const previous = latest.get(key);
        if (supersedesStock(time, stock, previous)) {
          latest.set(key, { time, stock });
        }
        const known = priced(priceCents) || stock === 'in_stock' || stock === 'out_of_stock';
        if (known && Number.isFinite(time) && !(observed.get(key)?.time >= time)) {
          observed.set(key, { url, stock, checkedAt, currency, priceCents, exportFrom, time });
        }
      }
    },
    soldOut: url => latest.get(stockKey(url))?.stock === 'out_of_stock',
    latest: url => observed.get(stockKey(url)),
  };
}
