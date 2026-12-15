// Reads a purchase case from JSON text, refusing anything the engine could not compare. The same
// gate decides whether the case server may keep a changed case, so every kept case can be saved and read back.
import { checkCase } from './case.ts';
import type { PurchaseCase } from './case.ts';
import { caseMismatch, maxPaths } from './schema.ts';

/**
 * Why a value is not a purchase case a case file can hold, or null when it is one. When the value
 * departs from the file schema, `at` is the first place it does, and the one problem names it; past
 * the schema, `at` is null and the problems are the case rules it breaks.
 */
export function validateCase(value: unknown): { at: string; problems: [string] } | { at: null; problems: string[] } | null {
  const at = caseMismatch(value);
  if (at) {
    // Only a case refused for its number of paths is told the limit; any earlier problem is named as it is.
    const paths = (value as { paths?: unknown }).paths;
    return { at, problems: [at === 'case.paths' && Array.isArray(paths) && paths.length > maxPaths ? `${at}: a case holds at most ${maxPaths} ways to buy` : at] };
  }
  const problems = checkCase(value as PurchaseCase);
  return problems.length ? { at: null, problems } : null;
}

export function parseCase(text: string): PurchaseCase {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Invalid purchase case: not valid JSON'); }
  const invalid = validateCase(value);
  if (invalid) throw new Error(`Invalid purchase case: ${invalid.problems.join('; ')}`);
  return value as PurchaseCase;
}
