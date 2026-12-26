/**
 * What the web keeps documents in and reads them with, in memory, for tests: the origin's private
 * file system (a file opened for writing is locked, as the engine worker's sync access handle locks
 * it, until it's closed), IndexedDB's one store, and the engine's client (container-test-utils.ts).
 * A "tab" is a `Documents` of its own; closing the tab drops its locks.
 *
 * `jest.mock('@/bitsmixer/engine/runtime', …)` gives the page `runtime` from here.
 */
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { calls, documentsOver, failing, mayFail } from './container-test-utils';

export {
  calls,
  compaction,
  containerOf,
  contentWith,
  hexOfText,
  mayFail,
} from './container-test-utils';

// ---- the origin's private file system ----------------------------------------------------------

export class FileEntry {
  readonly kind = 'file';
  content = '';
  size?: number;
  /** The tab whose engine has it open for writing */
  lockedBy: number | null = null;
  constructor(readonly name: string) {}
  isSameEntry(other: unknown): Promise<boolean> {
    return Promise.resolve(other === this);
  }
  getFile(): Promise<File> {
    const file = new File([this.content], this.name);
    if (this.size !== undefined) Object.defineProperty(file, 'size', { value: this.size });
    return Promise.resolve(file);
  }
}

const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });

export class DirEntry {
  readonly kind = 'directory';
  readonly entries = new Map<string, FileEntry | DirEntry>();
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirEntry> {
    let d = this.entries.get(name);
    if (!d && o?.create) this.entries.set(name, (d = new DirEntry()));
    return d instanceof DirEntry ? Promise.resolve(d) : Promise.reject(notFound());
  }
  async getFileHandle(name: string, o?: { create?: boolean }): Promise<FileEntry> {
    mayFail();
    let f = this.entries.get(name);
    if (!f && o?.create) this.entries.set(name, (f = new FileEntry(name)));
    if (!(f instanceof FileEntry)) throw notFound();
    return Promise.resolve(f);
  }
  async removeEntry(name: string): Promise<void> {
    mayFail();
    const f = this.entries.get(name);
    if (f instanceof FileEntry && f.lockedBy !== null)
      return Promise.reject(new Error('NoModificationAllowedError'));
    this.entries.delete(name);
    return Promise.resolve();
  }
  async *keys(): AsyncIterable<string> {
    for (const k of [...this.entries.keys()]) yield await Promise.resolve(k);
  }
}

let root = new DirEntry();
Object.defineProperty(navigator, 'storage', {
  configurable: true,
  value: { getDirectory: () => Promise.resolve(root) },
});

/** The folder of the working copies */
export async function docsDir(): Promise<DirEntry> {
  return (await root.getDirectoryHandle('bitsmixer', { create: true })).getDirectoryHandle('docs', {
    create: true,
  });
}

// ---- IndexedDB: one store, values kept as they are (handles included) ---------------------------

export const idb = new Map<IDBValidKey, unknown>();
function request<T>(fn: () => T): IDBRequest<T> {
  const r = {} as { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void };
  queueMicrotask(() => {
    try {
      mayFail();
      r.result = fn();
      r.onsuccess?.();
    } catch (e) {
      r.error = e;
      r.onerror?.();
    }
  });
  return r as unknown as IDBRequest<T>;
}
const store = {
  get: (k: IDBValidKey) => idb.get(k),
  put: (v: unknown, k: IDBValidKey) => void idb.set(k, v),
  delete: (k: IDBValidKey) => void idb.delete(k),
  getAllKeys: () => [...idb.keys()],
};
const db = {
  transaction: () => {
    let active = 0;
    let failed = false;
    // A request that fails ends the transaction, with nothing of it kept
    const before = new Map(idb);
    const transaction = {
      error: null as unknown,
      oncomplete: (): void => undefined,
      onabort: (): void => undefined,
      abort(): void {
        if (failed) return;
        failed = true;
        idb.clear();
        for (const [k, v] of before) idb.set(k, v);
        transaction.onabort();
      },
      objectStore: () =>
        Object.fromEntries(
          Object.entries(store).map(([name, op]) => [
            name,
            (...args: unknown[]) => {
              active++;
              const r = request(() => {
                try {
                  return (op as (...args: unknown[]) => unknown)(...args);
                } finally {
                  queueMicrotask(() => {
                    if (--active === 0 && !failed) transaction.oncomplete();
                  });
                }
              });
              r.onerror = () => {
                transaction.error = r.error;
                transaction.abort();
              };
              return r;
            },
          ])
        ),
    };
    return transaction;
  },
  close: () => undefined,
};
(globalThis as unknown as { indexedDB: unknown }).indexedDB = {
  open: () => request(() => db),
};

// ---- the engine's client --------------------------------------------------------------------------

/** The tab whose calls these are */
export const page = { tab: 1 };
/** What a `File` of a user's file holds; throws once the file on disk isn't that one any more */
const picked = new WeakMap<File, () => string>();
const files = new Map<string, { entry?: FileEntry; pick?: () => string }>();
/** The files that a container closed under the sheet still holds */
const held = new Set<string>();
let nextFile = 1;

/** A `File` that holds `content`, a document's or a linked file's */
export function fileOf(name: string, content: string | (() => string), lastModified = 0): File {
  const read = typeof content === 'string' ? () => content : content;
  const file = new File([read()], name, { lastModified });
  picked.set(file, read);
  return file;
}

const LOCK_TEXT =
  "NoModificationAllowedError: Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";
/** What the sheet shown reads of a container keeps its file open, unless the engine lets go of it */
const readBySheet = (doc: string) =>
  Object.values(useSourceStore.getState().sources).some(
    ({ value }) => value && 'entry' in value && value.entry.doc === doc
  );
function contentOf(file: string): string {
  const f = files.get(file);
  if (!f) throw new Error(`no file ${file}`);
  return f.pick?.() ?? f.entry?.content ?? '';
}
const documents = documentsOver({
  read: contentOf,
  write(file, content) {
    const entry = files.get(file)?.entry;
    if (entry) entry.content = content;
  },
});
const { containers } = documents;
export const { readValue } = documents;

export const client = {
  openFile: (x: File | FileEntry, o?: { writable?: boolean }) => {
    const id = `f${nextFile++}`;
    if (x instanceof File) {
      const pick = picked.get(x) ?? (() => '');
      files.set(id, { pick });
      return Promise.resolve({ file: id, size: pick().length || 1 });
    }
    if (o?.writable) {
      if (x.lockedBy !== null) return Promise.reject(new Error(LOCK_TEXT));
      x.lockedBy = page.tab;
    }
    files.set(id, { entry: x });
    return Promise.resolve({ file: id, size: 1 });
  },
  closeFile: (id: string) => {
    const f = files.get(id);
    if (f?.entry && !held.has(id)) f.entry.lockedBy = null;
    files.delete(id);
    return Promise.resolve();
  },
  fileQuick: (id: string) => {
    const text = contentOf(id);
    return Promise.resolve({ size: text.length, quick: `quick:${text}` });
  },
  fileStamp: (id: string) => Promise.resolve(id),
  ...documents.client,
  docOpen: async (doc: string, file: string) => ({
    ...(await documents.client.docOpen(doc, file)),
    fileSize: files.get(file)?.entry?.size ?? 1,
  }),
  docClose: (doc: string, letGo = false) => {
    if (!letGo && readBySheet(doc)) held.add(containers.get(doc) ?? '');
    containers.delete(doc);
    return Promise.resolve();
  },
};

const engine = failing(client);
export const runtime = { ensureClient: () => Promise.resolve(engine) };

/** A tab is closed: its engine (and every lock it held) goes */
export function closeTab(n: number): void {
  for (const f of files.values()) if (f.entry?.lockedBy === n) f.entry.lockedBy = null;
}

/** Another computer: nothing is kept and nothing is open */
export function resetWebHost(): void {
  root = new DirEntry();
  idb.clear();
  files.clear();
  containers.clear();
  held.clear();
  Object.assign(calls, { made: 0, at: 0 });
}
