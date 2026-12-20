import { isCppBackend, vscodeApi } from '@utils/system';
import { createDesktopStorage, DesktopStorage } from './desktop-storage';

/** String values by key */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

export const localStorageStorage: KeyValueStorage = {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
  keys: () => Object.keys(localStorage),
};

// Webview state: one serialized string per storage key
type VsCodeState = Record<string, string | undefined>;

/** Properties of the VS Code webview state object (getState/setState) */
function vscodeStateStorage(api: VsCodeApi): KeyValueStorage {
  const state = () => api.getState<VsCodeState>() || {};

  return {
    getItem: key => state()[key] ?? null,
    setItem: (key, value) => {
      const next = state();
      next[key] = value;
      api.setState(next);
    },
    removeItem: key => {
      const next = state();
      if (!Object.prototype.hasOwnProperty.call(next, key)) return;
      delete next[key];
      api.setState(next);
    },
    keys: () => Object.keys(state()),
  };
}

/**
 * The desktop's storage file (docs/en/architecture/HOST.md), or null outside the desktop app. The
 * host gives the file's content in `window.bineye.storage`; when it couldn't read the file, the
 * storage is kept in memory only, so nothing is written over the file.
 */
function desktopStorage(): DesktopStorage | null {
  const write = window.writeStorage;
  if (!isCppBackend || !write) return null;

  const initial = window.bineye.storage;
  if (!initial) {
    console.error('BinEye: no storage file content from the host; nothing will be stored');
    return createDesktopStorage({}, () => Promise.resolve({ success: true }));
  }
  return createDesktopStorage(initial, (json, since) => write(json, since), {
    read: since => window.bineye.readStorage?.(since) ?? { status: 'none' },
    stamp: window.bineye.storageStamp ?? null,
  });
}

/** The desktop's storage file, or null outside the desktop app */
export const desktop = desktopStorage();

/**
 * Where the session lives: the VS Code webview state in VS Code, the storage file on the
 * desktop, localStorage in the browser and the PWA.
 */
export const hostStorage: KeyValueStorage = vscodeApi
  ? vscodeStateStorage(vscodeApi)
  : (desktop ?? localStorageStorage);

/**
 * The key-value storage of the settings on the web and the desktop: the storage file on the
 * desktop, localStorage elsewhere. The settings themselves go through `@utils/store/settings`,
 * which keeps them in VS Code's configuration in VS Code; the dialogs' folders (desktop only) use
 * this directly.
 */
export const settingsStorage: KeyValueStorage = desktop ?? localStorageStorage;

/** The name of the unreadable storage file the desktop host kept aside at this load, or null */
export const hostStorageUnreadable: string | null = desktop
  ? (window.bineye.storageUnreadable ?? null)
  : null;

/** Writes that are debounced elsewhere and must reach the storage before it is flushed */
const beforeFlush = new Set<() => void>();

/**
 * Run `flush` before every storage flush, so a pending debounced write (the settings) is part
 * of it. Returns the unregister function.
 */
export function onBeforeStorageFlush(flush: () => void): () => void {
  beforeFlush.add(flush);
  return () => beforeFlush.delete(flush);
}

/**
 * Write what is pending now: the writes registered with `onBeforeStorageFlush`, then, on the
 * desktop, the storage file. Resolves when the file write is done (at once in other hosts, whose
 * storage writes are synchronous).
 */
export function flushHostStorage(): Promise<void> {
  beforeFlush.forEach(flush => flush());
  return desktop ? desktop.flush() : Promise.resolve();
}

/**
 * Keep a stored value that couldn't be read under `<key>.unreadable.<ISO timestamp>`, in the same
 * storage, so a later write to `key` doesn't lose it. A value that is already kept under such a
 * key (the app restarted before anything was written) isn't copied again. Returns the key that
 * holds the copy.
 */
export function keepUnreadable(
  storage: KeyValueStorage,
  key: string,
  raw: string,
  now = new Date()
): string {
  const prefix = `${key}.unreadable.`;
  const kept = storage.keys().find(k => k.startsWith(prefix) && storage.getItem(k) === raw);

  if (kept) {
    return kept;
  }

  const copyKey = `${prefix}${now.toISOString()}`;
  storage.setItem(copyKey, raw);
  return copyKey;
}
