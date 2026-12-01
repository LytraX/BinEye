/**
 * The desktop keeps the embedded entries a document's history still refers to in a work container
 * of their own, with no note beside it. A window that ends without removing it (a quit, a crash)
 * leaves it, so each container is recorded when made and swept at the next start: the ones no
 * window holds open.
 */
export interface ArchiveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'bineye.bitsmixer.historyArchives';

function read(storage: ArchiveStorage): string[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function write(storage: ArchiveStorage, ids: string[]): void {
  try {
    storage.setItem(KEY, JSON.stringify(ids));
  } catch (error) {
    console.warn('bitsmixer: the history archives were not recorded', error);
  }
}

export function recordHistoryArchive(storage: ArchiveStorage, id: string): void {
  const ids = read(storage);
  if (!ids.includes(id)) write(storage, [...ids, id]);
}

export function forgetHistoryArchive(storage: ArchiveStorage, id: string): void {
  write(
    storage,
    read(storage).filter(known => known !== id)
  );
}

/** What the sweep asks of the host */
export interface ArchiveHost {
  /** The container's file, or null when it is gone */
  locate(id: string): Promise<string | null>;
  /** Whether no window holds the file open for writing (the host refuses a second writer) */
  free(file: string): Promise<boolean>;
  remove(id: string): Promise<void>;
}

/** Removes the recorded containers nobody holds open; returns the ones it removed */
export async function sweepHistoryArchives(
  storage: ArchiveStorage,
  host: ArchiveHost,
  own?: string
): Promise<string[]> {
  const removed: string[] = [];
  for (const id of read(storage)) {
    if (id === own) continue;
    try {
      const file = await host.locate(id);
      if (file !== null) {
        if (!(await host.free(file))) continue;
        await host.remove(id);
        removed.push(id);
      }
      forgetHistoryArchive(storage, id);
    } catch (error) {
      console.warn('bitsmixer: a history archive was not swept', error);
    }
  }
  return removed;
}
