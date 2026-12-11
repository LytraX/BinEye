import type { HostStorageRead, HostStorageValues, StorageWriteResult } from '@shared/host/bindings';
import type { KeyValueStorage } from './host-storage';

/** The desktop's storage file as a `KeyValueStorage`, with a way to wait for its writes */
export interface DesktopStorage extends KeyValueStorage {
  /** Write a pending change now; resolves when every write asked so far is done (or failed) */
  flush(): Promise<void>;
  /**
   * Read the file again, when it changed since this window last read or wrote it, and take in
   * what other windows wrote to it: every key whose value there differs from this window's, except
   * the keys this window changed and hasn't written yet. The keys taken in go to the `onTakenIn`
   * listeners and are returned. No file (deleted, or unreadable and kept aside) takes in nothing:
   * this window keeps what it holds, and its next write puts it back.
   */
  refresh(): string[];
  /** `listener` with the keys a refresh took in; the unsubscribe */
  onTakenIn(listener: (keys: string[]) => void): () => void;
}

/**
 * The storage file of the desktop app (docs/en/architecture/HOST.md), kept in memory:
 * - reads are from memory (`initial` is the file's content when the page loaded);
 * - a change updates memory and schedules one write of the whole object through `write`
 *   (the `writeStorage` binding), on the next task, so the changes of one task are one write;
 * - writes run one at a time; changes made during a write are written after it, once;
 * - a failed write is reported to `onError`, and the next write (a change, or `flush`) writes
 *   everything again;
 * - other windows write the same file, each the whole of it: `read` (the `readStorage` binding)
 *   gives the file as it is now, and before each write, and at each `refresh`, the keys another
 *   window changed are taken in, so a write never puts back a value this window only held an old
 *   copy of. A key changed here and not written yet keeps this window's value. The file's change
 *   stamp (from the load, each read and each write) lets a read skip the file while no other
 *   window wrote it.
 */
export function createDesktopStorage(
  initial: HostStorageValues,
  write: (json: string) => Promise<StorageWriteResult>,
  {
    onError = error => console.error('BinEye: the storage file could not be written', error),
    read = () => ({ status: 'none' }),
    stamp: initialStamp = null,
  }: {
    onError?: (error: unknown) => void;
    read?: (since: string | null) => HostStorageRead;
    /** The file's change stamp when `initial` was read */
    stamp?: string | null;
  } = {}
): DesktopStorage {
  const values = new Map(Object.entries(initial));
  // The file's stamp as this window last read or wrote it
  let stamp = initialStamp;
  // The keys changed here and not written yet, each with the count of its last change
  const unsaved = new Map<string, number>();
  let changes = 0;
  const listeners = new Set<(keys: string[]) => void>();
  let dirty = false;
  // A write is queued on `chain` and hasn't started yet: it will write the latest values
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const refresh = (): string[] => {
    const result = read(stamp);
    if (result.status !== 'changed') return [];
    stamp = result.stamp;
    const fresh = result.storage;
    const taken: string[] = [];
    for (const key of new Set([...values.keys(), ...Object.keys(fresh)])) {
      if (unsaved.has(key)) continue;
      const value = fresh[key] ?? null;
      if (value === (values.get(key) ?? null)) continue;
      if (value === null) values.delete(key);
      else values.set(key, value);
      taken.push(key);
    }
    if (taken.length) listeners.forEach(fn => fn(taken));
    return taken;
  };

  const writeValues = async () => {
    queued = false;
    if (!dirty) return;
    dirty = false;

    refresh();
    // The changes this write carries: written once it succeeds, unless changed again meanwhile
    const writing = new Map(unsaved);
    try {
      const result = await write(JSON.stringify(Object.fromEntries(values)));
      if (result.success) {
        for (const [key, n] of writing) if (unsaved.get(key) === n) unsaved.delete(key);
        stamp = result.data ?? null;
      } else {
        dirty = true;
        onError(result.error ?? 'file-write-failed');
      }
    } catch (error) {
      dirty = true;
      onError(error);
    }
  };

  const flush = (): Promise<void> => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (dirty && !queued) {
      queued = true;
      chain = chain.then(writeValues);
    }
    return chain;
  };

  const changed = (key: string) => {
    unsaved.set(key, ++changes);
    dirty = true;
    timer ??= setTimeout(() => void flush(), 0);
  };

  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      if (values.get(key) === value) return;
      values.set(key, value);
      changed(key);
    },
    removeItem: key => {
      if (values.delete(key)) changed(key);
    },
    keys: () => [...values.keys()],
    flush,
    refresh,
    onTakenIn: listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
