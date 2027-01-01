// Purchase-case files in one local directory, read when a page asks for them.
import { randomUUID } from 'node:crypto';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import type { PurchaseCase } from './engine/case.ts';
import { parseCase } from './engine/load.ts';

// A file name stem is the case's address. No dots, slashes or leading punctuation, so it stays in the directory.
const caseId = /^[A-Za-z0-9][\w-]{0,79}$/;
/** Whether an id can name a case file: the one grammar for reading, listing and writing. */
export const isCaseId = (id: string) => caseId.test(id);
export type CaseFile = { id: string; case: PurchaseCase } | { id: string; error: string };
/** The saved file is not the one this store last read or wrote, so another session has saved the case since. */
export class SavedCopyChanged extends Error {}
/** The saved file is not a valid case, so nothing can say what a save would replace. */
export class SavedCopyUnreadable extends Error {}

const busy = 5; // SQLITE_BUSY: another connection holds the lock.
const lockWaitMs = 10_000;
/**
 * Runs one save at a time across every process using the directory. SQLite's file lock belongs to its
 * process: the operating system frees it when that process ends, so a crash never leaves it held and no
 * live holder can lose it. The file itself stays empty.
 */
async function locked(dir: string, save: () => Promise<void>): Promise<void> {
  const lock = new DatabaseSync(join(dir, '.cases.lock'));
  try {
    for (const deadline = Date.now() + lockWaitMs; ; await wait(10)) {
      try {
        lock.exec('PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE');
        break;
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== busy || Date.now() > deadline) throw error;
      }
    }
    await save();
  } finally {
    lock.close();
  }
}
export type CaseStore = ReturnType<typeof caseStore>;

export function caseStore(dir: string) {
  // Writes of one case run one after another, in the order they were asked for.
  const writing = new Map<string, Promise<void>>();
  // What this store last took from or wrote to each file, to notice a save by another session.
  const seen = new Map<string, string>();
  const contentOf = (file: CaseFile) => ('error' in file ? file.error : JSON.stringify(file.case));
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
      // Validation messages can contain free-form path IDs and evidence names from the file.
      const reason = error instanceof Error && error.message === 'Invalid purchase case: not valid JSON'
        ? 'Invalid JSON' : 'Invalid case fields or evidence references';
      return { id, error: reason };
    }
  }
  return {
    read,
    /** Note that a session now works from this copy, so its next save may replace it. */
    take(file: CaseFile): void { seen.set(file.id, contentOf(file)); },
    /** Whether the file is a different copy from the one this store last took or wrote. */
    changed: (file: CaseFile): boolean => seen.get(file.id) !== contentOf(file),
    /** Writes the case to `<id>.json`. Each write publishes one whole snapshot by renaming its own temporary file.
     * Refuses to replace a copy another session saved, unless told to. A lock keeps that check and the
     * rename together when two processes save at once. */
    async write(id: string, record: PurchaseCase, replace = false): Promise<void> {
      if (!caseId.test(id)) throw new Error('the case id is not a plain file name');
      const text = JSON.stringify(record, null, 2) + '\n';
      const write = (writing.get(id) ?? Promise.resolve()).catch(() => {}).then(() => locked(dir, async () => {
        const current = replace ? undefined : await read(id);
        if (current && 'error' in current) throw new SavedCopyUnreadable(id);
        if (current && seen.get(id) !== contentOf(current)) throw new SavedCopyChanged(id);
        const temporary = join(dir, `.${id}.json.${randomUUID()}.tmp`);
        try {
          await writeFile(temporary, text, { flag: 'wx' });
          await rename(temporary, join(dir, `${id}.json`));
          seen.set(id, JSON.stringify(record));
        } catch (error) {
          await rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
      }));
      writing.set(id, write);
      try {
        await write;
      } finally {
        if (writing.get(id) === write) writing.delete(id);
      }
    },
    async list(): Promise<CaseFile[]> {
      const names = (await readdir(dir)).filter(name => name.endsWith('.json') && caseId.test(name.slice(0, -5))).sort();
      // Limit simultaneous reads without dropping later filenames from the purchase-date sort.
      const files: CaseFile[] = [];
      const batch = 32;
      for (let i = 0; i < names.length; i += batch) {
        const group = await Promise.all(names.slice(i, i + batch).map(name => read(name.slice(0, -5))));
        for (const file of group) if (file) files.push(file);
      }
      return files.sort((a, b) => ('case' in b ? b.case.context.purchaseOn : '').localeCompare('case' in a ? a.case.context.purchaseOn : '') || a.id.localeCompare(b.id));
    },
  };
}
