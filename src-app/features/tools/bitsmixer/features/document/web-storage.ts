/**
 * The web's storage for documents (bitsmixer-sources.md 5.4, 6; DOCUMENT.md "Saving on the web"):
 * - the working copies in the origin's private file system, `bitsmixer/docs/<slot>.bitsmixer.
 *   bineye`, one slot per (document id, file) ("slots" below), written by the
 *   engine worker through a sync access handle;
 * - the file handles (Chromium) in IndexedDB: the document's own file per slot (`<slot>\n$doc`),
 *   and each linked file keyed by (document id, source id). Never in the document's file.
 */
import {
  bindingOffer,
  bindDestination,
  folderKey,
  copyDestinations,
  isPinsKey,
  pinsOf,
  pruneDestinations,
  setPins,
  unbindDestination,
  type PinsPlace,
  type SaveBindings,
} from '@shared/tools/bitsmixer/links/save-bindings';

/** The per-device map's values on the web: a destination's file handle, or a sheet's pins */
type WebBindings = SaveBindings<FileSystemFileHandle | FileSystemDirectoryHandle | string>;

const DB = 'bineye-bitsmixer';
const STORE = 'handles';
export const DOC_HANDLE = '$doc';

async function docsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const bm = await root.getDirectoryHandle('bitsmixer', { create: true });
  return bm.getDirectoryHandle('docs', { create: true });
}

/** A slot's working copy's name (a slot: below) */
export function workName(slot: string): string {
  return `${slot}.bitsmixer.bineye`;
}

/** A slot's working copy's handle; null when there's none and `create` is false */
export async function workHandle(
  slot: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  const dir = await docsDir();
  try {
    return await dir.getFileHandle(workName(slot), { create });
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}

/** A scratch file beside the working copies (a compaction on the way to the user's file) */
export async function scratchHandle(name: string): Promise<FileSystemFileHandle> {
  return (await docsDir()).getFileHandle(name, { create: true });
}

/** Removes a scratch file; whether it's gone (false: still locked, the next start's sweep has it) */
export async function removeEntry(name: string): Promise<boolean> {
  try {
    await (await docsDir()).removeEntry(name);
    return true;
  } catch (error) {
    // Gone already counts as removed; still locked by a worker that's closing doesn't
    return (error as Error).name === 'NotFoundError';
  }
}

/**
 * The files a large Input node's edits were written to (`edit-<doc>-<source>-<n>.bin`),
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

/** How old an export's scratch file is before a start removes it */
export const EXPORT_SCRATCH_AGE_MS = 10 * 60_000;

/**
 * The export scratch files among `names` old enough to remove (`chains-export-<ms>-<n>…`, by the
 * time in the name): another tab's export may still be reading a newer one, its save dialog open.
 * A name without a time isn't one of these, and stays
 */
export function oldExports(names: readonly string[], now: number): string[] {
  return names.filter(name => {
    const made = /^chains-export-(\d+)-/.exec(name);
    return !!made && now - Number(made[1]) > EXPORT_SCRATCH_AGE_MS;
  });
}

/**
 * The scratch files chain exports were written to, removed at a start once they're old: an export
 * removes its own a minute after the user's file is written, and one left by a page closed
 * meanwhile goes here
 */
export async function sweepExports(now = Date.now()): Promise<number> {
  const dir = (await docsDir()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const names: string[] = [];
  for await (const name of dir.keys()) names.push(name);
  const old = oldExports(names, now);
  for (const name of old) await removeEntry(name);
  return old.length;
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

// ---- Firefox: the copies of linked files --------------------------------------------------------

/**
 * A copy of a file picked for a link (`picked-<key>-<n>`): one for each pick, as the engine may
 * still read the one before. The key's lock says that its page is there; no other reads it
 */
const PICKED_LOCK_PREFIX = 'bm-picked-';
let pickedKey: Promise<string> | null = null;
let pickedMade = 0;

export async function pickedHandle(): Promise<FileSystemFileHandle> {
  pickedKey ??= heldKey(PICKED_LOCK_PREFIX);
  const key = await pickedKey;
  return scratchHandle(`picked-${key}-${++pickedMade}`);
}

/** The copies whose page is gone, removed: a link there is picked again after a reload */
export async function sweepPicked(): Promise<void> {
  const dir = (await docsDir()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const names: string[] = [];
  for await (const name of dir.keys()) if (name.startsWith('picked-')) names.push(name);
  if (!names.length) return;
  const held = await heldKeys(PICKED_LOCK_PREFIX);
  for (const name of names) if (!held.has(name.split('-')[1])) await removeEntry(name);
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

/** A new key, with a lock named after it that is held until the page goes */
async function heldKey(prefix: string): Promise<string> {
  const key = newKey();
  await new Promise<void>((resolve, reject) => {
    navigator.locks
      .request(`${prefix}${key}`, () => {
        resolve();
        return new Promise<never>(() => undefined);
      })
      .catch(reject);
  });
  return key;
}

/** The keys whose pages are here */
async function heldKeys(prefix: string): Promise<Set<string>> {
  const { held = [], pending = [] } = await navigator.locks.query();
  const names = [...held, ...pending].map(({ name = '' }) => name);
  return new Set(names.filter(n => n.startsWith(prefix)).map(n => n.slice(prefix.length)));
}

/** This editor's folder (made, and its lock taken, at the first call) */
export async function editorDir(): Promise<FileSystemDirectoryHandle> {
  editorKey ??= await heldKey(LOCK_PREFIX);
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

/** Removes a file of this editor's folder; whether it's gone (a held one goes with the folder) */
export async function removeEditorEntry(name: string): Promise<boolean> {
  try {
    await (await editorDir()).removeEntry(name);
    return true;
  } catch (error) {
    return (error as Error).name === 'NotFoundError';
  }
}

/** The folders of editors that are gone (no page holds their lock), removed; their names */
export async function sweepEditors(): Promise<string[]> {
  const held = await heldKeys(LOCK_PREFIX);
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

const destinationsKey = (doc: string) => `save-destinations\n${doc}`;

async function readDestinations(doc: string): Promise<WebBindings> {
  return (
    (await tx(
      'readonly',
      s => s.get(destinationsKey(doc)) as IDBRequest<WebBindings | undefined>
    )) ?? new Map()
  );
}

/** A destination's handle: a pins entry's value is never one */
function handleOf(
  value: FileSystemFileHandle | FileSystemDirectoryHandle | string | null | undefined
): FileSystemFileHandle | null {
  return value && typeof value !== 'string' && value.kind === 'file' ? value : null;
}

function directoryOf(
  value: FileSystemFileHandle | FileSystemDirectoryHandle | string | null | undefined
): FileSystemDirectoryHandle | null {
  return value && typeof value !== 'string' && value.kind === 'directory' ? value : null;
}

/** Reads, edits and commits together, so another tab's change between them isn't lost */
async function change<T>(
  k: string,
  edit: (kept: T | undefined, store: IDBObjectStore) => T | undefined
): Promise<void> {
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = d.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      const get = store.get(k);
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error ?? new Error('The file choice could not be stored.'));
      get.onsuccess = () => {
        try {
          const next = edit(get.result as T | undefined, store);
          if (next === undefined) store.delete(k);
          else store.put(next, k);
        } catch (e) {
          reject(e instanceof Error ? e : new Error('The file choice could not be stored.'));
          t.abort();
        }
      };
    });
  } finally {
    d.close();
  }
}

function changeDestinations(doc: string, edit: (map: WebBindings) => void): Promise<void> {
  return change<WebBindings>(destinationsKey(doc), kept => {
    const map = kept ?? (new Map() as WebBindings);
    edit(map);
    return map.size ? map : undefined;
  });
}

/** The picked document's identity survives a Save As and a later Open of the original file. */
export async function saveDestinationOwner(
  doc: string,
  slot: string,
  handle: FileSystemFileHandle | null
): Promise<string> {
  if (!handle) return `${doc} slot-${slot}`;
  const find = async () => {
    const k = `save-owners\n${doc}`;
    const entries =
      (await tx(
        'readonly',
        s => s.get(k) as IDBRequest<[string, FileSystemFileHandle][] | undefined>
      )) ?? [];
    for (const [owner, file] of entries) {
      if (await file.isSameEntry(handle).catch(() => false)) return owner;
    }
    const owner = `${doc} file-${crypto.randomUUID()}`;
    await tx('readwrite', s => s.put([...entries, [owner, handle]], k));
    return owner;
  };
  return navigator.locks ? navigator.locks.request(`bineye-save-owner-${doc}`, find) : find();
}

export async function webSaveDestination(doc: string, owner: string, node: string) {
  const map = await readDestinations(doc);
  const file = handleOf(map.get(owner)?.get(node));
  return { file, offer: file ? null : handleOf(bindingOffer(map, owner, node)) };
}

/** Only this picker result enters the map. The binding is independent of permission to write. */
export async function chooseWebSaveDestination(
  doc: string,
  owner: string,
  node: string,
  suggestedName: string
) {
  // A sheet's pins share the map: never a node's destination
  if (isPinsKey(node)) return;
  let handle: FileSystemFileHandle;
  try {
    handle = await window.showSaveFilePicker({ suggestedName });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  }
  await keepWebSaveDestination(doc, owner, node, handle);
}

export function keepWebSaveDestination(
  doc: string,
  owner: string,
  node: string,
  handle: FileSystemFileHandle
) {
  return changeDestinations(doc, map => bindDestination(map, owner, node, handle));
}

export function adoptWebSaveDestination(doc: string, owner: string, node: string) {
  return changeDestinations(doc, map => {
    if (map.get(owner)?.has(node)) return;
    const offered = handleOf(bindingOffer(map, owner, node));
    if (offered) bindDestination(map, owner, node, offered);
  });
}

export function forgetWebSaveDestination(doc: string, owner: string, node: string) {
  return changeDestinations(doc, map => {
    if (!isPinsKey(node)) unbindDestination(map, owner, node);
  });
}

type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;

function directoryPicker(): DirectoryPicker | undefined {
  const host: Window & { showDirectoryPicker?: DirectoryPicker } = window;
  return host.showDirectoryPicker?.bind(host);
}

export function hasDirectoryPicker(): boolean {
  return !!directoryPicker();
}

export async function webSaveFolder(doc: string, owner: string, node: string) {
  const key = folderKey(node);
  const map = await readDestinations(doc);
  const folder = directoryOf(map.get(owner)?.get(key));
  return { folder, offer: folder ? null : directoryOf(bindingOffer(map, owner, key)) };
}

export async function chooseWebSaveFolder(doc: string, owner: string, node: string) {
  const pick = directoryPicker();
  if (!pick) return;
  let folder: FileSystemDirectoryHandle;
  try {
    folder = await pick({ mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  }
  await changeDestinations(doc, map => bindDestination(map, owner, folderKey(node), folder));
}

export function adoptWebSaveFolder(doc: string, owner: string, node: string) {
  const key = folderKey(node);
  return changeDestinations(doc, map => {
    if (map.get(owner)?.has(key)) return;
    const offered = directoryOf(bindingOffer(map, owner, key));
    if (offered) bindDestination(map, owner, key, offered);
  });
}

export function copyWebSaveDestinations(doc: string, from: string, to: string) {
  return changeDestinations(doc, map => copyDestinations(map, from, to));
}

export function pruneWebSaveDestinations(
  doc: string,
  owner: string,
  live: readonly string[],
  pins?: Readonly<Record<string, readonly string[]>>
) {
  return changeDestinations(doc, map => pruneDestinations(map, owner, live, pins));
}

/** A sheet's sidebar pins kept for an owner (the same map as the destinations), by place */
export async function webPins(
  doc: string,
  owner: string,
  sheet: string,
  place: PinsPlace = 'panel'
): Promise<string[]> {
  return pinsOf(await readDestinations(doc), owner, sheet, place);
}

export function setWebPins(
  doc: string,
  owner: string,
  sheet: string,
  pins: readonly string[],
  place: PinsPlace = 'panel'
) {
  return changeDestinations(doc, map => setPins(map, owner, sheet, pins, place));
}

export async function hasWebSaveDestinations(doc: string): Promise<boolean> {
  return (await readDestinations(doc)).size > 0;
}

/**
 * The handles this page has used, by key. Chromium ends the page's access to a file once its last
 * handle in memory is collected, and the one read from IndexedDB later then asks for it again
 */
const held = new Map<string, FileSystemFileHandle>();

/** A handle kept for (document, source); null when there's none, or IndexedDB can't hold it */
export async function getHandle(
  docId: string,
  sourceId: string
): Promise<FileSystemFileHandle | null> {
  try {
    const k = key(docId, sourceId);
    const h = (await tx('readonly', s => s.get(k) as IDBRequest<unknown>)) as
      | FileSystemFileHandle
      | undefined;
    if (h) held.set(k, h);
    return h ?? null;
  } catch {
    return null;
  }
}

export async function putHandle(
  docId: string,
  sourceId: string,
  h: FileSystemFileHandle
): Promise<boolean> {
  held.set(key(docId, sourceId), h);
  try {
    await tx('readwrite', s => s.put(h, key(docId, sourceId)));
    return true;
  } catch {
    // Safari can't store a handle (DataCloneError): it has none to keep anyway
    return false;
  }
}

export async function deleteHandle(docId: string, sourceId: string): Promise<void> {
  held.delete(key(docId, sourceId));
  try {
    await tx('readwrite', s => s.delete(key(docId, sourceId)));
  } catch {
    // nothing kept
  }
}

// ---- a link's files ------------------------------------------------------------------------------
//
// A browser gives no path, so a link's reference can't say which file it means: the handle kept for
// its source does. An undo, a redo or changes that are discarded bring back a reference, and not the
// handle, so each file a source had keeps its own, found by what the reference says of the file.

/** What a link's reference, or an origin, says of its file */
export interface FileFacts {
  name: string;
  fingerprint: { size: number | null; quick?: string | null };
}

/** The files a source had, the newest first; their number is bounded */
type LinkFiles = { file: string; handle: FileSystemFileHandle }[];
const LINK_FILES_MAX = 50;

const linkFilesKey = (docId: string, sourceId: string) => `${key(docId, sourceId)}\n$files`;
const fileKey = ({ name, fingerprint: { size, quick } }: FileFacts) =>
  JSON.stringify([name, size, quick ?? null]);

/** What this page read or kept, which also stands in for what could not be stored */
const heldFiles = new Map<string, LinkFiles>();

/** What a page's end does with the handles it holds, for tests */
export function dropHeldHandles(): void {
  held.clear();
  heldFiles.clear();
}

/**
 * The handle of the file a reference means. Not `known`: the reference is new here, as in a copy of
 * the document from another place, and the handle is the last one the source had, whose file may be
 * the reference's: its contents tell
 */
export async function getLinkHandle(
  docId: string,
  sourceId: string,
  facts: FileFacts
): Promise<{ handle: FileSystemFileHandle; known: boolean } | null> {
  const k = linkFilesKey(docId, sourceId);
  const file = fileKey(facts);
  const used = heldFiles.get(k)?.find(one => one.file === file);
  if (used) return { handle: used.handle, known: true };
  const newest = await getHandle(docId, sourceId);
  if (!newest) return null;
  const files = await tx('readonly', s => s.get(k) as IDBRequest<LinkFiles | undefined>).catch(
    () => []
  );
  // Kept before a source had several: the one file it had
  if (!files) await putLinkHandle(docId, sourceId, facts, newest);
  else heldFiles.set(k, files);
  const known = files ? files.find(one => one.file === file)?.handle : newest;
  return { handle: known ?? newest, known: !!known };
}

/** Keeps the handle of the file a source has now, beside those of the files it had */
export async function putLinkHandle(
  docId: string,
  sourceId: string,
  facts: FileFacts,
  handle: FileSystemFileHandle
): Promise<void> {
  const k = linkFilesKey(docId, sourceId);
  const one = { file: fileKey(facts), handle };
  const withIt = (kept: LinkFiles = []) =>
    [one, ...kept.filter(({ file }) => file !== one.file)].slice(0, LINK_FILES_MAX);
  heldFiles.set(k, withIt(heldFiles.get(k)));
  await change<LinkFiles>(k, (kept, store) => {
    store.put(handle, key(docId, sourceId));
    return withIt(kept);
  }).catch(() => undefined); // Safari can't store a handle: it has none to keep anyway
}

// ---- slots: a working copy per (document id, file) ------------------------------------------------
//
// Every byte copy of a file has the same document id. A slot is one file's: its working copy
// (`<slot>.bitsmixer.bineye`), its file's handle (`<slot>\n$doc`), whether its working copy has
// changes the file doesn't (`<slot>\n$dirty`), and what the file was when it was last read or written
// (`<slot>\n$mark`, file-mark.ts). A document's first slot is its id; another file of
// the same id gets `<doc id>-<n>`. A browser gives no path, but it tells whether two handles are one
// file (`isSameEntry`): an Open with a handle takes the slot whose handle is the same file, else a
// free one. A file without a handle (a drop, Firefox's input) is never matched: it gets a free slot.
// The id's own slot from before (an old working copy, and the handle kept under the id) is simply
// the first slot: nothing moves. A slot goes only when its file is opened again over it
// (`forgetSlot`).

const DIRTY = '$dirty';
const MARK = '$mark';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whether a name is one of the document's slots: the id, or the id and `-<n>` */
function slotRe(docId: string): RegExp {
  return new RegExp(`^${escapeRe(docId)}(?:-(\\d+))?$`);
}

export interface Slot {
  slot: string;
  /** Its file's handle, kept when it was opened or saved with one */
  handle: FileSystemFileHandle | null;
  /** Its working copy is there */
  work: boolean;
  /** Its working copy has changes its file doesn't; null when not known (a slot from before) */
  dirty: boolean | null;
}

async function allKeys(): Promise<IDBValidKey[]> {
  try {
    return await tx('readonly', s => s.getAllKeys());
  } catch {
    return [];
  }
}

/** The document's slots: those with a working copy or a kept handle */
export async function slotsOf(docId: string): Promise<Slot[]> {
  const re = slotRe(docId);
  const names = new Set<string>();
  const dir = (await docsDir()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const works = new Set<string>();
  for await (const name of dir.keys()) {
    if (!name.endsWith('.bitsmixer.bineye')) continue;
    const slot = name.slice(0, -'.bitsmixer.bineye'.length);
    if (re.test(slot)) {
      works.add(slot);
      names.add(slot);
    }
  }
  for (const k of await allKeys()) {
    if (typeof k !== 'string') continue;
    const [slot, what] = k.split('\n');
    if (what === DOC_HANDLE && re.test(slot)) names.add(slot);
  }
  const out: Slot[] = [];
  for (const slot of names) {
    const dirty = await tx(
      'readonly',
      s => s.get(`${slot}\n${DIRTY}`) as IDBRequest<unknown>
    ).catch(() => undefined);
    out.push({
      slot,
      handle: await getHandle(slot, DOC_HANDLE),
      work: works.has(slot),
      dirty: typeof dirty === 'boolean' ? dirty : null,
    });
  }
  const n = (s: string) => Number(re.exec(s)?.[1] ?? 0);
  return out.sort((a, b) => n(a.slot) - n(b.slot));
}

/** A slot's working copy is kept with or without changes its file doesn't have */
export async function setSlotDirty(slot: string, dirty: boolean): Promise<void> {
  try {
    await tx('readwrite', s => s.put(dirty, `${slot}\n${DIRTY}`));
  } catch {
    // not kept: the slot reads as not known, which keeps its working copy
  }
}

/** What the slot's file was for its working copy; null when that isn't known */
export async function slotMark(slot: string): Promise<string | null> {
  const mark = await tx('readonly', s => s.get(`${slot}\n${MARK}`) as IDBRequest<unknown>).catch(
    () => null
  );
  return typeof mark === 'string' ? mark : null;
}

export async function setSlotMark(slot: string, mark: string | null): Promise<void> {
  // Not kept, the next start asks about no change
  await change<string>(`${slot}\n${MARK}`, () => mark ?? undefined).catch(() => undefined);
}

/** The slot goes: its working copy, and its file's handle, so that the file never leads to it */
export async function forgetSlot(slot: string): Promise<void> {
  await deleteHandle(slot, DOC_HANDLE);
  await setSlotMark(slot, null);
  // One that is still held can't go, and stays marked as without changes
  if (!(await removeEntry(workName(slot)))) return setSlotDirty(slot, false);
  await tx('readwrite', s => s.delete(`${slot}\n${DIRTY}`)).catch(() => undefined);
}

/**
 * A file that a Save As has replaced from `slot` leads to no other slot of the document any more,
 * nor to the unsaved changes kept there. A slot that another tab has open stays that tab's
 */
export async function forgetReplaced(
  docId: string,
  slot: string,
  handle: FileSystemFileHandle
): Promise<void> {
  for (const other of await slotsOf(docId)) {
    if (other.slot === slot || !(await isSameFile(other.handle, handle))) continue;
    if (await removeEntry(workName(other.slot))) await forgetSlot(other.slot);
  }
}

/** Whether two handles are one file; without one, or when the browser can't tell, they aren't */
export async function isSameFile(
  a: FileSystemFileHandle | null,
  b: FileSystemFileHandle | null
): Promise<boolean> {
  return !!a && !!b && (await a.isSameEntry(b).catch(() => false));
}

/** Changes kept in a slot's working copy: true, or not known (a slot from before) */
export function keepsChanges(s: Slot): boolean {
  return s.work && s.dirty !== false;
}

/**
 * The slot a file opened with `handle` belongs to: the one whose kept handle is the same file (one
 * with changes first), else a free one (no working copy, no handle). A file with no handle always
 * gets a free one, and none gets `leaving`, the open document's own. `others`: another slot of the
 * document keeps changes (not the open one's, when those are `discarded`)
 */
export async function slotFor(
  docId: string,
  handle: FileSystemFileHandle | null,
  { leaving = null, discarded = false }: { leaving?: string | null; discarded?: boolean } = {}
): Promise<{ slot: Slot; matched: boolean; others: boolean }> {
  const slots = await slotsOf(docId);
  let match: Slot | null = null;
  if (handle) {
    for (const s of slots) {
      if (s.slot === leaving) continue;
      if (
        (await isSameFile(s.handle, handle)) &&
        (!match || (keepsChanges(s) && !keepsChanges(match)))
      )
        match = s;
    }
  }
  let slot = match;
  if (!slot) {
    const taken = new Set(slots.map(s => s.slot));
    let name = docId;
    for (let n = 1; taken.has(name); n++) name = `${docId}-${n}`;
    slot = { slot: name, handle: null, work: false, dirty: null };
  }
  const chosen = slot.slot;
  return {
    slot,
    matched: match !== null,
    others: slots.some(
      s => s.slot !== chosen && !(discarded && s.slot === leaving) && keepsChanges(s)
    ),
  };
}

/** The File System Access API's pickers are here (Chromium) */
export function hasFilePickers(): boolean {
  return (
    typeof window !== 'undefined' &&
    'showOpenFilePicker' in window &&
    'showSaveFilePicker' in window
  );
}
