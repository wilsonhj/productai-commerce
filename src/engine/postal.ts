// How a postal code is read wherever it must be withheld or refused: by the case server before an outside
// call, and by the case pages before anything is shown. Both read the code the same way.

/** A code shorter than this is too short to find reliably in other text, so it is neither refused nor withheld. */
export const minPostalCharacters = 3;
/** From this length a code is distinctive enough to withhold even where letters touch it, as in CA92780. */
const joinedPostalCharacters = 5;

/** The code's letters and digits, without spaces or punctuation, or an empty list for a code too short to find. */
export function postalCharacters(postalCode: string | undefined): string[] {
  const characters = [...(postalCode ?? '').normalize('NFKC').replace(/[^A-Za-z0-9]/g, '')];
  return characters.length >= minPostalCharacters ? characters : [];
}

// Full-width letters and digits (U+FF10-FF19, FF21-FF3A, FF41-FF5A) read as the same code.
const fullWidth = (character: string) => String.fromCharCode(character.charCodeAt(0) + 0xfee0);
const letterClass = 'A-Za-z\\uFF21-\\uFF3A\\uFF41-\\uFF5A';
const digitClass = '0-9\\uFF10-\\uFF19';
// Letters that mark a postal code joined to them as a place: the US state and territory codes.
const placePrefixes = 'ZIP|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR'
  .replace(/[A-Z]/g, c => `[${c}${fullWidth(c)}]`);

/** A pattern for one of the code's characters, in either case and in plain or full-width form. */
export function postalCharacterPattern(character: string): string {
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
export function postalBoundaries(characters: string[], identifier = false): { before: string; after: string } {
  // A URL escape such as %20 can precede the digits or a state prefix in a source note.
  const strict = { before: `(?:(?<![${letterClass}${digitClass}])|(?<=%[0-9a-f]{2}))`, after: `(?![${letterClass}${digitClass}])` };
  if (identifier || characters.length < joinedPostalCharacters) return strict;
  const kinds = new Set(characters.map(character => /\d/.test(character) ? 'digit' : 'letter'));
  if (kinds.size > 1) return { before: '', after: '' };
  if (kinds.has('letter')) return { before: `(?<![${letterClass}])`, after: `(?![${letterClass}])` };
  return { before: `(?:${strict.before}|(?<=${strict.before}(?:${placePrefixes})))`, after: strict.after };
}
