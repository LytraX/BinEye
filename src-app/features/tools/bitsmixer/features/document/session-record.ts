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

// ---- put aside: the page stopped with it, so nothing opens it before the user asks ---------------

const ASIDE_KEY = `${BM_SESSION_KEY}.aside.`;
/** How long the document has to write its last changes: the page that stopped may not answer */
const FLUSH_LIMIT_MS = 2000;

/** By their keys, the oldest first */
const asides = (): string[] =>
  hostStorage
    .keys()
    .filter(key => key.startsWith(ASIDE_KEY))
    .sort();

/** A copy of a file has the same id, and unsaved work of its own */
const isSameWork = (a: BmSessionRecord, b: BmSessionRecord): boolean =>
  a.docId === b.docId &&
  (a.path ?? '') === (b.path ?? '') &&
  (a.slot ?? a.docId) === (b.slot ?? b.docId);

/** The work is open again, or gone */
export function forgetAside(record: BmSessionRecord): void {
  for (const key of asides()) {
    const kept = parseRecord(hostStorage.getItem(key));
    if (kept && isSameWork(kept, record)) hostStorage.removeItem(key);
  }
}

/** The work put aside that waits longest: its key, for `waitingRecord`, and its document's name */
export function asideWork(): { key: string; name: string } | null {
  desktop?.refresh();
  for (const key of asides()) {
    const kept = parseRecord(hostStorage.getItem(key));
    if (kept) return { key, name: kept.name };
  }
  return null;
}

let flushDocument: (() => Promise<void>) | null = null;
/** The open document's last changes, written before it's put aside */
export const onPutAside = (flush: () => Promise<void>): void => void (flushDocument = flush);

/**
 * The page stopped: the next one starts without its document. Unsaved work is kept, and offered in
 * the toolbar. Only the stored record is asked, since the document's own code may have stopped too
 */
export async function putDocumentAside(now = new Date()): Promise<void> {
  const flushed = (async () => flushDocument?.())().catch((error: unknown) =>
    console.warn('bitsmixer: the last changes before the document was put aside', error)
  );
  await Promise.race([flushed, new Promise(resolve => setTimeout(resolve, FLUSH_LIMIT_MS))]);
  bmPlace.clear().forEach((stored, i) => {
    const record = parseRecord(stored);
    if (!record || !bmSessionIsUnsaved(record)) return;
    // Another window's document may have taken its place before: it doesn't come back by itself
    if (!record.path) bmPlace.forgetLeft(record.docId);
    hostStorage.setItem(`${ASIDE_KEY}${now.toISOString()}.${i}`, stored);
  });
}

/**
 * The record that waits for a later start, by its document's id, or that was put aside, by its key,
 * unless a window has taken it by now
 */
export function waitingRecord(waiting: string): string | null {
  desktop?.refresh();
  return (
    bmPlace.left().get(waiting) ??
    (waiting.startsWith(ASIDE_KEY) ? hostStorage.getItem(waiting) : null)
  );
}

/** Whether a stored record, any window's, names the document */
export const isInSessions = (docId: string): boolean =>
  hostStorage
    .keys()
    .some(
      key =>
        key.startsWith(BM_SESSION_KEY) && parseRecord(hostStorage.getItem(key))?.docId === docId
    );
