// Reads a purchase case from JSON text, refusing anything the engine could not compare.
import { checkCase } from './case.ts';
import type { PurchaseCase } from './case.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseCase(text: string): PurchaseCase {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Invalid purchase case: not valid JSON'); }
  const shaped = isRecord(value) && typeof value.id === 'string' && isRecord(value.item) && isRecord(value.context)
    && isRecord(value.evidence) && Array.isArray(value.paths)
    && value.paths.every(p => isRecord(p) && typeof p.id === 'string' && isRecord(p.offered) && isRecord(p.eligibility)
      && isRecord(p.fulfilment) && Array.isArray(p.lines) && p.lines.every(isRecord));
  if (!shaped) throw new Error('Invalid purchase case: it needs an id, item, context, evidence and paths with their lines');
  const c = value as PurchaseCase;
  const errors = checkCase(c);
  if (errors.length) throw new Error(`Invalid purchase case: ${errors.join('; ')}`);
  return c;
}
