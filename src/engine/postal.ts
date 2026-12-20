// How a postal code is read wherever it must be withheld or refused: by the case server before an outside
// call, and by the case pages before anything is shown. Both read the code the same way.

/** A code shorter than this is too short to find reliably in other text, so it is neither refused nor withheld. */
export const minPostalCharacters = 3;
/** From this length a code is distinctive enough to withhold even where letters touch it, as in CA92780. */
const joinedPostalCharacters = 5;

// Unicode decimal digits occur in ordered groups of ten. Adjacent groups
// (e.g. mathematical styles) share a run, hence the modulo.
function asciiDigit(digit: string): string {
  if (/[0-9]/.test(digit)) return digit;
  const point = digit.codePointAt(0)!;
  let start = point;
  while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return String((point - start) % 10);
}

function asciiDigits(value: string): string {
  return value.normalize('NFKC').replace(/\p{Nd}/gu, asciiDigit);
}

/** The code's letters and digits, without spaces or punctuation, or an empty list for a code too short to find. */
function postalCharacters(postalCode: string | undefined): string[] {
  const characters = [...asciiDigits(postalCode ?? '').replace(/[^A-Za-z0-9]/g, '')];
  return characters.length >= minPostalCharacters ? characters : [];
}

// Decode only for comparison. Record where each comparison character starts and ends in the original, so
// replacing a postal code leaves everything else, including the spelling of legitimate links, byte-for-byte
// intact. A character that expands into several (an escape, or ⑸ into "(5)") spans its whole original.
type Layer = { text: string; starts: number[]; ends: number[] };

function comparisonLayer(value: string, decode: boolean): Layer {
  const starts: number[] = [], ends: number[] = [];
  let text = '';
  for (const token of value.matchAll(/%[c-f][0-9a-f](?:%[89ab][0-9a-f]){1,3}|%[0-9a-f]{2}|./gisu)) {
    let part = token[0];
    if (decode && part.startsWith('%')) {
      try { part = decodeURIComponent(part); } catch { /* Keep an invalid escape verbatim. */ }
    }
    const symbol = !part.startsWith('%') && [...part].length === 1;
    part = asciiDigits(part);
    // An enclosed or punctuated numeral ("⑸", "⒌") reads as its digits alone.
    if (symbol && /\d/.test(part)) part = part.replace(/[^\p{L}\p{N}]/gu, '');
    const whole = part === token[0];
    for (let i = 0; i < part.length; i++) {
      starts.push(token.index + (whole ? i : 0));
      ends.push(token.index + (whole ? i + 1 : token[0].length));
    }
    text += part;
  }
  return { text, starts, ends };
}

// Follow the same three-layer limit as the server's product-link check.
// Carry original offsets through every decode to preserve unrelated text.
function* spellings(value: string): Generator<Layer> {
  let layer = comparisonLayer(value, false);
  yield layer;
  for (let depth = 0; depth < 3 && layer.text.includes('%'); depth++) {
    const next = comparisonLayer(layer.text, true);
    if (next.text === layer.text) break;
    const previous = layer;
    layer = { text: next.text, starts: next.starts.map(i => previous.starts[i]!), ends: next.ends.map(i => previous.ends[i - 1]!) };
    yield layer;
  }
}

// Outbound checks must also catch a postcode joined to an item name or identifier.
export function hasPostalCode(value: string, postalCode?: string): boolean {
  const code = postalCharacters(postalCode).join('').toLowerCase();
  if (!code) return false;
  const contains = (text: string) => asciiDigits(text).toLowerCase().replace(/[^a-z0-9]/g, '').includes(code);
  for (const { text } of spellings(value)) if (contains(text)) return true;
  return false;
}

const currencies = new Set(Intl.supportedValuesOf('currency'));
const links = /https?:\/\/[^\s<>"'()]+/gi;

export function redactPostal(value: string, postalCode: string | undefined, identifier = false): string {
  const characters = postalCharacters(postalCode);
  if (!characters.length) return value;
  const { before, after } = postalBoundaries(characters, identifier);
  // Any punctuation may separate the code's characters, as a shopper might write it (92/780, CA92_780). In free
  // text a comma and space ends a clause, and a code never starts inside an amount ($1,927.80), after a currency
  // code (USD 927.80) or at the year of an ISO date. Inside a link these limits do not apply, but only there: a
  // link elsewhere in a note relaxes nothing.
  const numeric = characters.every(c => /\d/.test(c));
  const context = numeric ? String.raw`(?<!\p{Sc}\s*)(?<!\d[.,])(?!\d{4}-\d\d-\d\d\b)` : '';
  const pattern = (separator: string, guard: string) =>
    new RegExp(before + guard + characters.map(postalCharacterPattern).join(separator) + after, 'giu');
  const prose = pattern(postalCode?.includes(',') ? String.raw`[^\p{L}\p{N}]*` : String.raw`(?:(?!,\s)[^\p{L}\p{N}])*`, context);
  const link = pattern(String.raw`[^\p{L}\p{N}]*`, '');
  // A literal % before two digits can itself look like an escape. Collect
  // matches at every depth, then replace their union in the original text.
  const spans: [number, number][] = [];
  for (const { text, starts, ends } of spellings(value)) {
    const add = (match: RegExpMatchArray, base: number, inProse = false) => {
      const from = base + match.index!;
      // An amount after a currency code written as one, in capitals (USD 927.80); "all" or "top" is prose.
      const code = inProse && numeric ? /(?<![\p{L}\d])(\p{Lu}{3})\s*$/u.exec(text.slice(Math.max(0, from - 8), from))?.[1] : undefined;
      if (code && currencies.has(code)) return;
      spans.push([starts[from]!, ends[from + match[0].length - 1]!]);
    };
    for (const match of text.matchAll(prose)) add(match, 0, true);
    for (const url of text.matchAll(links)) for (const match of url[0].matchAll(link)) add(match, url.index!);
  }
  let result = '', start = 0;
  for (const [from, to] of spans.sort(([a], [b]) => a - b)) {
    if (from >= start) result += value.slice(start, from) + '[postal code]';
    start = Math.max(start, to);
  }
  return result + value.slice(start);
}

// Full-width letters and digits (U+FF10-FF19, FF21-FF3A, FF41-FF5A) read as the same code.
const fullWidth = (character: string) => String.fromCharCode(character.charCodeAt(0) + 0xfee0);
const letterClass = '\\p{L}';
// Read with the u flag: any decimal digit, in any script, is a digit neighbour.
const digitClass = '\\p{Nd}';
// Letters that mark a postal code joined to them as a place: the US state and territory codes.
const placePrefixes = 'ZIP|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR'
  .replace(/[A-Z]/g, c => `[${c}${fullWidth(c)}]`);

/** A pattern for one of the code's characters, in either case and in plain or full-width form; a digit also in any script. */
function postalCharacterPattern(character: string): string {
  const forms = new Set([character.toLowerCase(), character.toUpperCase()].flatMap(c => [c, fullWidth(c)]));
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
