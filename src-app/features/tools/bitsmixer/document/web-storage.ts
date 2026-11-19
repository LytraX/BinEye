/**
 * The web's storage for documents (bitsmixer-sources.md 5.4, 6; DOCUMENT.md "Saving on the web"):
 * - the working copies in the origin's private file system, `bitsmixer/docs/<doc id>.bitsmixer.
 *   bineye`, written by the engine worker through a sync access handle;
 * - the file handles (Chromium) in IndexedDB, keyed by (document id, source id): the document's own
 *   file under the id `$doc`, and each linked file. Never in the document's file.
 */
const DB = 'bineye-bitsmixer';
const STORE = 'handles';
export const DOC_HANDLE = '$doc';

async function docsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const bm = await root.getDirectoryHandle('bitsmixer', { create: true });
  return bm.getDirectoryHandle('docs', { create: true });
}

export function workName(docId: string): string {
  return `${docId}.bitsmixer.bineye`;
}

/** A working copy's handle; null when there's none and `create` is false */
export async function workHandle(
  docId: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  const dir = await docsDir();
  try {
    return await dir.getFileHandle(workName(docId), { create });
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}

/** A scratch file beside the working copies (a compaction on the way to the user's file) */
export async function scratchHandle(name: string): Promise<FileSystemFileHandle> {
  return (await docsDir()).getFileHandle(name, { create: true });
}

export async function removeEntry(name: string): Promise<void> {
  try {
    await (await docsDir()).removeEntry(name);
  } catch {
    // Gone already, or still locked by a worker that's closing: the next start's sweep has it
  }
}

/** The working copies here: document ids */
export async function listWork(): Promise<string[]> {
  const dir = (await docsDir()) as FileSystemDirectoryHandle & {
    keys(): AsyncIterable<string>;
  };
  const out: string[] = [];
  for await (const name of dir.keys()) {
    if (name.endsWith('.bitsmixer.bineye') && !name.includes('.save.'))
      out.push(name.slice(0, -'.bitsmixer.bineye'.length));
  }
  return out;
}

// ---- IndexedDB: the handles ------------------------------------------------------------------

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB'));
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
    });
  } finally {
    d.close();
  }
}

const key = (docId: string, sourceId: string) => `${docId}\n${sourceId}`;

/** A handle kept for (document, source); null when there's none, or IndexedDB can't hold it */
export async function getHandle(
  docId: string,
  sourceId: string
): Promise<FileSystemFileHandle | null> {
  try {
    const h = await tx('readonly', s => s.get(key(docId, sourceId)) as IDBRequest<unknown>);
    return (h as FileSystemFileHandle | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function putHandle(
  docId: string,
  sourceId: string,
  h: FileSystemFileHandle
): Promise<boolean> {
  try {
    await tx('readwrite', s => s.put(h, key(docId, sourceId)));
    return true;
  } catch {
    // Safari can't store a handle (DataCloneError): it has none to keep anyway
    return false;
  }
}

export async function deleteHandle(docId: string, sourceId: string): Promise<void> {
  try {
    await tx('readwrite', s => s.delete(key(docId, sourceId)));
  } catch {
    // nothing kept
  }
}

/** The File System Access API's pickers are here (Chromium) */
export function hasFilePickers(): boolean {
  return (
    typeof window !== 'undefined' &&
    'showOpenFilePicker' in window &&
    'showSaveFilePicker' in window
  );
}
