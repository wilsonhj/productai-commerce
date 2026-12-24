import { hasPostalCode } from './postal.ts';

// National phone layouts, read after separators become single spaces: UK mobiles and area codes,
// Australian mobiles and landlines, and numbers written in five pairs, as in France.
const nationalPhone = /\b0[17]\d{3} (?:\d{6}|\d{3} \d{3})\b|\b04\d{2} \d{3} \d{3}\b|(?:\(0[2378]\) ?|\b0[2378] )\d{4} \d{4}\b|\b0[1-9](?: \d{2}){4}\b|(?:\(0(?:1\d1|11\d)\) ?|\b(?:0(?:1\d1|11\d)|020\d) )\d{3} \d{4}\b|\(0[17]\d{3}\) ?\d{3} ?\d{3}\b/;
// Street forms whose street word is not an ordinary English word. A house number is required.
const streets = [
  // A house number with a letter: "221B Baker Street", not "700c Aksium Road wheel", "2C USB flash drive" or "4C Grand Court shoes".
  /\b\d{1,4}[a-c]\s+(?:[a-z.'’-]+\s+){1,3}(?:street|st|avenue|ave|road(?!\s+(?:wheel(?:set)?s?|ty(?:re|ire)s?)\b)|rd|boulevard|blvd|lane|ln|court(?!\s+(?:shoes?|sneakers?|trainers?)\b)|ct|(?<!\b(?:flash|hard|usb|thumb|portable|external|dvd|cd|blu[- ]?ray)\s+)drive(?!\s+sticks\b)|dr)\b/i,
  /\b(?:p\.\s*o\.\s*|po\s+|post\s+office\s+)box\s*#?\s*\d+|\bpostfach\s+\d+/i,
  // German: "Hauptstraße 5", "Berliner Straße 12", "Karl-Marx-Allee 90".
  /(?:\p{L}{2,}(?:straße|strasse|str\.|gasse)|\p{L}{3,}(?:allee|weg|platz)|\p{L}-(?:straße|strasse|str\.|gasse|allee|weg|platz)|\p{L}{2,}(?:er|e)\s+(?:straße|strasse|str\.|gasse|allee))\s+\d{1,4}[a-z]?(?![\p{L}\d])/iu,
  // French: "5 rue de la Paix".
  /\b\d{1,4}(?:\s?(?:bis|ter))?,?\s+(?:[Rr]ue|RUE|[Cc]hemin|[Ii]mpasse|[Aa]ll[ée]e|[Qq]uai|[Pp]lace(?=\s+(?:de|du|des)\s))\s+(?:(?:de|du|des|la|le|les|De|La|Le)\s+|[dDlL]['’]|\p{Lu}\p{Ll})/u,
  // Italian: "Piazza Navona 3". "Via" is also an English word, so it needs an Italian joining word.
  /\b(?:(?:[Pp]iazza(?:le)?|[Vv]iale|[Vv]icolo)\s+(?:(?:dei|degli|della|delle|del|di)\s+)?|[Vv]ia\s+(?:dei|degli|della|delle|del|di)\s+)\p{Lu}[\p{L}'’.]*(?:\s+\p{Lu}[\p{L}'’.]*){0,2}\s*,?\s*\d{1,4}(?![\p{L}\d]|\s*(?:inch|in|cm|mm|pack|ct)\b)/u,
  // Spanish and Catalan: "Calle Mayor 5".
  /\b(?:calle|avenida|avda\.?|carrer)\s+(?:[\p{L}'’.-]+\s+){0,4}[\p{L}'’.-]+\s*,?\s*(?:n[º°.]\s*)?\d{1,4}(?![\p{L}\d])/iu,
];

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
  // Bosch groups its part numbers like an Australian mobile: "Bosch 0451 103 079".
  if (/(?:\(\d{3}\) ?|\b\d{3} )\d{3,4} \d{4}\b/.test(phone)
    || /\+(?:[ ()]*\d){8,15}\b/.test(phone) || nationalPhone.test(phone.replace(/^Bosch 04\d{2} \d{3} \d{3}\b/i, 'part'))) return 'a phone number';
  const plain = text.normalize('NFKC');
  // The layout of a US social security number.
  if (/(?<![\w\p{Pd}])\d{3}\p{Pd}\d{2}\p{Pd}\d{4}(?![\w\p{Pd}])/u.test(plain)) return 'a government identity number';
  if (/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(text)) return 'an IP address';
  if (/\d{7,}|\b(?:\d{4}[ _/]+){3}\d{4}\b/.test(phone)) return 'an account, order or other long number';
  if (/(?<![\w-])(?:sk-[\w-]{16,}|pplx-\w{16,}|gh[a-z]_\w{16,}|AKIA[A-Z\d]{12,}|(?:ax|pai)_(?:live|test)_\w{8,})/.test(plain)) return 'an access key';
  // "Order AB12345" and "order no. 48213", not "made to order 1200 W" or "Order of the Phoenix".
  if (/\border\s+(?:(?:no\.?|number|#)\s*[A-Z\d-]*\d{4,}|[A-Z]{1,4}-?\d{4,}\b)/i.test(plain)) return 'an account, order or other long number';
  if (/\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,4}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|court|ct|apt|suite)\b/i.test(text)) return 'a street address';
  if (/\b\d{1,6}\s+(?!(?:GB|TB|inch|inches)\b)(?:[A-Za-z.'-]+\s+){1,4}(?:drive|dr)\b/i.test(text)) return 'a street address';
  // "31 Rue Cambon" is a Chanel perfume named after its shop. Only that spelling, with no postcode after it.
  const unnamed = plain.replace(/\b31 (?:Rue Cambon|RUE CAMBON)\b(?!.*\d{5})/, 'perfume')
    .replace(/(?<![\p{L}-])(?:Spielplatz|Parkplatz|Sesamstra(?:ß|ss)e)(?=\s)/gu, 'toy');
  if (streets.some(pattern => pattern.test(unnamed))) return 'a street address';
  // Some brand names look like a titled person. Only this check skips them.
  const unbranded = text.replace(/\b(?:Dr\.? (?:Martens|Dre|Scholl['’]?s)|Mr\.? (?:Coffee|Heater|Clean))\b/g, 'brand');
  if (/\b(?:[Mm]y name is|[Ii] am|[Ii]'m)\s+[A-Z]|\b(?:[Mm]rs?|[Mm]s|[Dd]r)\.?\s+[A-Z][a-z]+/.test(unbranded)) return 'a person\'s name';
  if (hasPostalCode(text, postalCode)) return 'the postal code';
  return null;
}
