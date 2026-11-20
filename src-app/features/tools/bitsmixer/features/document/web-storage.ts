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

/**
 * The files a large Input node's edits were written to (`edit-<doc>-<source>-<n>.bin`, task 114),
 * removed: at a start, before the engine opens any of them. One still open in another tab's
 * engine is locked, and stays
 */
export async function sweepEdits(): Promise<number> {
  const dir = (await docsDir()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const names: string[] = [];
  for await (const name of dir.keys()) if (/^edit-.*\.bin$/.test(name)) names.push(name);
  for (const name of names) await removeEntry(name);
  return names.length;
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

// ---- VS Code: each editor's folder (VSCODE.md, "OPFS") -----------------------------------------

/**
 * In VS Code every BitsMixer editor shares one origin, so each has a folder of its own,
 * `bitsmixer/vscode/<key>/`: the copy of its document's file, the working copy, the copies of its
 * links, its saves on their way out. A lock named after the folder is held for the page's life;
 * the browser drops it when the page goes, closed or crashed. A folder nobody holds is a
 * leftover: `sweepEditors` removes it, at each editor's start and when another editor closes.
 */
const EDITORS = 'vscode';
const LOCK_PREFIX = 'bm-vscode-';
let editorKey: string | null = null;

function newKey(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

async function editorsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const bm = await root.getDirectoryHandle('bitsmixer', { create: true });
  return bm.getDirectoryHandle(EDITORS, { create: true });
}

/** This editor's folder (made, and its lock taken, at the first call) */
export async function editorDir(): Promise<FileSystemDirectoryHandle> {
  if (!editorKey) {
    const key = newKey();
    await new Promise<void>((resolve, reject) => {
      navigator.locks
        .request(`${LOCK_PREFIX}${key}`, () => {
          resolve();
          return new Promise<never>(() => undefined); // held until the page goes
        })
        .catch(reject);
    });
    editorKey = key;
  }
  return (await editorsDir()).getDirectoryHandle(editorKey, { create: true });
}

/** A file in this editor's folder; null when there's none and `create` is false */
export async function editorHandle(
  name: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  try {
    return await (await editorDir()).getFileHandle(name, { create });
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}

export async function removeEditorEntry(name: string): Promise<void> {
  try {
    await (await editorDir()).removeEntry(name);
  } catch {
    // gone already, or still held by the worker: the folder goes with the editor
  }
}

/** The folders of editors that are gone (no page holds their lock), removed; their names */
export async function sweepEditors(): Promise<string[]> {
  const held = new Set<string>();
  const q = await navigator.locks.query();
  for (const l of [...(q.held ?? []), ...(q.pending ?? [])]) {
    if (l.name?.startsWith(LOCK_PREFIX)) held.add(l.name.slice(LOCK_PREFIX.length));
  }
  const dir = (await editorsDir()) as FileSystemDirectoryHandle & {
    keys(): AsyncIterable<string>;
  };
  const gone: string[] = [];
  for await (const name of dir.keys()) {
    if (name === editorKey || held.has(name)) continue;
    try {
      await dir.removeEntry(name, { recursive: true });
      gone.push(name);
    } catch {
      // a worker of a page that's closing still holds a file: the next sweep has it
    }
  }
  return gone;
}

/** What the origin's private file system holds now, in bytes, by top folder (the task's checks) */
export async function opfsUsage(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const walk = async (d: FileSystemDirectoryHandle, top: string): Promise<void> => {
    for await (const [name, h] of (
      d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }
    ).entries()) {
      if (h.kind === 'file') {
        try {
          out[top] = (out[top] ?? 0) + (await (h as FileSystemFileHandle).getFile()).size;
        } catch {
          out[top] = out[top] ?? 0;
        }
      } else await walk(h as FileSystemDirectoryHandle, top || name);
    }
  };
  await walk(await navigator.storage.getDirectory(), '');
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
