// What a case shows of its own free text: any field that repeats the destination's postal code becomes a
// notice. Shared by the case pages and the case server's case_load.
import type { PurchaseCase } from './case.ts';
import { hasPostalCode, inspectSource } from './postal.ts';

// The case's free-text fields: what a shopper, a seller page or a provider wrote. Ids, dates, amounts,
// domains and fixed choices are not free text, so page links, dates and totals are never rewritten.
const freeText = new Set(['name', 'seller', 'rule', 'place', 'window', 'text', 'mpn', 'gtin', 'configuration', 'voltage', 'region', 'country', 'slug', 'currency', 'channels']);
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

function withheldFrom(value: unknown, postalCode: string | undefined, key = ''): unknown {
  if (typeof value === 'string') return freeText.has(key) ? displayField(value, postalCode, key) : value;
  // A list's strings are judged by the field that holds the list.
  if (Array.isArray(value)) return value.map(entry => withheldFrom(entry, postalCode, key));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, withheldFrom(entry, postalCode, name)]));
}
/** The case as the pages and case_load show it: the postal code withheld from every free-text field. */
export function withheldCase(c: PurchaseCase) {
  // Two different part numbers can turn into the same notice. Record only
  // which paths need the label, before applying the display policy.
  const distinctParts = new Set(c.paths.filter(p => p.offered.mpn && p.offered.mpn !== c.item.mpn).map(p => p.id));
  const display = withheldFrom(c, c.context.destination.postalCode) as PurchaseCase;
  return { ...display, distinctParts };
}

/**
 * The case as an assistant may see it. Beyond what the pages withhold: a domain or store record that repeats
 * the postal code, and any address that does, with the note beside it.
 */
export function sharedCase(c: PurchaseCase): PurchaseCase {
  const { postalCode } = c.context.destination;
  const { distinctParts: _, ...shown } = withheldCase(c);
  const named = <T>(records: Record<string, T> | undefined) =>
    records && Object.fromEntries(Object.entries(records).filter(([host]) => !hasPostalCode(host, postalCode)));
  const { postalCode: _code, ...destination } = shown.context.destination;
  return {
    ...shown,
    context: { ...shown.context, destination },
    paths: shown.paths.map(p => ({ ...p, domain: displayField(p.domain, postalCode),
      lines: p.lines.map(line => (line.at === undefined ? line : { ...line, at: displayField(line.at, postalCode) })) })),
    evidence: Object.fromEntries(Object.entries(shown.evidence).map(([id, e]) => {
      const source = e.url === null ? 'public' : inspectSource(e.url, postalCode);
      return [id, { ...e, url: source === 'public' ? e.url : null, text: source === 'private' ? withheld : e.text }];
    })),
    ...(shown.platform && { platform: { stores: named(shown.platform.stores), lookups: named(shown.platform.lookups) } }),
  };
}

/** Evidence ids this server makes. A shopper's own source cannot use one of these prefixes. */
export const serverId = /^(?:claim|law|gate|codes|lead|policy):/;
// A short postal code could match a counter, a provider's pack number or a date by chance. Only the exact
// places this server writes them in a source id are skipped; the rest of an id is checked like any other.
const counters = [/^(?:claim|lead):\d{1,4}\.\d{1,3}(?::change)?$/, /(?<=^(?:codes|policy):.*):\d{1,4}(?:\.\d{1,3})?$/];
const dates = /(?<!\d)20\d\d-\d\d-\d\d(?!\d)/g;
/** Whether an offer or source id repeats the postal code. Ids tie the record together, so they cannot be withheld. */
export function privateId(c: PurchaseCase): boolean {
  const { postalCode } = c.context.destination;
  const sources = Object.values(c.evidence).filter(e => e.source !== 'truth_graph' || !/^(?:law|gate):/.test(e.id))
    .map(e => counters.reduce((id, counter) => id.replace(counter, ''), e.id));
  return [...c.paths.map(p => p.id), ...sources].some(id => hasPostalCode(id.replace(dates, ''), postalCode, 'identifier'));
}
