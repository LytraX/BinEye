/**
 * BitsMixer's session record (DOCUMENT.md, "The working copy"): the document's id, name and file,
 * kept the way Words' session is (the desktop's storage file, the browser's `localStorage`).
 * Apart from `document.ts` so the launch's decision (`start-route.ts`) reads it without loading
 * the document's code.
 */
import { hostStorage, type KeyValueStorage } from '@utils/store/host-storage';

export const BM_SESSION_KEY = 'bineye.bitsmixer.session';
export const BM_SESSION_VIEW_KEY = 'bineye.bitsmixer.sessionView';

export interface BmSessionRecord {
  docId: string;
  name: string;
  /** The desktop's file */
  path?: string | null;
  /** The web: the working copy has changes the user's file doesn't */
  dirty?: boolean;
  /**
   * A working copy was there when the record was written. Absent in records from
   * before: read as there, so such a record is never taken for an empty one
   */
  work?: boolean;
  /**
   * The web: the slot of the document's file (web-storage.ts, "slots"): its
   * working copy and its handle. Absent in records from before: the document's id, its first slot
   */
  slot?: string;
}

export function readBmSession(storage: KeyValueStorage = hostStorage): BmSessionRecord | null {
  try {
    const s = JSON.parse(storage.getItem(BM_SESSION_KEY) ?? 'null') as BmSessionRecord | null;
    return s && typeof s.docId === 'string' ? s : null;
  } catch {
    return null;
  }
}

/**
 * The record names a document to reopen: a file (the desktop's) or a working copy.
 * Nothing to reopen: no record, or one of a new document nothing was written for (no file, no
 * working copy), which opening BitsMixer would show as a new Untitled anyway
 */
export function bmSessionHasDocument(record: BmSessionRecord | null): boolean {
  if (!record) return false;
  return !!record.path || record.work !== false;
}
