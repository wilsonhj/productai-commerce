// How a postal code is read wherever it must be withheld or refused: by the case server before an outside
// call, and by the case pages before anything is shown. Both read the code the same way.

/** A code shorter than this is too short to find reliably in other text, so it is neither refused nor withheld. */
export const minPostalCharacters = 3;
/** From this length a code is distinctive enough to withhold even where letters touch it, as in CA92780. */
const joinedPostalCharacters = 5;

// The zero of each decimal digit block that NFKC leaves as it is, so a code written in those digits (Arabic-Indic
// ١٢٣٤٥, Devanagari, Thai and others) reads as the same code as its ASCII digits.
const digitZeros = [0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6,
  0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620,
  0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0];

/** The text after NFKC, with every decimal digit from another script written as its ASCII digit. */
function asciiDigits(value: string): string {
  return value.normalize('NFKC').replace(/\p{Nd}/gu, digit => {
    const point = digit.codePointAt(0)!;
    const zero = digitZeros.find(z => point >= z && point < z + 10);
    return zero === undefined ? digit : String(point - zero);
  });
}

/** The code's letters and digits, without spaces or punctuation, or an empty list for a code too short to find. */
function postalCharacters(postalCode: string | undefined): string[] {
  const characters = [...asciiDigits(postalCode ?? '').replace(/[^A-Za-z0-9]/g, '')];
  return characters.length >= minPostalCharacters ? characters : [];
}

// Decode only for comparison. Record the original offsets so replacing a postal code
// leaves everything else, including the spelling of legitimate links, byte-for-byte intact.
function decodeLayer(value: string) {
  const offsets: number[] = [];
  let text = '';
  for (const token of value.matchAll(/%[c-f][0-9a-f](?:%[89ab][0-9a-f]){1,3}|%[0-9a-f]{2}|./gisu)) {
    let part = token[0];
    if (part.startsWith('%')) {
      try { part = decodeURIComponent(part); } catch { /* Keep an invalid escape verbatim. */ }
    }
    for (let i = 0; i < part.length; i++) offsets.push(token.index + i);
    text += part;
  }
  offsets.push(value.length);
  return { text, offsets };
}

// Follow the same three-layer limit as the server's product-link check.
// Carry original offsets through every decode to preserve unrelated text.
function decodedText(value: string) {
  let result = decodeLayer(value);
  for (let depth = 1; depth < 3 && result.text.includes('%'); depth++) {
    const next = decodeLayer(result.text);
    if (next.text === result.text) break;
    result = { text: next.text, offsets: next.offsets.map(i => result.offsets[i]!) };
  }
  return result;
}

// Outbound checks must also catch a postcode joined to an item name or identifier.
export function hasPostalCode(value: string, postalCode?: string): boolean {
  const code = postalCharacters(postalCode).join('').toLowerCase();
  if (!code) return false;
  const contains = (text: string) => asciiDigits(text).toLowerCase().replace(/[^a-z0-9]/g, '').includes(code);
  return contains(value) || (value.includes('%') && contains(decodedText(value).text));
}

export function redactPostal(value: string, postalCode: string | undefined, identifier = false): string {
  const characters = postalCharacters(postalCode);
  if (!characters.length) return value;
  const { before, after } = postalBoundaries(characters, identifier);
  // Decode before classifying separators. Full-width digits in a longer identifier
  // stay digits, whereas copied spaces and punctuation can occur in any quantity.
  const separator = postalCode?.includes('%')
    ? String.raw`(?:%(?:25){1,2}|[^\p{L}\p{N}])*`
    : String.raw`[^\p{L}\p{N}]*`;
  const body = characters.map(postalCharacterPattern).join(separator);
  const pattern = new RegExp(before + body + after, 'giu');
  if (!value.includes('%')) return value.replace(pattern, '[postal code]');
  const { text, offsets } = decodedText(value);
  let result = '', start = 0;
  for (const match of text.matchAll(pattern)) {
    result += value.slice(start, offsets[match.index]) + '[postal code]';
    start = offsets[match.index + match[0].length];
  }
  // A literal percent sign can resemble an escape (e.g. a separator before 12).
  // Also protect that spelling when it occurs in the stored postcode.
  const redacted = result + value.slice(start);
  return postalCode?.includes('%') ? redacted.replace(pattern, '[postal code]') : redacted;
}

// Full-width letters and digits (U+FF10-FF19, FF21-FF3A, FF41-FF5A) read as the same code.
const fullWidth = (character: string) => String.fromCharCode(character.charCodeAt(0) + 0xfee0);
const letterClass = 'A-Za-z\\uFF21-\\uFF3A\\uFF41-\\uFF5A';
// Read with the u flag: any decimal digit, in any script, is a digit neighbour.
const digitClass = '\\p{Nd}';
// Letters that mark a postal code joined to them as a place: the US state and territory codes.
const placePrefixes = 'ZIP|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR'
  .replace(/[A-Z]/g, c => `[${c}${fullWidth(c)}]`);

/** A pattern for one of the code's characters, in either case and in plain or full-width form; a digit also in any script. */
function postalCharacterPattern(character: string): string {
  const forms = new Set([character.toLowerCase(), character.toUpperCase()].flatMap(c => [c, fullWidth(c)]));
  if (/[0-9]/.test(character)) for (const zero of digitZeros) forms.add(String.fromCodePoint(zero + Number(character)));
  return `[${[...forms].map(c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}]`;
}

/**
 * The neighbours that make a match part of a longer token, and so not the code. A short code (an Australian
 * 2026 is also a year and part of model names) must stand alone. A long code that mixes letters and digits
 * (SW1A1AA) is withheld wherever it appears. A long code of digits is withheld where it stands alone or right
 * after a prefix that names a place, ZIP or a US state code (CA92780, ZIP10001), but not after other letters
 * (Model A10001), before letters or inside a longer number (1927805). An identifier such as a part number keeps
 * its own characters: there the code must stand alone whatever its length.
 */
function postalBoundaries(characters: string[], identifier = false): { before: string; after: string } {
  const strict = { before: `(?<![${letterClass}${digitClass}])`, after: `(?![${letterClass}${digitClass}])` };
  if (identifier || characters.length < joinedPostalCharacters) return strict;
  const kinds = new Set(characters.map(character => /\d/.test(character) ? 'digit' : 'letter'));
  if (kinds.size > 1) return { before: '', after: '' };
  if (kinds.has('letter')) return { before: `(?<![${letterClass}])`, after: `(?![${letterClass}])` };
  return { before: `(?:${strict.before}|(?<=${strict.before}(?:${placePrefixes})))`, after: strict.after };
}
