// Reads a purchase case from JSON text, refusing anything the engine could not compare.
import { checkCase } from './case.ts';
import type { PurchaseCase } from './case.ts';
import { caseMismatch } from './schema.ts';

export function parseCase(text: string): PurchaseCase {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Invalid purchase case: not valid JSON'); }
  const problem = caseMismatch(value);
  if (problem) throw new Error(`Invalid purchase case: ${problem}`);
  const c = value as PurchaseCase;
  const errors = checkCase(c);
  if (errors.length) throw new Error(`Invalid purchase case: ${errors.join('; ')}`);
  return c;
}
