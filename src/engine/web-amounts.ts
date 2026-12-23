import { hasUnexpectedCurrencyCode, splitAmount } from '../price-context.ts';
import { germanCondition } from '../condition-labels.ts';

// Match whole number tokens first. Validate grouping separately so a bad
// separator can never turn a large amount into its first or last few digits.
const international = /^(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{2}))?$/;
const european = /^(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2}|\d{1,3}(?:[\u00a0\u202f]\d{3}){1,2})(?:,(\d{2}))?$/;
const germanQualifier = /\b(?:ab|statt|ehemals|vorher|uvp|bis zu|sparen|ersparnis|rabatt|gutschein|anzahlung|mitglied\w*|finanzierung|rate|raten\w*|monatsraten?|monatlich|mtl|(?:pro |im |je )(?:monat|woche|tag|jahr)|versand(?:kosten)?|lieferkosten|porto|gebühr\w*)\b/i;
// A trailing-symbol amount is read from its first digit only, so a long chain of digit groups is read once.
const amount = /([$£€]) ?(\d+(?:[.,\u00a0\u202f]+\d+)*)|(?<![\d.,])(?<!\d[.,\u00a0\u202f]+)(\d+(?:[.,\u00a0\u202f]+\d+)*) ?€(?! ?\d)/g;

// Keep all surrounding context including the title/snippet boundary. A
// malformed or unpaired currency mark invalidates the whole observation.
export function webAmounts(text: string, symbol: string, currency: string) {
  // The modifier-letter apostrophe is used as a thousands separator too.
  text = text.replaceAll('ʼ', '’');
  const euro = currency === 'EUR';
  if (euro) {
    // An ordinary space can separate a model number from a price. Only
    // accept it as a thousands separator with an explicit decimal tail.
    text = text.replace(/(?<=\d) (?=\d{3}(?: \d{3})?,\d{2}\b)/g, '\u202f')
      .replace(/(?<=€|EUR) \d{1,3} Tage kostenlose Retoure(?:n)?\b/gi, ' ');
    const labels = text.replace(/\b(?:ab Lager|sample rates?)\b/gi, ' ')
      .replace(/\b(?:inkl\.?|zzgl\.?|kostenloser|kostenfreier) Versand(?:kosten)?\b(?![: ]*\d)/gi, '');
    if (germanCondition.test(text) || germanQualifier.test(labels.replaceAll('\n', ' ')) || /\/ *(?:Monat|Woche|Tag|Jahr)\b/i.test(text)) return [];
  }
  for (const [mark] of text.matchAll(/\p{Sc}/gu)) if (mark !== symbol) return [];
  if (hasUnexpectedCurrencyCode(text, currency)) return [];
  const currencyCode = new RegExp(String.raw`(?<!\p{L})${currency}(?!\p{L})`, 'giu');
  if (!text.includes(symbol)) {
    if (/\d ?\0 ?\d/.test(text.replace(currencyCode, '\0'))) return [];
    text = text.replace(currencyCode, () => symbol);
  } else {
    // A code can label a symbol-marked amount. Never overlook a second,
    // code-only price on the same page.
    const rest = text.replace(amount, ' ').replace(currencyCode, '\0');
    if (/\p{Nd}[^\p{L}\p{N}\n]*\0|\0[^\p{L}\p{N}\n]*\p{Nd}/u.test(rest)) return [];
  }

  // In '2.899 € 3 weeks', reading the delivery time as €3 would be unsafe.
  if (euro && /\d ?€ ?\d/.test(text)) return [];
  // A page with this many amounts is a price list, not one listing's price.
  if (text.split(symbol).length > 101) return [];
  const results = [];
  for (const match of text.matchAll(amount)) {
    const number = match[2] ?? match[3];
    const parsed = international.exec(number) ?? (euro ? european.exec(number) : null);
    if (!parsed) return [];
    const before = text.slice(0, match.index);
    const end = match.index + match[0].length;
    const after = text.slice(end);
    // Reject another digit across any unsupported separator, on the number
    // side of the mark. A newline separates the title from the snippet.
    const fragment = match[3]
      ? /\p{Nd}[^\p{L}\p{N}\n]*$/u.test(before)
      : splitAmount(after.split('\n', 1)[0], parsed[2] !== undefined) && !/^ (?:\d{1,3}[ -](?:days?|Tage)\b|100%\s+(?:genuine|original)\b)/i.test(after);
    if (fragment) return [];
    results.push({ before: before.slice(-64), after: after.slice(0, 64), whole: parsed[1].replace(/[.,\u00a0\u202f]/g, ''), fraction: parsed[2] });
  }
  return results.length === text.split(symbol).length - 1 ? results : [];
}
