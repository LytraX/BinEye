import { vscodeApi } from '@utils/system';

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
 * Where the session lives: the VS Code webview state in VS Code, localStorage everywhere else
 * (browser, PWA, desktop).
 */
export const hostStorage: KeyValueStorage = vscodeApi
  ? vscodeStateStorage(vscodeApi)
  : localStorageStorage;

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
