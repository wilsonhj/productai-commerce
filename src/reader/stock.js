// Compare catalog product paths without changing the original outbound links.
export function stockKey(value) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
  return url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '');
}

// Direct checks and research can finish in either order. Unknown stock never
// reverses a known observation. A tie requires a later check to lift a hold.
export function createStockTracker() {
  const latest = new Map();
  return {
    update(observations) {
      for (const { url, stock, checkedAt } of observations) {
        if (stock !== 'in_stock' && stock !== 'out_of_stock') continue;
        const key = stockKey(url);
        const time = Date.parse(checkedAt);
        if (!key || !Number.isFinite(time)) continue;
        const previous = latest.get(key);
        if (!previous || time > previous.time || (time === previous.time && stock === 'out_of_stock')) {
          latest.set(key, { time, stock });
        }
      }
    },
    soldOut: url => latest.get(stockKey(url))?.stock === 'out_of_stock',
  };
}
