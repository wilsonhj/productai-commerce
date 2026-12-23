import { hasPostalCode } from './postal.ts';

/**
 * The kind of personal detail a text seems to carry, or null. Text sent to the Truth Graph may be
 * stored by the provider, so it carries product terms only. This catches common patterns; it cannot
 * recognise a bare name, which is why the shopper also sees the exact text before it is sent.
 */
export function personalDetail(text: string, postalCode: string | undefined): string | null {
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return 'an email address';
  // A link starts at http: or https: and a slash or backslash, even glued to a word, as a URL parser reads it.
  if (/https?:[/\\]|\bwww\./i.test(text)) return 'a link';
  // Normalize phone separators only for detection. Keep the exact preview text for approval.
  const phone = text.normalize('NFKC').replace(/[\s./\p{Pd}]+/gu, ' ');
  if (/(?:\(\d{3}\) ?|\b\d{3} )\d{3,4} \d{4}\b/.test(phone)
    || /\+(?:[ ()]*\d){8,15}\b/.test(phone)) return 'a phone number';
  if (/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(text)) return 'an IP address';
  if (/\d{7,}|\b(?:\d{4}[ _/]+){3}\d{4}\b/.test(phone)) return 'an account, order or other long number';
  if (/\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,4}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|court|ct|apt|suite)\b/i.test(text)) return 'a street address';
  if (/\b\d{1,6}\s+(?!(?:GB|TB|inch|inches)\b)(?:[A-Za-z.'-]+\s+){1,4}(?:drive|dr)\b/i.test(text)) return 'a street address';
  // Some brand names look like a titled person. Only this check skips them.
  const unbranded = text.replace(/\b(?:Dr\.? (?:Martens|Dre|Scholl['’]?s)|Mr\.? (?:Coffee|Heater|Clean))\b/g, 'brand');
  if (/\b(?:[Mm]y name is|[Ii] am|[Ii]'m)\s+[A-Z]|\b(?:[Mm]rs?|[Mm]s|[Dd]r)\.?\s+[A-Z][a-z]+/.test(unbranded)) return 'a person\'s name';
  if (hasPostalCode(text, postalCode)) return 'the postal code';
  return null;
}
