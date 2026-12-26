/**
 * BitsMixer's session record (DOCUMENT.md, "The working copy"): the document's id, name and file,
 * kept the way Words' session is (the desktop's storage file, the browser's `localStorage`).
 * Apart from `document.ts` so the launch's decision (`start-route.ts`) reads it without loading
 * the document's code.
 */
import { desktop, hostStorage, type KeyValueStorage } from '@utils/store/host-storage';
import { makeSessionPlace } from '@utils/store/session-place';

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
  /** The document has no file yet: New made it, or it came from an example */
  isNew?: boolean;
  /** The example the document is, while nothing was written for it: a reload shows it again */
  example?: string;
  /**
   * The web: the slot of the document's file (web-storage.ts, "slots"): its
   * working copy and its handle. Absent in records from before: the document's id, its first slot
   */
  slot?: string;
}

function parseRecord(stored: string | null): BmSessionRecord | null {
  try {
    const s = JSON.parse(stored ?? 'null') as BmSessionRecord | null;
    return s && typeof s.docId === 'string' ? s : null;
  } catch {
    return null;
  }
}

export const bmPlace = makeSessionPlace({
  tool: 'bitsmixer',
  key: BM_SESSION_KEY,
  beside: BM_SESSION_VIEW_KEY,
  hasDocument: stored => bmSessionHasDocument(parseRecord(stored)),
  isUnsaved: stored => bmSessionIsUnsaved(parseRecord(stored)),
});
// Before the launch's decision reads the record
bmPlace.takeLeft();

export const readBmSession = (storage: KeyValueStorage = hostStorage): BmSessionRecord | null =>
  parseRecord(bmPlace.read(storage));

/**
 * The record names a document to reopen: a file (the desktop's) or a working copy.
 * Nothing to reopen: no record, or one of a new document nobody touched (nothing was written for
 * it, or every change was undone)
 */
export function bmSessionHasDocument(record: BmSessionRecord | null): boolean {
  if (!record) return false;
  if (record.isNew && record.dirty === false) return false;
  return !!record.path || record.work !== false;
}

/** The record's document has changes its file doesn't: leaving it loses them */
export function bmSessionIsUnsaved(record: BmSessionRecord | null): boolean {
  return bmSessionHasDocument(record) && record?.dirty !== false;
}

/**
 * Before the desktop writes a record over the stored one: unsaved work with no file has nothing else
 * that leads to it, so its record is kept for a later start, unless its document is one of `except`.
 * Gives that document's id
 */
export function leaveOtherRecord(except: (string | null)[]): string | null {
  desktop?.refresh();
  const stored = bmPlace.read();
  const there = parseRecord(stored);
  if (stored === null || !there || except.includes(there.docId)) return null;
  if (there.path || !bmSessionIsUnsaved(there)) return null;
  bmPlace.leave(there.docId, stored);
  return there.docId;
}

/** The record that waits for a later start, unless one has taken it in by now */
export function waitingRecord(docId: string): string | null {
  desktop?.refresh();
  return bmPlace.left().get(docId) ?? null;
}

/** Whether a stored record, any window's, names the document */
export const isInSessions = (docId: string): boolean =>
  hostStorage
    .keys()
    .some(
      key =>
        key.startsWith(BM_SESSION_KEY) && parseRecord(hostStorage.getItem(key))?.docId === docId
    );
