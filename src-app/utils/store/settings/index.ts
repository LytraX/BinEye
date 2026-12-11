/**
 * The settings layer (docs/en/architecture/SETTINGS.md): one host per app, chosen by where it runs.
 * - **VS Code:** its configuration and the extension's `globalState` (vscode-host.ts);
 * - **the desktop:** the storage file; another window's writes are read again when this window
 *   gets the focus;
 * - **the web and the PWA:** `localStorage`; other tabs' writes arrive by the `storage` event.
 */
import { isVSCode, vscodeApi } from '@utils/system';
import { desktop, localStorageStorage, type KeyValueStorage } from '../host-storage';
import { storageSettingsHost, type SettingsHost } from './host';
import { snapshotFromMeta, vscodeSettingsHost } from './vscode-host';

export type { SettingsHost } from './host';
export type { SettingsDefinition, VsCodeLeaf } from './schema';
export { createSettingsStore, type SettingsStore, type SettingsUpdate } from './settings-store';

/** The webview's own localStorage, for the migration; null when it can't be used */
function webviewLocalStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorageStorage;
  } catch {
    return null;
  }
}

function vscodeHost(api: VsCodeApi): SettingsHost {
  return vscodeSettingsHost(
    snapshotFromMeta(typeof document === 'undefined' ? undefined : document),
    message => api.postMessage(message),
    onMessage => window.addEventListener('message', event => onMessage(event.data)),
    webviewLocalStorage()
  );
}

/** The desktop: the file read again when the window gets the focus, its changed keys told */
function desktopHost(): SettingsHost {
  const file = desktop;
  if (!file) throw new Error('no storage file');
  const host = storageSettingsHost(file);
  const reread = () => {
    const fresh = window.bineye?.readStorage?.();
    if (!fresh) return;
    const changed = host.watchers.keys().filter(key => (fresh[key] ?? null) !== file.getItem(key));
    for (const key of changed) file.adopt(key, fresh[key] ?? null);
    if (changed.length) host.watchers.notify(changed);
  };
  window.addEventListener('focus', reread);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reread();
  });
  return host;
}

/** The web: another tab's write arrives as a `storage` event (never for this tab's own) */
function webHost(): SettingsHost {
  return storageSettingsHost(localStorageStorage, changed => {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    window.addEventListener('storage', event => {
      if (event.storageArea !== null && event.storageArea !== localStorage) return;
      changed(event.key === null ? null : [event.key]);
    });
  });
}

/** The app's settings host */
export const settingsHost: SettingsHost =
  isVSCode && vscodeApi ? vscodeHost(vscodeApi) : desktop ? desktopHost() : webHost();
