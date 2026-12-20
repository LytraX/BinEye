import type { HostStorageRead, HostStorageValues, StorageWriteResult } from '@shared/host/bindings';
import type { KeyValueStorage } from './host-storage';

export type ValueChange = (value: string | null) => string | null;

/** How often a write starts again because another window's came between */
const WRITES_MOST = 5;

/** The desktop's storage file as a `KeyValueStorage`, with a way to wait for its writes */
export interface DesktopStorage extends KeyValueStorage {
  /**
   * Change a value that other windows change too. `change` is made again on what another window
   * wrote before this one's write, so neither is lost. It gives null to remove the value
   */
  update(key: string, change: ValueChange): void;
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
 *   copy of. A key changed here and not written yet keeps this window's value, and one changed by
 *   `update` gets the same change on the other window's value. The file's change stamp (from the
 *   load, each read and each write) lets a read skip the file while no other window wrote it, and
 *   the host refuse a write of what was read before another window's.
 */
export function createDesktopStorage(
  initial: HostStorageValues,
  write: (json: string, since?: string) => Promise<StorageWriteResult>,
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
  // Those of them changed by `update` alone, to be made again on another window's value
  const updates = new Map<string, { change: ValueChange; n: number }[]>();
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
    for (const key of new Set([...values.keys(), ...Object.keys(fresh), ...updates.keys()])) {
      const again = updates.get(key);
      if (unsaved.has(key) && !again) continue;
      const value = (again ?? []).reduce<string | null>(
        (last, { change }) => change(last),
        fresh[key] ?? null
      );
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

    let writing = new Map<string, number>();
    const attempt = (last: boolean) => {
      refresh();
      // The changes this write carries: written once it succeeds, unless changed again meanwhile
      writing = new Map(unsaved);
      const json = JSON.stringify(Object.fromEntries(values));
      return last || stamp === null ? write(json) : write(json, stamp);
    };
    try {
      let result = await attempt(false);
      for (let i = 2; i <= WRITES_MOST && result.error === 'file-changed'; i++)
        result = await attempt(i === WRITES_MOST);
      if (result.success) {
        for (const [key, n] of writing) {
          if (unsaved.get(key) === n) unsaved.delete(key);
          const later = updates.get(key)?.filter(one => one.n > n);
          if (later?.length) updates.set(key, later);
          else updates.delete(key);
        }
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

  const changed = (key: string, change?: ValueChange) => {
    const n = ++changes;
    if (!change) updates.delete(key);
    else if (updates.has(key) || !unsaved.has(key))
      updates.set(key, [...(updates.get(key) ?? []), { change, n }]);
    unsaved.set(key, n);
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
    update: (key, change) => {
      const before = values.get(key) ?? null;
      const value = change(before);
      if (value === before) return;
      if (value === null) values.delete(key);
      else values.set(key, value);
      changed(key, change);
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
