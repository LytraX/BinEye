/**
 * The session storage (docs/en/architecture/formats/SESSION_V2.md): session v2 under
 * `bineye.session`, with a one-time migration from the legacy `bits-sheets-storage`, which is
 * never written. A stored value that can't be read is kept under
 * `bineye.session.unreadable.<ISO timestamp>` before anything can overwrite it, and one that
 * crashed the app is kept under `bineye.session.crashed.<ISO timestamp>` when the user restarts
 * empty.
 *
 * The session is the document store's document plus the view-state store's state.
 */
import i18n from 'i18next';
import {
  defaultSheetView,
  LEGACY_SESSION_KEY,
  parseLegacySession,
  parseSession,
  serializeSession,
  SessionV2,
  SESSION_KEY,
} from '@shared/format/session';
import { showSnack } from '@shared/ui/snack';
import {
  desktop,
  hostStorage,
  hostStorageUnreadable,
  keepUnreadable,
  KeyValueStorage,
} from '@utils/store/host-storage';
import { toolOfPath } from '@shared/domain/tools';
import { makeSessionPlace } from '@utils/store/session-place';
import { freshWindow } from '@utils/system';
import pkg from '@root/package.json';
import { useDocumentStore } from './document-store';
import { emptyDocument, toDocument } from '@shared/tools/words/edit/sheets';
import { isUntouched, useViewStateStore } from './view-state-store';

const viewOf = (stored: string) => {
  const read = parseSession(stored);
  return read.success ? read.session : null;
};

export const wordsPlace = makeSessionPlace({
  tool: 'words',
  key: SESSION_KEY,
  hasDocument(stored) {
    const view = viewOf(stored)?.view;
    return !!view?.file && !isUntouched(view);
  },
  // One that can't be read stays until it's kept aside (`readSession`)
  isUnsaved: isUnsavedSession,
});

function isUnsavedSession(stored: string): boolean {
  const session = viewOf(stored);
  return !session || (session.view.isUnsaved && session.document.sheets.length > 0);
}

/** Unsaved work with no other place, for a later start: once, whichever window leaves it */
function leave(stored: string): void {
  if ([...wordsPlace.left().values()].includes(stored)) return;
  wordsPlace.leave(`${new Date().toISOString()}.${crypto.randomUUID()}`, stored);
}

/** Why the previous session wasn't restored */
export type SessionRestoreNotice = 'unreadable' | 'newerVersion';

/** The name a file-less document gets, the same a new untitled document has (`UNTITLED` in
 * `sheet-actions.ts`, 1.5.4's fallback for a sheet added to a file-less store) */
const UNTITLED_FILE_NAME = 'Untitled.words.bineye';

/**
 * A document with sheets always has a file. 1.1.x and 1.2.0 stored their sheets without a
 * `documentFile` (it came in 1.5.0), and 2.0.0 wrote such a session back as a v2 session with
 * `file: null`; the Words surface shows the toolbar and the sheet tabs only with a file, so those
 * users were stuck on one sheet. A restored session with sheets and no file gets the untitled
 * name, marked unsaved like a new untitled document (1.5.4's own fallback did the same): the
 * toolbar and Save can use it, and the next write stores it. Sessions without sheets keep the
 * welcome. Repairs v2 sessions too, so it lives here and not in the frozen legacy reader.
 */
function repairMissingFile(session: SessionV2): void {
  if (session.view.file === null && session.document.sheets.length > 0) {
    session.view.file = { name: UNTITLED_FILE_NAME };
    session.view.isUnsaved = true;
  }
}

// Set while the store rehydrates (module load, before the snackbar exists); shown by the app. On
// the desktop, a storage file the host couldn't read (and kept aside) gets the same notice.
let pendingNotice: SessionRestoreNotice | null = hostStorageUnreadable ? 'unreadable' : null;

/**
 * The stored session (session v2, or the legacy session converted once), or null to start empty.
 * - `bineye.session` is read when it exists. If it can't be read, it is kept under an unreadable
 *   key and the store starts empty.
 * - Only when it doesn't exist, the legacy key is read and converted, and the result is written
 *   to `bineye.session` right away. The legacy value is never written, changed or removed.
 * - A session with sheets and no file gets the untitled name (`repairMissingFile`).
 */
export function readSession(storage: KeyValueStorage = hostStorage): SessionV2 | null {
  const raw = wordsPlace.read(storage);
  mine = raw;

  if (raw !== null) {
    const result = parseSession(raw);

    if (result.success) {
      repairMissingFile(result.session);
      return result.session;
    }

    keepUnreadable(storage, SESSION_KEY, raw);
    pendingNotice = result.error.code === 'newerVersion' ? 'newerVersion' : 'unreadable';
    return null;
  }

  if (freshWindow !== null) return null;

  const legacyRaw = storage.getItem(LEGACY_SESSION_KEY);

  if (legacyRaw === null) {
    return null;
  }

  const legacy = parseLegacySession(legacyRaw);

  if (!legacy.success) {
    // Nothing to copy: the legacy key is never written
    pendingNotice = 'unreadable';
    return null;
  }

  // Repaired before the migration is written, so `bineye.session` holds the session with its file
  repairMissingFile(legacy.session);
  storage.setItem(SESSION_KEY, serializeSession(legacy.session));
  return legacy.session;
}

/**
 * The session of the current state: the document, and the view state. Every number sheet gets a
 * `view.sheets` entry (the defaults when it has none); other entries are left out.
 */
export function sessionFromStores(): SessionV2 {
  const document = useDocumentStore.getState().getDocument();
  const { activeSheetId, file, isUnsaved, isNew, sheets } = useViewStateStore.getState();

  return {
    document,
    view: {
      activeSheetId,
      file: file
        ? {
            name: file.name,
            ...(file.path !== undefined ? { path: file.path, mark: file.mark } : {}),
          }
        : null,
      isUnsaved,
      ...(isNew ? { isNew } : {}),
      sheets: Object.fromEntries(
        document.sheets.flatMap(sheet =>
          sheet.type === 'number' ? [[sheet.id, sheets[sheet.id] ?? defaultSheetView()]] : []
        )
      ),
    },
  };
}

/** The session this window last read or wrote */
let mine: string | null = null;

/** Write the current session */
export function writeSession(storage: KeyValueStorage = hostStorage): void {
  const session = serializeSession(sessionFromStores());
  makeRoom(session);
  mine = session;
  wordsPlace.write(mine, storage);
}

/**
 * Before this window's session takes the shared place: what another window has unsaved there is left
 * for a later start. What was left of this window's own work goes, as `session` is what became of it
 */
function makeRoom(session: string): void {
  desktop?.refresh();
  for (const [id, stored] of wordsPlace.left())
    if (stored === mine && stored !== session) wordsPlace.forgetLeft(id);
  // An agent's window has a place of its own, and the web's tabs share theirs
  if (freshWindow !== null || !desktop) return;
  const there = wordsPlace.read();
  if (there !== null && there !== mine && there !== session && isUnsavedSession(there))
    leave(there);
}

/** Whether another window has put its own session in the place of this one's */
export function isReplaced(): boolean {
  desktop?.refresh();
  return wordsPlace.read() !== mine;
}

/**
 * What was restored here isn't this window's work: a file takes its place with nothing asked. The next
 * write leaves it for a later start
 */
export function disownSession(): void {
  mine = null;
}

/**
 * A window of the user's closes, its session written. Another window may have put its own in the place
 * since: unsaved work of this one goes there again, or is left for a later start beside work that is
 * unsaved too
 */
export function keepUnsavedSession(): void {
  if (freshWindow !== null) return;
  const isFree = wordsPlace.isFree();
  if (wordsPlace.read() === mine) return;
  const session = sessionFromStores();
  if (!session.view.isUnsaved || !session.document.sheets.length) return;
  if (isFinished(session)) return;
  if (isFree) writeSession();
  else leave(serializeSession(session));
}

/**
 * Whether another window saved the file of this one's document since. It started from this one's work
 * then, and went on: had this one changed it after that, the other would have left it for a later start
 */
function isFinished(session: SessionV2): boolean {
  const there = viewOf(wordsPlace.read() ?? '')?.view;
  const path = session.view.file?.path;
  return !!there && !there.isUnsaved && path !== undefined && there.file?.path === path;
}

/** The session of an app with no sheets */
export function emptySession(): SessionV2 {
  return {
    document: toDocument(emptyDocument()),
    view: { activeSheetId: null, file: null, isUnsaved: false, sheets: {} },
  };
}

/**
 * Start the next run empty after a crash: the stored session is kept under
 * `bineye.session.crashed.<ISO timestamp>`, and an empty session is stored in its place (an absent
 * one would let the legacy session be migrated again). Nothing is removed. Unsaved work comes back at
 * a later start when another tool was shown. Returns the key that holds the copy, or null when no
 * session was stored.
 */
export function keepCrashedSession(
  storage: KeyValueStorage = hostStorage,
  now = new Date()
): string | null {
  const raw = wordsPlace.read(storage);
  let copyKey: string | null = null;

  if (raw !== null) {
    copyKey = `${SESSION_KEY}.crashed.${now.toISOString()}`;
    storage.setItem(copyKey, raw);
    if (toolOfPath(location.pathname) !== 'words' && isUnsavedSession(raw)) leave(raw);
  }

  wordsPlace.write(serializeSession(emptySession()), storage);
  return copyKey;
}

/**
 * Restore the stored session into the document and view-state stores (on start). Nothing is
 * written, except for the one-time legacy migration (`readSession`). Returns whether a session
 * was restored.
 */
export function restoreSession(storage: KeyValueStorage = hostStorage): boolean {
  const session = readSession(storage);

  if (!session) {
    return false;
  }

  useDocumentStore.getState().load(session.document);
  useViewStateStore.getState().load(session.view);
  return true;
}

/** Takes the notice left by the last read, if any */
export function takeSessionRestoreNotice(): SessionRestoreNotice | null {
  const notice = pendingNotice;
  pendingNotice = null;
  return notice;
}

/** Shows the snack for a session that wasn't restored. Call once the snackbar is mounted. */
export function showSessionRestoreNotice(): void {
  const notice = takeSessionRestoreNotice();

  if (notice) {
    showSnack(i18n.t(`messages.session.restore.${notice}`, { tool: pkg.displayName }), {
      variant: 'warning',
      autoHideDuration: 10000,
    });
  }
}
