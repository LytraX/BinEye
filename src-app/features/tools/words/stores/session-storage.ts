/**
 * The sheets store's session storage (docs/en/architecture/formats/SESSION_V2.md): session v2
 * under `bineye.session`, with a one-time migration from the legacy `bits-sheets-storage`, which
 * is never written. A stored value that can't be read is kept under
 * `bineye.session.unreadable.<ISO timestamp>` before anything can overwrite it.
 */
import i18n from 'i18next';
import { PersistStorage } from 'zustand/middleware';
import {
  LEGACY_SESSION_KEY,
  parseLegacySession,
  parseSession,
  serializeSession,
  SessionV2,
  SESSION_KEY,
  SESSION_V2_VERSION,
} from '@shared/format/session';
import { showSnack } from '@shared/ui/snack';
import { hostStorage, keepUnreadable, KeyValueStorage } from '@utils/store/host-storage';
import { sessionFromState, SessionState, stateFromSession } from '@domain/fs/session-adapter';
import pkg from '@root/package.json';

/** Why the previous session wasn't restored */
export type SessionRestoreNotice = 'unreadable' | 'newerVersion';

// Set while the store rehydrates (module load, before the snackbar exists); shown by the app
let pendingNotice: SessionRestoreNotice | null = null;

/**
 * The stored session (session v2, or the legacy session converted once), or null to start empty.
 * - `bineye.session` is read when it exists. If it can't be read, it is kept under an unreadable
 *   key and the store starts empty.
 * - Only when it doesn't exist, the legacy key is read and converted, and the result is written
 *   to `bineye.session` right away. The legacy value is never written, changed or removed.
 */
export function readSession(storage: KeyValueStorage = hostStorage): SessionV2 | null {
  const raw = storage.getItem(SESSION_KEY);

  if (raw !== null) {
    const result = parseSession(raw);

    if (result.success) {
      return result.session;
    }

    keepUnreadable(storage, SESSION_KEY, raw);
    pendingNotice = result.error.code === 'newerVersion' ? 'newerVersion' : 'unreadable';
    return null;
  }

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

  storage.setItem(SESSION_KEY, serializeSession(legacy.session));
  return legacy.session;
}

export function writeSession(state: SessionState, storage: KeyValueStorage = hostStorage): void {
  storage.setItem(SESSION_KEY, serializeSession(sessionFromState(state)));
}

/** zustand `persist` storage for the sheets store */
export function createSessionStorage(): PersistStorage<SessionState> {
  return {
    getItem: () => {
      const session = readSession();
      return session ? { state: stateFromSession(session), version: SESSION_V2_VERSION } : null;
    },
    setItem: (_name, value) => writeSession(value.state),
    removeItem: () => hostStorage.removeItem(SESSION_KEY),
  };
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
