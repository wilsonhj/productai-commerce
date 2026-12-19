// Check a single provider field before splitting it into price candidates.
// Markdown may omit the outer pipes. Otherwise pipes on both sides of a
// currency mark enclose a cell, even when the text in that cell is long.
export function isTablePrice(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  if (/<\/?(?:table|thead|tbody|tr|td|th)\b/i.test(text)) return true;
  if (/:?-{3,}:?\s*\|\s*:?-{3,}:?/.test(text)) return true;
  const first = text.indexOf('|');
  const last = text.lastIndexOf('|');
  return first >= 0 && last > first && /\p{Sc}/u.test(text.slice(first + 1, last));
}
