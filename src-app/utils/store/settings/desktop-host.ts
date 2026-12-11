/**
 * The desktop's settings host: the storage file, which every window of the app writes whole. A
 * window takes in what the others wrote when it gets the focus or shows (`onShown`), and before
 * each of its own writes (desktop-storage.ts); the keys taken in are told to their listeners, so
 * the stores loaded show the other window's change.
 */
import type { DesktopStorage } from '../desktop-storage';
import { storageSettingsHost, type SettingsHost, type Watchers } from './host';

export function desktopSettingsHost(
  file: DesktopStorage,
  onShown: (reread: () => void) => void
): SettingsHost & { watchers: Watchers } {
  const host = storageSettingsHost(file, changed => {
    file.onTakenIn(keys => changed(keys));
  });
  onShown(() => void file.refresh());
  return host;
}
