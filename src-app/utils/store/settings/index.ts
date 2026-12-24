/**
 * The settings layer (docs/en/architecture/SETTINGS.md): one host per app, chosen by where it runs.
 * - **VS Code:** its configuration and the extension's `globalState` (vscode-host.ts);
 * - **the desktop:** the storage file (desktop-host.ts); another window's writes are taken in
 *   when this window gets the focus, and before each of its own writes;
 * - **the web and the PWA:** `localStorage` (web-host.ts); other tabs' writes arrive by the `storage`
 *   event.
 */
import { isVSCode, vscodeApi } from '@utils/system';
import { desktop, localStorageStorage, type KeyValueStorage } from '../host-storage';
import { desktopSettingsHost } from './desktop-host';
import type { SettingsHost } from './host';
import { snapshotFromMeta, vscodeSettingsHost } from './vscode-host';
import { webSettingsHost } from './web-host';

export type { SettingsHost } from './host';
export { lastChanged } from './last-changed';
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

/** The desktop: the file read again when the window gets the focus or shows */
function desktopHost(): SettingsHost {
  if (!desktop) throw new Error('no storage file');
  return desktopSettingsHost(desktop, reread => {
    window.addEventListener('focus', reread);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reread();
    });
  });
}

/** The web: another tab's write arrives as a `storage` event (never for this tab's own) */
function webHost(): SettingsHost {
  return webSettingsHost(localStorageStorage, changed => {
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
