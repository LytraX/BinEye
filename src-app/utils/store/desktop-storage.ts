import type { HostStorageValues, WriteResult } from '@shared/host/bindings';
import type { KeyValueStorage } from './host-storage';

/** The desktop's storage file as a `KeyValueStorage`, with a way to wait for its writes */
export interface DesktopStorage extends KeyValueStorage {
  /** Write a pending change now; resolves when every write asked so far is done (or failed) */
  flush(): Promise<void>;
  /**
   * Take a key's value as another window wrote it to the file (null: removed there), without
   * writing it back: the next write includes it
   */
  adopt(key: string, value: string | null): void;
}

/**
 * The storage file of the desktop app (docs/en/architecture/HOST.md), kept in memory:
 * - reads are from memory (`initial` is the file's content when the page loaded);
 * - a change updates memory and schedules one write of the whole object through `write`
 *   (the `writeStorage` binding), on the next task, so the changes of one task are one write;
 * - writes run one at a time; changes made during a write are written after it, once;
 * - a failed write is reported to `onError`, and the next write (a change, or `flush`) writes
 *   everything again.
 */
export function createDesktopStorage(
  initial: HostStorageValues,
  write: (json: string) => Promise<WriteResult>,
  onError: (error: unknown) => void = error =>
    console.error('BinEye: the storage file could not be written', error)
): DesktopStorage {
  const values = new Map(Object.entries(initial));
  let dirty = false;
  // A write is queued on `chain` and hasn't started yet: it will write the latest values
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const writeValues = async () => {
    queued = false;
    if (!dirty) return;
    dirty = false;

    try {
      const result = await write(JSON.stringify(Object.fromEntries(values)));
      if (!result.success) {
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

  const changed = () => {
    dirty = true;
    timer ??= setTimeout(() => void flush(), 0);
  };

  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      if (values.get(key) === value) return;
      values.set(key, value);
      changed();
    },
    removeItem: key => {
      if (values.delete(key)) changed();
    },
    keys: () => [...values.keys()],
    flush,
    adopt: (key, value) => {
      if (value === null) values.delete(key);
      else values.set(key, value);
    },
  };
}
