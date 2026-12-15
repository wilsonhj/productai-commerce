// Local case pages: read purchase-case files from a directory on this computer.
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

export type CaseSettings = { dir: string };

export function caseSettings(env: NodeJS.ProcessEnv, local: boolean): CaseSettings | undefined {
  const setting = env.CASES_DIR?.trim();
  if (!setting) return undefined;
  // A case names sellers the shopper chose and can hold a postal code, so it is never served publicly.
  if (!local) throw new Error('Case pages run on a loopback server only; unset CASES_DIR for this profile');
  const dir = resolve(setting);
  let isDirectory = false;
  try { isDirectory = statSync(dir).isDirectory(); } catch { /* reported below */ }
  if (!isDirectory) throw new Error('CASES_DIR must name an existing directory');
  return { dir };
}
