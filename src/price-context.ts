const currencies = new Set(Intl.supportedValuesOf('currency'));

// Codes can touch digits (HKD1234) or be separated from a price by punctuation.
export function hasUnexpectedCurrencyCode(text: string, allowed?: string): boolean {
  for (const [word] of text.matchAll(/(?<!\p{L})[a-z]{3}(?!\p{L})/giu)) {
    const code = word.toUpperCase();
    // Ordinary prose such as “all” or “try” can share a currency abbreviation.
    if (/^(?:ALL|TRY|TOP)$/.test(code) && word !== code) continue;
    if (currencies.has(code) && code !== allowed) return true;
  }
  return false;
}

// Inspect raw fields before HTML or line breaks are stripped. A breadcrumb
// with text on both sides of its pipes is not by itself a Markdown table.
export function isTablePrice(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  if (/<\/?(?:table|thead|tbody|tr|td|th)\b/i.test(text)) return true;
  if (/:?-+:?\s*\|\s*:?-+:?/.test(text)) return true;
  const rows = text.split(/[\r\n]/).filter(row => row.includes('|'));
  if (rows.length > 1) return true;
  const row = rows[0]?.trim() ?? '';
  return row.indexOf('|') !== row.lastIndexOf('|') && (row.startsWith('|') || row.endsWith('|'));
}

// A policy duration or sensor size in its own field cannot extend a price.
export function splitAmount(after: string, hasCents: boolean) {
  if (/^\s*[.·•;|\n]\s*\d{1,3}[- ](?:days?|months?|years?)\s+(?:returns?|to return|(?:(?:limited|manufacturer) )?warranty|guarantee)\b/i.test(after)) return false;
  if (hasCents && /^\.\s+35\s?mm[- ]full[- ]frame\b/i.test(after)) return false;
  return /^[^\p{L}\p{N}]*\p{Nd}/u.test(after);
}
