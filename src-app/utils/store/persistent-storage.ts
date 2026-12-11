/**
 * The installed app (the PWA) on the web: ask, once ever, for the origin's storage to be
 * persistent (`navigator.storage.persist()`), so the browser doesn't clear the settings and the
 * documents under storage pressure. Only installed: a browser tab never asks, and some browsers
 * (Firefox) ask the user, which a page opened for a moment shouldn't do. Once asked, it is
 * recorded and not asked again, whatever the answer. What the browser keeps shows only in the
 * settings' About block. Not on the desktop (its own storage file) nor in VS Code.
 */
import type { KeyValueStorage } from './host-storage';

type StorageManagerLike = Pick<StorageManager, 'persist' | 'persisted'>;

/** The key that records the question was asked */
export const PERSIST_ASKED_KEY = 'bineye.persistentStorageAsked';

function manager(): StorageManagerLike | null {
  const storage = (globalThis.navigator as Navigator | undefined)?.storage as
    | Partial<StorageManagerLike>
    | undefined;
  return storage?.persist && storage.persisted ? (storage as StorageManagerLike) : null;
}

/**
 * Ask when the app runs installed, its storage isn't persistent yet and it was never asked; true
 * when it asked. `record` keeps that it was asked.
 */
export async function askPersistentStorage({
  installed,
  record,
  storage = manager(),
}: {
  installed: boolean;
  record: KeyValueStorage;
  storage?: StorageManagerLike | null;
}): Promise<boolean> {
  if (!installed || !storage || record.getItem(PERSIST_ASKED_KEY) !== null) return false;
  try {
    if (await storage.persisted()) return false;
    record.setItem(PERSIST_ASKED_KEY, new Date().toISOString());
    await storage.persist();
    return true;
  } catch {
    return false;
  }
}

/** Whether the storage is persistent now; null where the browser can't say */
export async function isStoragePersisted(storage = manager()): Promise<boolean | null> {
  if (!storage) return null;
  try {
    return await storage.persisted();
  } catch {
    return null;
  }
}
