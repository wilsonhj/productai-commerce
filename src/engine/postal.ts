// How a postal code is read wherever it must be withheld or refused: by the case server before an outside
// call, and by the case pages before anything is shown. Both read the code the same way.

/** A code shorter than this is too short to find reliably in other text, so it is neither refused nor withheld. */
export const minPostalCharacters = 3;

// Unicode decimal digits occur in ordered groups of ten. Adjacent groups
// (e.g. mathematical styles) share a run, hence the modulo.
function asciiDigit(digit: string): string {
  if (/[0-9]/.test(digit)) return digit;
  const point = digit.codePointAt(0)!;
  let start = point;
  while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return String((point - start) % 10);
}

// Decompose rather than compose: a combining mark must not join a code's letter, or an escape's
// hex digit, into another character. The mark itself reads as a separator.
function normalized(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, ' ').replace(/\p{Nd}/gu, asciiDigit).toLowerCase();
}

/** Decoding layers inspected, as for an outbound product link. Text still encoded past them counts as a match. */
const decodingLayers = 3;

// Check each layer before decoding the next. A literal percent between digits
// can itself look like an escape. Invalid escapes must not mask valid ones.
function* spellings(value: string): Generator<string | null> {
  let text = normalized(value);
  for (let depth = 0; depth <= decodingLayers; depth++) {
    yield text;
    // Decode contiguous bytes together. A malformed byte becomes a separator
    // without suppressing a valid Unicode digit on either side of it.
    const decoded = text.replace(/(?:%[0-9a-f]{2})+/gi, run =>
      Buffer.from(run.replaceAll('%', ''), 'hex').toString('utf8'));
    if (decoded === text) return;
    text = normalized(decoded);
  }
  yield null;
}

// A part number or GTIN can contain the digits as part of a longer token.
// Match complete sequences of tokens only, including split codes like SW1A 1AA.
function standalone(text: string, code: string): boolean {
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.some((word, index) => {
    let candidate = word;
    while (candidate.length < code.length && code.startsWith(candidate) && index + 1 < words.length) {
      candidate += words[++index];
    }
    return candidate === code;
  });
}

export function hasPostalCode(value: string, postalCode?: string, kind: 'text' | 'identifier' = 'text'): boolean {
  if (!postalCode) return false;
  // Imported destinations can be encoded independently of the item or link.
  // Keep intermediate spellings too, since a literal percent can resemble an escape.
  const codes = new Set<string>();
  for (const spelling of spellings(postalCode)) {
    // If the destination cannot be decoded within the limit, no field can be cleared.
    if (spelling === null) return true;
    const code = spelling.replace(/[^a-z0-9]/g, '');
    if (code.length >= minPostalCharacters) codes.add(code);
  }
  if (!codes.size) return false;
  for (const text of spellings(value)) {
    if (text === null) return true;
    const compact = text.replace(/[^a-z0-9]/g, '');
    for (const code of codes) {
      if (kind === 'identifier' ? standalone(text, code) : compact.includes(code)) return true;
    }
  }
  return false;
}

export const publicAddress = (url: URL): string => url.origin + url.pathname;

/** Inspect only a retained product address when checking a claim. Pages also inspect addresses quoted in notes. */
export function inspectSource(value: string, postalCode?: string): 'public' | 'private' | 'unsafe' {
  if (hasPostalCode(value, postalCode)) return 'private';
  let spelling = value;
  // As many layers as the postal check reads; an address still encoded past them is not linked.
  for (let depth = 0; depth <= decodingLayers; depth++) {
    const parsed = URL.parse(spelling);
    if (parsed && hasPostalCode(publicAddress(parsed), postalCode)) return 'private';
    // A decoded ? or # can be path data. Resolve dot segments beyond it as well,
    // without changing the original address used for a public link.
    if (depth && postalCode && /[?#]/.test(spelling)) {
      const path = URL.parse(spelling.replaceAll('?', '%3F').replaceAll('#', '%23'));
      if (path && hasPostalCode(publicAddress(path), postalCode)) return 'private';
    }
    if (!parsed || /[\u0000-\u001f\u007f\\]/.test(spelling)) return 'unsafe';
    // An escaped percent can stand alone after decoding, even before a word ("50%off"). One
    // followed by a hex digit reads as a malformed escape ("%2G", "%co") and still fails closed.
    const encoded = depth ? spelling.replace(/%(?![0-9a-f])/gi, '%25') : spelling;
    if (!encoded.includes('%')) return 'public';
    try {
      const decoded = decodeURIComponent(encoded);
      if (decoded === spelling) return 'public';
      spelling = decoded;
    } catch {
      return 'unsafe';
    }
  }
  return 'unsafe';
}
