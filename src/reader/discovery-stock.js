// One seller can appear in several searches and in a local feed. Retire old
// evidence permanently so removing a newer card cannot restore an old price.
const host = row => new URL(row.url).hostname.replace(/^www\./, '');
const path = row => new URL(row.url).pathname.replace(/\/$/, '');
function sameUnit(a, b) {
  if (host(a) !== host(b) || a.unitId !== b.unitId || a.currency !== b.currency) return false;
  return path(a) === path(b) || a.sku.toLowerCase() === b.sku.toLowerCase();
}

export function reconcileSellers(results) {
  const rows = results.flatMap(sellers => [...(sellers?.listings ?? []), ...(sellers?.inventory?.rows ?? [])])
    .filter(row => row.stock === 'in_stock' || row.stock === 'out_of_stock');
  const retire = rows.filter(row => rows.some(other => {
    if (row === other || !sameUnit(row, other)) return false;
    const delta = Date.parse(other.checkedAt) - Date.parse(row.checkedAt);
    if (delta !== 0) return delta > 0;
    if (row.stock !== other.stock) return other.stock === 'out_of_stock';
    return row.priceCents !== other.priceCents;
  }));
  for (const row of retire) {
    row.superseded = true;
    row.priceCents = null;
  }
}
