// Match whole number tokens first. Validate grouping separately so a bad
// separator can never turn a large amount into its first or last few digits.
const international = /^(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{2}))?$/;
const european = /^(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2}|\d{1,3}(?: \d{3}){1,2})(?:,(\d{2}))?$/;
const currencyCode = /\b(?:USD|CAD|AUD|NZD|SGD|HKD|MXN|EUR|GBP|CHF|JPY|CNY|KRW)\b/gi;
const germanCondition = /\b(?:gebraucht\w*|wie neu|b[- ]?ware|retoure\w*|generalüberholt\w*|ausstellungsstück\w*|vorführ\w*|miet\w*)\b/i;
const germanQualifier = /\b(?:ab|statt|ehemals|vorher|uvp|bis zu|sparen|ersparnis|rabatt|gutschein|anzahlung|mitglied\w*|finanzierung|raten?\w*|monatlich|mtl|(?:pro |im |je )(?:monat|woche|tag|jahr)|versand(?:kosten)?|lieferkosten|porto|gebühr\w*)\b/i;
const amount = /([$£€]) ?(\d+(?:[.,]+\d+| \d{3}\b)*)|(?<![\d.,])(\d+(?:[.,]+\d+| \d{3}\b)*) ?€(?! ?\d)/g;

// Keep all surrounding context including the title/snippet boundary. A
// malformed or unpaired currency mark invalidates the whole observation.
export function webAmounts(text: string, symbol: string, currency: string) {
  const euro = currency === 'EUR';
  if (euro) {
    const labels = text.replace(/\b(?:inkl\.?|zzgl\.?|kostenloser|kostenfreier) Versand(?:kosten)?\b(?![: ]*\d)/gi, '');
    if (germanCondition.test(text) || germanQualifier.test(labels.replaceAll('\n', ' ')) || /\/ *(?:Monat|Woche|Tag|Jahr)\b/i.test(text)) return [];
  }
  for (const [mark] of text.matchAll(/\p{Sc}/gu)) if (mark !== symbol) return [];
  for (const [code] of text.matchAll(currencyCode)) if (code.toUpperCase() !== currency) return [];
  if (!text.includes(symbol)) {
    // Table detection in the provider adapter looks for currency symbols.
    if (text.includes('|')) return [];
    if (/\d ?\0 ?\d/.test(text.replace(currencyCode, '\0'))) return [];
    text = text.replace(currencyCode, () => symbol);
  } else {
    // A code can label a symbol-marked amount. Never overlook a second,
    // code-only price on the same page.
    const rest = text.replace(amount, ' ').replace(currencyCode, '\0');
    if (/\d ?\0|\0 ?\d/.test(rest)) return [];
  }

  // In '2.899 € 3 weeks', reading the delivery time as €3 would be unsafe.
  if (euro && /\d ?€ ?\d/.test(text)) return [];
  const results = [];
  for (const match of text.matchAll(amount)) {
    const number = match[2] ?? match[3];
    const parsed = international.exec(number) ?? (euro ? european.exec(number) : null);
    if (!parsed) return [];
    const before = text.slice(Math.max(0, match.index - 64), match.index);
    const end = match.index + match[0].length;
    const after = text.slice(end, end + 64);
    if (euro && (match[3] ? /\d $/.test(before) : /^ \d+(?:[,.]\d|$)/.test(after))) return [];
    results.push({ before, after, whole: parsed[1].replace(/[., ]/g, ''), fraction: parsed[2] });
  }
  return results.length === text.split(symbol).length - 1 ? results : [];
}
