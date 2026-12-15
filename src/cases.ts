// Purchase-case files in one local directory, read when a page asks for them.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PurchaseCase } from './engine/case.ts';
import { parseCase } from './engine/load.ts';

// A file name stem is the case's address. No dots, slashes or leading punctuation, so it stays in the directory.
const caseId = /^[A-Za-z0-9][\w-]{0,79}$/;
export type CaseFile = { id: string; case: PurchaseCase } | { id: string; error: string };

export function caseStore(dir: string) {
  async function read(id: string): Promise<CaseFile | undefined> {
    if (!caseId.test(id)) return undefined;
    let text: string;
    try {
      text = await readFile(join(dir, `${id}.json`), 'utf8');
    } catch {
      return undefined;
    }
    try {
      return { id, case: parseCase(text) };
    } catch (error) {
      return { id, error: error instanceof Error ? error.message.slice(0, 500) : 'unreadable' };
    }
  }
  return {
    read,
    async list(): Promise<CaseFile[]> {
      const names = (await readdir(dir)).filter(name => name.endsWith('.json') && caseId.test(name.slice(0, -5))).sort();
      const files = await Promise.all(names.slice(0, 200).map(name => read(name.slice(0, -5))));
      return files.filter((file): file is CaseFile => file !== undefined)
        .sort((a, b) => ('case' in b ? b.case.context.purchaseOn : '').localeCompare('case' in a ? a.case.context.purchaseOn : '') || a.id.localeCompare(b.id));
    },
  };
}
