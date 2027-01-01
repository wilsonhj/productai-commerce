// What a case shows of its own free text: any field that repeats the destination's postal code becomes a
// notice. Shared by the case pages and the case server's case_load.
import type { PurchaseCase } from './case.ts';
import { hasPostalCode, inspectSource } from './postal.ts';

// The case's free-text fields: what a shopper, a seller page or a provider wrote. Ids, dates, amounts,
// domains and fixed choices are not free text, so page links, dates and totals are never rewritten.
const freeText = new Set(['name', 'seller', 'rule', 'place', 'text', 'mpn', 'gtin', 'configuration', 'voltage', 'region', 'country']);
// Identifiers keep their own characters: a postal code is withheld from one only where it stands alone.
const identifiers = new Set(['mpn', 'gtin']);
export const withheld = 'Withheld: this may contain your postal code';

export const inlineAddress = /https?:[/\\][^\s<>"']*/gi;

export function displayField(value: string, postalCode?: string, key = ''): string {
  if (hasPostalCode(value, postalCode, identifiers.has(key) ? 'identifier' : 'text')) return withheld;
  // A field can repeat a private URL even when it has no source link of its own.
  if (postalCode) {
    for (const [address] of value.matchAll(inlineAddress)) {
      if (inspectSource(address, postalCode) === 'private') return withheld;
    }
  }
  return value;
}

function withheldFrom(value: unknown, postalCode: string | undefined): unknown {
  if (Array.isArray(value)) return value.map(entry => withheldFrom(entry, postalCode));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    [key, typeof entry === 'string' && freeText.has(key) ? displayField(entry, postalCode, key) : withheldFrom(entry, postalCode)]));
}
/** The case as the pages and case_load show it: the postal code withheld from every free-text field. */
export function withheldCase(c: PurchaseCase) {
  // Two different part numbers can turn into the same notice. Record only
  // which paths need the label, before applying the display policy.
  const distinctParts = new Set(c.paths.filter(p => p.offered.mpn && p.offered.mpn !== c.item.mpn).map(p => p.id));
  const display = withheldFrom(c, c.context.destination.postalCode) as PurchaseCase;
  return { ...display, distinctParts };
}
