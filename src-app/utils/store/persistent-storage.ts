/**
 * The web and the PWA: ask once, at start, for the origin's storage to be persistent
 * (`navigator.storage.persist()`), so the browser doesn't clear the settings and the documents
 * under storage pressure. Chromium answers without asking the user. What it answered shows only
 * in the settings' About block. Not on the desktop (its own storage file) nor in VS Code.
 */
type StorageManagerLike = Pick<StorageManager, 'persist' | 'persisted'>;

let asked: Promise<boolean | null> | null = null;

function manager(): StorageManagerLike | null {
  const storage = (globalThis.navigator as Navigator | undefined)?.storage as
    | Partial<StorageManagerLike>
    | undefined;
  return storage?.persist && storage.persisted ? (storage as StorageManagerLike) : null;
}

/** Ask, once; null where the browser has no such thing (or it failed) */
export function askPersistentStorage(storage = manager()): Promise<boolean | null> {
  asked ??= (async () => {
    if (!storage) return null;
    try {
      return (await storage.persisted()) || (await storage.persist());
    } catch {
      return null;
    }
  })();
  return asked;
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
