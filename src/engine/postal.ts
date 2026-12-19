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

/**
 * The neighbours that make a match part of a longer token, and so not the code. A short code (an Australian
 * 2026 is also a year and part of model names) must stand alone. A long code that mixes letters and digits
 * (SW1A1AA) is withheld wherever it appears. A long code of one kind is withheld when other characters touch
 * it (CA92780) but not inside a longer run of its own kind (1927805). An identifier such as a part number keeps
 * its own characters: there the code must stand alone whatever its length.
 */
export function postalBoundaries(characters: string[], identifier = false): { before: string; after: string } {
  const strict = { before: '(?<![A-Za-z0-9])', after: '(?![A-Za-z0-9])' };
  if (identifier || characters.length < joinedPostalCharacters) return strict;
  const kinds = new Set(characters.map(character => /\d/.test(character) ? 'digit' : 'letter'));
  if (kinds.size > 1) return { before: '', after: '' };
  const kind = kinds.has('digit') ? '0-9' : 'A-Za-z';
  return { before: `(?<![${kind}])`, after: `(?![${kind}])` };
}
