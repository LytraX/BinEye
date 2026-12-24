/**
 * The desktop's settings host: the storage file, which every window of the app writes whole. A
 * window takes in what the others wrote when it gets the focus or shows (`onShown`; the two events
 * of one focus read once), at the start of each settings write, and before each write of the file
 * (desktop-storage.ts), where a settings change is made again on what another window wrote. A read
 * costs nothing while the file's change stamp hasn't moved. The keys taken in are told to their
 * listeners, so the stores loaded show the other window's change.
 */
import type { DesktopStorage } from '../desktop-storage';
import { storageSettingsHost, type SettingsHost, type Watchers } from './host';

/** Focus and visibility events closer together than this are one focus: one read */
const SHOWN_GAP_MS = 100;

export function desktopSettingsHost(
  file: DesktopStorage,
  onShown: (reread: () => void) => void,
  now: () => number = () => performance.now()
): SettingsHost & { watchers: Watchers } {
  const host = storageSettingsHost(
    file,
    changed => {
      file.onTakenIn(keys => changed(keys));
    },
    (key, change) => {
      file.refresh();
      file.update(key, change);
    }
  );
  let shownAt = -Infinity;
  onShown(() => {
    const at = now();
    if (at - shownAt < SHOWN_GAP_MS) return;
    shownAt = at;
    file.refresh();
  });
  return { ...host, refresh: () => void file.refresh() };
}
