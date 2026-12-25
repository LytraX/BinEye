/**
 * The web's working copies by (document id, file) (web-storage.ts, "slots"). Every
 * byte copy of a file has the same id; the web's working copies were `<doc id>.bitsmixer.bineye`,
 * so with A's tab closed, an Open of its copy B wrote over A's unsaved changes.
 *
 * Played here, in memory: the origin's private file system (a file opened for writing is locked, as
 * the engine worker's sync access handle locks it, until it's closed), IndexedDB's handle store,
 * and the engine's client (a container reads and writes the manifest of its file). A "tab" is a
 * `Documents` of its own; its locks are its own, and closing the tab drops them. Picked files are
 * Files with handles whose `isSameEntry` is true only for the same file.
 */
import { i18n } from '@i18n';
import { createElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  isEmbedded,
  parseManifest,
  serializeManifest,
  type ManifestDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { hostStorage } from '@utils/store/host-storage';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import {
  adoptWebSaveDestination,
  chooseWebSaveDestination,
  forgetWebSaveDestination,
  saveDestinationOwner,
  copyWebSaveDestinations,
  pruneWebSaveDestinations,
  setWebPins,
  webPins,
  webSaveDestination,
} from './web-storage';
import { ReadableStream, TransformStream, WritableStream } from 'node:stream/web';

void i18n;

// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  linkedRuntime: jest.fn(),
  relink: jest.fn(),
  resolveAll: jest.fn(() => Promise.resolve()),
  setTrusted: jest.fn(),
}));
jest.mock('@features/examples', () => ({ readExampleDocument: jest.fn() }));
jest.mock('./vscode-host', () => ({
  VscodeHostError: class extends Error {},
  request: jest.fn(),
  onAsk: jest.fn(),
}));

/**
 * One call of what a document is opened and saved with, the engine's and the storage's, can fail:
 * the `at`th from `made` on
 */
const calls = { made: 0, at: 0 };
function mayFail(): void {
  if (++calls.made === calls.at) throw new Error('this one fails');
}

// ---- the origin's private file system ----------------------------------------------------------

class FileEntry {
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
class DirEntry {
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
async function docsDir(): Promise<DirEntry> {
  return (await root.getDirectoryHandle('bitsmixer', { create: true })).getDirectoryHandle('docs', {
    create: true,
  });
}

// ---- IndexedDB: one store, values kept as they are (handles included) ---------------------------

const idb = new Map<IDBValidKey, unknown>();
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
  get: (k: IDBValidKey) => request(() => idb.get(k)),
  put: (v: unknown, k: IDBValidKey) => request(() => void idb.set(k, v)),
  delete: (k: IDBValidKey) => request(() => void idb.delete(k)),
  getAllKeys: () => request(() => [...idb.keys()]),
};
const db = {
  transaction: () => {
    let active = 0;
    const transaction = {
      oncomplete: (): void => undefined,
      objectStore: () =>
        Object.fromEntries(
          Object.entries(store).map(([name, op]) => [
            name,
            (...args: unknown[]) => {
              active++;
              const r = (op as (...args: unknown[]) => IDBRequest)(...args);
              queueMicrotask(() => {
                if (--active === 0) transaction.oncomplete();
              });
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

it('stores genuine picker handles by entry, offers copies and prunes the saved owner', async () => {
  const doc = 'doc-handle-bindings';
  const first = new FileEntry('a.bineye') as unknown as FileSystemFileHandle;
  const copied = new FileEntry('b.bineye') as unknown as FileSystemFileHandle;
  const saveAs = new FileEntry('c.bineye') as unknown as FileSystemFileHandle;
  const target = new FileEntry('out.txt') as unknown as FileSystemFileHandle;
  const pick = jest
    .fn()
    .mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'))
    .mockResolvedValue(target);
  const originalPicker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
  Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: pick });
  try {
    const a = await saveDestinationOwner(doc, doc, first);
    const b = await saveDestinationOwner(doc, doc, copied);
    const c = await saveDestinationOwner(doc, doc, saveAs);
    expect(await saveDestinationOwner(doc, 'other-slot', first)).toBe(a);
    expect(new Set([a, b, c]).size).toBe(3);
    await chooseWebSaveDestination(doc, a, 'save', 'out.txt');
    expect(await webSaveDestination(doc, a, 'save')).toEqual({ file: null, offer: null });
    await chooseWebSaveDestination(doc, a, 'save', 'out.txt');
    expect(pick).toHaveBeenLastCalledWith({ suggestedName: 'out.txt' });
    expect(await webSaveDestination(doc, b, 'save')).toEqual({ file: null, offer: target });
    await copyWebSaveDestinations(doc, a, c);
    expect((await webSaveDestination(doc, c, 'save')).file).toBe(target);
    await adoptWebSaveDestination(doc, b, 'save');
    expect((await webSaveDestination(doc, b, 'save')).file).toBe(target);
    await forgetWebSaveDestination(doc, b, 'save');
    await pruneWebSaveDestinations(doc, c, []);
    expect((await webSaveDestination(doc, b, 'save')).file).toBeNull();
    expect((await webSaveDestination(doc, c, 'save')).file).toBeNull();
    expect((await webSaveDestination(doc, a, 'save')).file).toBe(target);
  } finally {
    if (originalPicker) Object.defineProperty(window, 'showSaveFilePicker', originalPicker);
    else Reflect.deleteProperty(window, 'showSaveFilePicker');
  }
});

it('keeps sidebar pins beside the handles, copied on Save As and pruned on open', async () => {
  const doc = 'doc-pins';
  const first = new FileEntry('pins-a.bineye') as unknown as FileSystemFileHandle;
  const saveAs = new FileEntry('pins-b.bineye') as unknown as FileSystemFileHandle;
  const target = new FileEntry('pins-out.txt') as unknown as FileSystemFileHandle;
  const originalPicker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
  Object.defineProperty(window, 'showSaveFilePicker', {
    configurable: true,
    value: jest.fn().mockResolvedValue(target),
  });
  try {
    const a = await saveDestinationOwner(doc, doc, first);
    const b = await saveDestinationOwner(doc, doc, saveAs);
    await chooseWebSaveDestination(doc, a, 'save', 'pins-out.txt');
    await setWebPins(doc, a, 's1', ['n1', 'n4']);
    await setWebPins(doc, a, 's2', ['n8']);
    expect(await webPins(doc, a, 's1')).toEqual(['n1', 'n4']);
    expect((await webSaveDestination(doc, a, 'save')).file).toBe(target);
    // The window's own, beside them
    expect(await webPins(doc, a, 's1', 'window')).toEqual([]);
    await setWebPins(doc, a, 's1', ['n2'], 'window');
    expect(await webPins(doc, a, 's1', 'window')).toEqual(['n2']);
    await setWebPins(doc, a, 's1', [], 'window');
    // A pins entry is never a node's file
    expect(await webSaveDestination(doc, b, 'pins:s1')).toEqual({ file: null, offer: null });
    await copyWebSaveDestinations(doc, a, b);
    expect(await webPins(doc, b, 's2')).toEqual(['n8']);
    await pruneWebSaveDestinations(doc, b, ['save'], { s1: ['n4'] });
    expect(await webPins(doc, b, 's1')).toEqual(['n4']);
    // An open names every form a monitor's pin can have: a Report's mode, and the lock of any kind
    const monitor = (id: string, monitorType: string) => ({ id, type: 'monitor', monitorType });
    const nodes = [monitor('n1', 'report'), monitor('n4', 'hex'), monitor('n9', 'save')];
    const manifest = { sheets: [{ id: 's1', nodes }] } as unknown as ManifestDoc;
    const pins = ['n4', 'n1..preview..lock'];
    await setWebPins(doc, b, 's1', [...pins, 'n9', 'n7..lock']);
    await setWebPins(doc, b, 's1', ['n1..edit', 'n4..lock'], 'window');
    await pruneWebSaveDestinations(doc, b, ['save'], pinnableMonitors(manifest));
    expect(await webPins(doc, b, 's1')).toEqual(pins);
    expect(await webPins(doc, b, 's1', 'window')).toEqual(['n1..edit', 'n4..lock']);
    expect(await webPins(doc, b, 's2')).toEqual([]);
    expect((await webSaveDestination(doc, b, 'save')).file).toBe(target);
    expect(await webPins(doc, a, 's1')).toEqual(['n1', 'n4']);
  } finally {
    if (originalPicker) Object.defineProperty(window, 'showSaveFilePicker', originalPicker);
    else Reflect.deleteProperty(window, 'showSaveFilePicker');
  }
});

// ---- the engine's client --------------------------------------------------------------------------

/** The tab whose calls these are */
let tab = 1;
const picked = new WeakMap<File, string>();
const files = new Map<string, { entry?: FileEntry; pick?: string }>();
const containers = new Map<string, string>();
/** The files that a container closed under the sheet still holds */
const held = new Set<string>();
let nextFile = 1;
const LOCK_TEXT =
  "NoModificationAllowedError: Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";
/** What the sheet shown reads of a container keeps its file open, unless the engine lets go of it */
const readBySheet = (doc: string) =>
  Object.values(useSourceStore.getState().sources).some(
    ({ value }) => value && 'entry' in value && value.entry.doc === doc
  );
const entriesOf = (manifest: string) => {
  const m = parseManifest(manifest);
  const sources = m.success ? m.manifest.sources.filter(isEmbedded) : [];
  return sources.map(({ entry, size }) => ({ name: entry, size, crc: 1, plain: true }));
};
const contentOf = (file: string) => {
  const f = files.get(file);
  return f?.pick ?? f?.entry?.content ?? '';
};
const client = {
  openFile: (x: File | FileEntry, o?: { writable?: boolean }) => {
    const id = `f${nextFile++}`;
    if (x instanceof File) {
      files.set(id, { pick: picked.get(x) ?? '' });
    } else {
      if (o?.writable) {
        if (x.lockedBy !== null) return Promise.reject(new Error(LOCK_TEXT));
        x.lockedBy = tab;
      }
      files.set(id, { entry: x });
    }
    return Promise.resolve({ file: id, size: 1 });
  },
  closeFile: (id: string) => {
    const f = files.get(id);
    if (f?.entry && !held.has(id)) f.entry.lockedBy = null;
    files.delete(id);
    return Promise.resolve();
  },
  docOpen: (doc: string, file: string) => {
    const m = contentOf(file);
    if (!m) return Promise.reject(new Error('an empty container'));
    containers.set(doc, file);
    return Promise.resolve({
      manifest: m,
      entries: entriesOf(m),
      truncated: false,
      fileSize: files.get(file)?.entry?.size ?? 1,
    });
  },
  docCreate: (doc: string, file: string) => {
    containers.set(doc, file);
    return Promise.resolve();
  },
  docSave: (doc: string, spec: { manifest: string }) => {
    const f = files.get(containers.get(doc) ?? '');
    if (f?.entry) f.entry.content = spec.manifest;
    return Promise.resolve({ written: 1, fileSize: 1, entries: [], dead: 0 });
  },
  docCompact: (from: string, into: string, file: string, spec?: { manifest?: string }) => {
    const f = files.get(file);
    if (f?.entry) f.entry.content = spec?.manifest ?? contentOf(containers.get(from) ?? '');
    containers.set(into, file);
    return Promise.resolve({ written: 1, fileSize: 1, entries: [] });
  },
  docInfo: () => Promise.resolve({ entries: [] }),
  docClose: (doc: string, letGo = false) => {
    if (!letGo && readBySheet(doc)) held.add(containers.get(doc) ?? '');
    containers.delete(doc);
    return Promise.resolve();
  },
};
const engine = Object.fromEntries(
  Object.entries(client).map(([name]) => [
    name,
    (...args: never[]) =>
      Promise.resolve().then(() => {
        mayFail();
        return (client[name as keyof typeof client] as (...args: never[]) => unknown)(...args);
      }),
  ])
);
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(engine) },
}));

/** A tab is closed: its engine (and every lock it held) goes */
function closeTab(n: number): void {
  for (const f of files.values()) if (f.entry?.lockedBy === n) f.entry.lockedBy = null;
}

import { requestBitsMixerOpen, takeOpenRequests } from '../../open-request';
import { Documents } from './document';
import { readExampleDocument } from '@features/examples';
import { docErrorText } from './document-errors';
import { PERSIST_DELAY_MS, VIEW_PERSIST_DELAY_MS } from './document-limits';
import { pinnableMonitors } from './manifest-parts';
import { DocBar } from './doc-bar';
import {
  BM_SESSION_KEY,
  BM_SESSION_VIEW_KEY,
  bmSessionHasDocument,
  bmSessionIsUnsaved,
  readBmSession,
} from './session-record';

const DOC_ID = 'doc-0123456789abcdef0123456789abcdef';

function withInput(text: string): string {
  return withSource({
    id: 'src-1',
    kind: 'data',
    kindVersion: 1,
    mode: 'inline',
    form: 'text',
    value: text,
  });
}

/** With a second Input, over 4 KiB: the engine reads it in place, from the container */
function withLongInput(text: string): string {
  const { manifest } = parseManifest(withInput(text)) as { manifest: ManifestDoc };
  const entry = 'sources/src-2/1.bin';
  const node = { id: 'n2', type: 'input', x: 0, y: 300, source: 'src-2' };
  const long = { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'embedded', size: 5000, entry };
  return serializeManifest({
    ...manifest,
    sheets: manifest.sheets.map(sheet => ({ ...sheet, nodes: [...sheet.nodes, node] })),
    sources: [...manifest.sources, { ...long, form: 'text', masking: null }],
  } as ManifestDoc);
}

function withSource(source: SourceDoc): string {
  const m = parseManifest(
    JSON.stringify({
      tool: 'bitsmixer',
      version: 1,
      id: DOC_ID,
      activeSheet: 'sheet-1',
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Sheet 1',
          zoom: 1,
          pan: { x: 0, y: 0 },
          nodes: [
            {
              id: 'n1',
              type: source.kind === 'file' ? 'file' : 'input',
              x: 0,
              y: 0,
              source: source.id,
            },
          ],
          edges: [],
        },
      ],
      sources: [source],
    })
  );
  if (!m.success) throw new Error(`fixture: ${JSON.stringify(m.error)}`);
  return serializeManifest(m.manifest);
}

/** A user's file: its handle (one per file) and a File of its bytes, as a picker gives them */
function userFile(name: string, text: string, made = withInput) {
  const handle = {
    kind: 'file',
    name,
    isSameEntry(other: unknown) {
      return Promise.resolve(other === handle);
    },
  } as unknown as FileSystemFileHandle;
  const pick = () => {
    const f = new File([text], name);
    picked.set(f, made(text));
    return f;
  };
  return { handle, pick };
}

function shown(): string | null {
  const n = useSheetStore.getState().nodes.find(x => x.kind === 'input') as
    | { source?: string }
    | undefined;
  const ref = n?.source ? useSourceStore.getState().sources[n.source]?.ref : undefined;
  return ref && 'value' in ref ? String(ref.value) : null;
}

/** The first Input's text in a saved document */
function textIn(document: string | null): string | null {
  const m = parseManifest(document ?? '');
  return m.success ? String((m.manifest.sources[0] as { value?: string }).value) : null;
}

/** The user types into the Input: the change reaches the working copy */
async function edit(d: Documents, text: string): Promise<void> {
  const src = useSourceStore.getState().sources['src-1'];
  useSourceStore.getState().put('src-1', {
    ...src,
    ref: { ...src.ref, value: text } as typeof src.ref,
  });
  d.changed();
  await d.flush();
}

async function work(slot: string): Promise<string | null> {
  const e = (await docsDir()).entries.get(`${slot}.bitsmixer.bineye`);
  return e instanceof FileEntry ? textIn(e.content) : null;
}

async function started(n: number): Promise<Documents> {
  tab = n;
  const d = new Documents();
  await (d as unknown as { restore(): Promise<void> }).restore();
  return d;
}

const B_ID = `${DOC_ID}-1`;

beforeEach(() => {
  root = new DirEntry();
  idb.clear();
  files.clear();
  containers.clear();
  held.clear();
  Object.assign(calls, { made: 0, at: 0 });
  hostStorage.removeItem(BM_SESSION_KEY);
  hostStorage.removeItem(BM_SESSION_VIEW_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
});

it('keeps a clean view beside the cached file and offers Save after reload', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  try {
    const file = userFile('A.bitsmixer.bineye', 'A saved');
    const d = await started(1);
    await d.openFile(file.pick(), file.handle, true);
    const cached = (await docsDir()).entries.get(`${DOC_ID}.bitsmixer.bineye`) as FileEntry;
    const original = cached.content;
    useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
    d.viewChanged();
    await jest.advanceTimersByTimeAsync(1000);

    expect(hostStorage.getItem(BM_SESSION_VIEW_KEY)).not.toBeNull();
    expect(cached.content).toBe(original);
    closeTab(1);
    await started(2);

    expect(useSheetStore.getState().viewport).toEqual({ x: 320, y: 140, zoom: 1.5 });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: true });
  } finally {
    jest.useRealTimers();
  }
});

it('restores a compacted document’s live size after replacing an embedded file', async () => {
  const size = 300 * 1024 * 1024;
  const name = 'capture.bitsmixer.bineye';
  const working = await (
    await docsDir()
  ).getFileHandle(`${DOC_ID}.bitsmixer.bineye`, { create: true });
  working.size = 2 * size;
  working.content = withSource({
    id: 'src-1',
    kind: 'file',
    kindVersion: 1,
    mode: 'embedded',
    name: 'replacement.bin',
    size,
    entry: 'sources/src-1/2.bin',
    masking: null,
  });
  const saved = new FileEntry(name);
  saved.content = working.content;
  saved.size = size;
  idb.set(`${DOC_ID}\n$doc`, saved);
  hostStorage.setItem(BM_SESSION_KEY, JSON.stringify({ docId: DOC_ID, name, dirty: false }));

  await started(1);
  expect(useDocStore.getState().dirty).toBe(false);
  expect(useSourceStore.getState().sources['src-1'].ref).toMatchObject({
    entry: 'sources/src-1/2.bin',
    size,
  });
  const { container } = render(createElement(DocBar), { wrapper: MemoryRouter });
  expect(container.querySelector('[data-bm-doc-size]')).toHaveTextContent('300 MiB');
});

describe('the web: a copy of a file never touches the original’s working copy', () => {
  it('A edited, its tab closed, B opened, A opened again: A’s work is kept', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const B = userFile('B.bitsmixer.bineye', 'A saved'); // a byte copy of A: the same id
    const t1 = await started(1);
    await t1.openFile(A.pick(), A.handle, true);
    await edit(t1, 'A unsaved web');
    expect(await work(DOC_ID)).toBe('A unsaved web');
    // Tab 2, opened while tab 1 is: its start can't have A, so a new sheet
    const t2 = await started(2);
    closeTab(1);
    tab = 2;
    await t2.openFile(B.pick(), B.handle, true);
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState().message?.text).toBe(
      'Unsaved changes of another file of this document are kept'
    );
    expect(await work(DOC_ID)).toBe('A unsaved web');
    expect(await work(B_ID)).toBe('A saved');

    await t2.openFile(A.pick(), A.handle, true);
    expect(shown()).toBe('A unsaved web');
    expect(useDocStore.getState().dirty).toBe(true);
  });

  it('a file with no handle gets its own slot, and the words', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const t1 = await started(1);
    await t1.openFile(A.pick(), A.handle, true);
    await edit(t1, 'A unsaved web');
    const t2 = await started(2);
    closeTab(1);
    tab = 2;
    // A drop, Firefox's input: the same bytes, no handle
    await t2.openFile(userFile('B.bitsmixer.bineye', 'A saved').pick(), null, true);
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState().message?.text).toBe(
      'Unsaved changes of another file of this document are kept'
    );
    expect(await work(DOC_ID)).toBe('A unsaved web');
    expect(await work(B_ID)).toBe('A saved');
  });

  it('the reload restores the session’s slot, not the original’s', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const B = userFile('B.bitsmixer.bineye', 'A saved');
    const t1 = await started(1);
    await t1.openFile(A.pick(), A.handle, true);
    await edit(t1, 'A unsaved web');
    const t2 = await started(2);
    closeTab(1);
    tab = 2;
    await t2.openFile(B.pick(), B.handle, true);
    await edit(t2, 'B unsaved web');
    closeTab(2);
    await started(3);
    expect(shown()).toBe('B unsaved web');
    expect(await work(DOC_ID)).toBe('A unsaved web');
  });

  it('an old name (the id’s working copy and handle) is its handle’s file’s', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const B = userFile('B.bitsmixer.bineye', 'A saved');
    // The old slot: `<doc id>.bitsmixer.bineye`, the handle under the id, no changes flag
    const old = await (
      await docsDir()
    ).getFileHandle(`${DOC_ID}.bitsmixer.bineye`, {
      create: true,
    });
    old.content = withInput('A unsaved, old');
    idb.set(`${DOC_ID}\n$doc`, A.handle);
    const t = await started(1);
    await t.openFile(B.pick(), B.handle, true);
    expect(shown()).toBe('A saved');
    expect(await work(DOC_ID)).toBe('A unsaved, old');
    await t.openFile(A.pick(), A.handle, true);
    expect(shown()).toBe('A unsaved, old');
  });

  it('a write lost with an engine a Cancel replaced is made again, once', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    const save = jest.spyOn(client, 'docSave');
    const gone = () =>
      Promise.reject(new BmError('engine-gone', 'the engine stopped', { reason: 'killed' }));
    const change = async (text: string) => {
      const src = useSourceStore.getState().sources['src-1'];
      useSourceStore
        .getState()
        .put('src-1', { ...src, ref: { ...src.ref, value: text } as typeof src.ref });
      t.changed();
      await new Promise(r => setTimeout(r, PERSIST_DELAY_MS + 100));
    };
    await change('A first');
    save.mockClear();
    save.mockImplementationOnce(gone);
    await change('A unsaved');
    expect(save).toHaveBeenCalledTimes(2);
    expect(await work(DOC_ID)).toBe('A unsaved');
    expect(useDocStore.getState().message).toBeNull();
    // Looking around writes too, in a changed document
    save.mockClear();
    save.mockImplementationOnce(gone);
    useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
    t.viewChanged();
    await new Promise(r => setTimeout(r, VIEW_PERSIST_DELAY_MS + 100));
    expect(save).toHaveBeenCalledTimes(2);
    expect(useDocStore.getState().message).toBeNull();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    // Gone again at the second try: said, not tried for ever
    save.mockClear();
    save.mockImplementationOnce(gone).mockImplementationOnce(gone);
    await change('A unsaved, again');
    expect(save).toHaveBeenCalledTimes(2);
    expect(useDocStore.getState().message?.kind).toBe('error');
    expect(error.mock.calls).toEqual([['bitsmixer: the document', expect.any(BmError)]]);
    expect(warn.mock.calls).toEqual([['bitsmixer: the document', expect.any(BmError)]]);
    save.mockRestore();
    error.mockRestore();
    warn.mockRestore();
  });

  it('two tabs on one file: the second is refused in words, and keeps its own sheet', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const C = userFile('C.bitsmixer.bineye', 'C saved');
    const t1 = await started(1);
    await t1.openFile(A.pick(), A.handle, true);
    await edit(t1, 'A unsaved web');
    const t2 = await started(2);
    tab = 2;
    // Tab 2's restore: the session's slot is tab 1's, held: a new sheet, said once
    expect(useDocStore.getState().message?.text).toBe(
      'The last document is open in another BinEye tab'
    );
    expect(JSON.parse(hostStorage.getItem(BM_SESSION_KEY) ?? '{}').slot).toBe(DOC_ID);
    let refused: unknown = null;
    await t2.openFile(A.pick(), A.handle, true).catch(e => (refused = e));
    expect(refused).not.toBeNull();
    expect(docErrorText(refused)).toBe('This document is open in another BinEye tab');
    expect(await work(DOC_ID)).toBe('A unsaved web');
    expect(warn.mock.calls).toEqual([['bitsmixer: the document', expect.any(Error)]]);
    warn.mockRestore();
    void C;
  });
});

describe('a document with no file yet', () => {
  const example = JSON.parse(withInput('an example')) as unknown;
  const isNew = () => useDocStore.getState().isNew;
  const record = () => readBmSession(hostStorage);
  const save = () => screen.getByRole('button', { name: 'Save' });

  it('an example nobody changed has nothing to ask about, and Save is there', async () => {
    const d = await started(1);
    await d.openExample('full', example);
    render(createElement(DocBar), { wrapper: MemoryRouter });
    expect(shown()).toBe('an example');
    expect(d.unsavedChanges()).toBe(false);
    expect(isNew()).toBe(true);
    expect(bmSessionHasDocument(record())).toBe(false);
    expect(save()).toBeEnabled();
  });

  it('an example’s other sheet is shown whole once; another document’s never', async () => {
    const d = await started(1);
    const one = example as { sheets: object[] };
    const two = { ...one, sheets: [...one.sheets, { ...one.sheets[0], id: 'sheet-2' }] };
    const asked = (id: string) => {
      sheetFit.release();
      useSheetsStore.getState().select(id);
      return sheetFit.pending;
    };
    await d.openExample('full', two);
    expect(sheetFit.pending).toBe(true);
    expect([asked('sheet-2'), asked('sheet-1'), asked('sheet-2')]).toEqual([true, false, false]);
    expect(d.unsavedChanges()).toBe(false);

    await d.openExample('full', two);
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const file = A.pick();
    picked.set(file, JSON.stringify(two));
    await d.openFile(file, A.handle, true);
    expect(sheetFit.pending).toBe(false);
    expect(asked('sheet-2')).toBe(false);
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
  });

  it('a changed one is restored as it was, still with no file', async () => {
    const d = await started(1);
    await d.openExample('full', example);
    await edit(d, 'mine');
    expect(bmSessionIsUnsaved(record())).toBe(true);
    closeTab(1);
    const again = await started(2);
    expect(shown()).toBe('mine');
    expect(again.unsavedChanges()).toBe(true);
    expect(isNew()).toBe(true);
  });

  it('an example nobody changed is there again, but not under another one that waits', async () => {
    const read = jest.mocked(readExampleDocument).mockResolvedValue(example);
    await (await started(1)).openExample('full', example);
    closeTab(1);
    await started(2);
    expect(read.mock.calls).toEqual([['full']]);
    expect(shown()).toBe('an example');
    closeTab(2);

    const other = JSON.parse(withInput('another example')) as unknown;
    await requestBitsMixerOpen({ example: 'other', document: other });
    // As the tool starts (bitsmixer.tsx)
    tab = 3;
    const d = new Documents();
    d.start();
    await takeOpenRequests(r => {
      if (!('example' in r)) throw new Error('not the example');
      return d.openExample(r.example, r.document);
    });
    d.retire();
    expect(read).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('another example');
    expect(record()?.example).toBe('other');
  });

  it('a file opened over it isn’t new, and New is again', async () => {
    const file = userFile('A.bitsmixer.bineye', 'A saved');
    const d = await started(1);
    await d.openExample('full', example);
    await d.openFile(file.pick(), file.handle, true);
    expect(isNew()).toBe(false);
    expect(bmSessionHasDocument(record())).toBe(true);
    render(createElement(DocBar), { wrapper: MemoryRouter });
    expect(save()).toBeDisabled();
    await act(() => d.newDocument());
    expect(isNew()).toBe(true);
    expect(save()).toBeEnabled();
  });

  it('one in the place of a changed document leaves nothing to reopen', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const d = await started(1);
    await d.openFile(A.pick(), A.handle, true);
    await edit(d, 'discarded');
    await d.newDocument();
    expect(bmSessionHasDocument(record())).toBe(false);
    closeTab(1);
    const again = await started(2);
    expect(shown()).toBeNull();
    expect(again.unsavedChanges()).toBe(false);
  });

  it('in a tab beside the one that has the last document, leaves that one’s record', async () => {
    const t1 = await started(1);
    await t1.openExample('full', example);
    await edit(t1, 'only in tab 1');
    const before = record();
    const t2 = await started(2);
    await t2.newDocument();
    expect(record()).toEqual(before);
    await t2.openExample('full', example);
    expect(record()?.docId).not.toBe(before?.docId);
  });
});

describe('the open document’s own file opened again', () => {
  const longFile = () => userFile('A.bitsmixer.bineye', 'A saved', withLongInput);
  const long = () => useSourceStore.getState().sources['src-2'];
  const slots = async () => [...(await docsDir()).entries.keys()];
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    error.mockRestore();
    warn.mockRestore();
  });

  it.each(['with changes to discard', 'as it was saved'])('%s: the file’s contents', async how => {
    const A = longFile();
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    if (how.includes('changes')) await edit(t, 'A unsaved');
    for (const text of ['A second', 'A third', 'A fourth']) {
      await t.openFile(A.pick(), A.handle, true);
      expect(shown()).toBe('A saved');
      expect(long()).toMatchObject({ state: 'ready', size: 5000 });
      expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null, busy: null });
      await edit(t, text);
      // One working copy at a time, which a second tab still finds taken
      expect(await slots()).toHaveLength(1);
      expect((await docsDir()).entries.get((await slots())[0])).toMatchObject({ lockedBy: 1 });
    }
    closeTab(1);
    await started(2);
    expect(shown()).toBe('A fourth');
    expect(warn).not.toHaveBeenCalled();
  });

  it('handed over with changes nobody asked about: they stay', async () => {
    const A = longFile();
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    await edit(t, 'A unsaved');
    await t.openFile(A.pick(), A.handle);
    expect(shown()).toBe('A unsaved');
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
    await edit(t, 'A more');
    closeTab(1);
    await started(2);
    expect(shown()).toBe('A more');
  });

  // Each call of an open in its turn, whether it is the same file, another one, or a new document
  const ways = {
    'its own file': (t: Documents, A: ReturnType<typeof userFile>) =>
      t.openFile(A.pick(), A.handle, true),
    'its own file, handed over': (t: Documents, A: ReturnType<typeof userFile>) =>
      t.openFile(A.pick(), A.handle),
    'another file': (t: Documents) => {
      const C = userFile('C.bitsmixer.bineye', 'C saved', withLongInput);
      return t.openFile(C.pick(), C.handle, true);
    },
    'another file, handed over': (t: Documents) => {
      const C = userFile('C.bitsmixer.bineye', 'C saved', withLongInput);
      return t.openFile(C.pick(), C.handle);
    },
    'a new document': (t: Documents) => t.newDocument(),
  };
  it.each(Object.keys(ways) as (keyof typeof ways)[])(
    '%s: whichever step fails, what is shown can be written and is there again',
    async way => {
      const run = async (at: number) => {
        root = new DirEntry();
        idb.clear();
        files.clear();
        containers.clear();
        held.clear();
        hostStorage.removeItem(BM_SESSION_KEY);
        Object.assign(calls, { made: 0, at: 0 });
        const A = longFile();
        const t = await started(1);
        await t.openFile(A.pick(), A.handle, true);
        await edit(t, 'A unsaved');
        Object.assign(calls, { made: 0, at });
        const failed = await ways[way](t, A).then(
          () => false,
          () => true
        );
        const { made } = calls;
        Object.assign(calls, { made: 0, at: 0 });
        const { isNew } = useDocStore.getState();
        if (failed) {
          expect(shown()).toBe('A unsaved');
          expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
        }
        if (!isNew) {
          expect(long()).toMatchObject({ state: 'ready' });
          await edit(t, `typed after ${at}`);
          closeTab(1);
          await started(2);
          expect(shown()).toBe(`typed after ${at}`);
          expect(long()).toMatchObject({ state: 'ready' });
          // Nor is a working copy left that a step which failed made
          if (failed) expect(await slots()).toHaveLength(1);
        } else expect(failed).toBe(false);
        return { failed, made };
      };
      const { failed, made } = await run(0);
      expect(failed).toBe(false);
      let refused = 0;
      for (let at = 1; at <= made; at++) if ((await run(at)).failed) refused++;
      if (way !== 'a new document') expect(refused).toBeGreaterThan(1);
    }
  );
});

describe('Save As', () => {
  /** A file of the user's: what it holds, and null once it's removed */
  interface Disk {
    text: string | null;
  }
  const NAME = 'B.bitsmixer.bineye';
  const chosen = (disk: Disk, name = NAME) => {
    const handle = {
      kind: 'file',
      name,
      isSameEntry: (other: unknown) => Promise.resolve(other === handle),
      getFile: () => Promise.resolve(new File([disk.text ?? ''], name)),
      createWritable: () => {
        mayFail();
        const bytes: Uint8Array[] = [];
        return new WritableStream<Uint8Array>({
          write: chunk => {
            mayFail();
            bytes.push(chunk);
          },
          close: () => {
            mayFail();
            disk.text = Buffer.concat(bytes).toString();
          },
        });
      },
      remove: () => {
        disk.text = null;
        return Promise.resolve();
      },
    } as unknown as FileSystemFileHandle;
    return handle;
  };
  /** The browser's picker empties the file that is chosen as it closes */
  const pick = jest.fn<Promise<FileSystemFileHandle>, []>();
  const picks = (disk: Disk, handle: FileSystemFileHandle) =>
    pick.mockImplementation(() => {
      disk.text = '';
      return Promise.resolve(handle);
    });
  const scratch = async () =>
    [...(await docsDir()).entries.keys()].filter(name => name.includes('.save.'));
  const pickers = { showSaveFilePicker: pick, showOpenFilePicker: jest.fn() };
  const streams = { ReadableStream, WritableStream, TransformStream };
  const before = Object.getOwnPropertyDescriptor(File.prototype, 'stream');
  let warn: jest.SpyInstance;

  beforeEach(() => {
    Object.assign(window, pickers, streams);
    // jsdom's File has no stream()
    Object.defineProperty(File.prototype, 'stream', {
      configurable: true,
      value(this: File) {
        const reader = new FileReader();
        return new ReadableStream<Uint8Array>({
          start: ctl =>
            new Promise<void>(done => {
              reader.onload = () => {
                ctl.enqueue(new Uint8Array(reader.result as ArrayBuffer));
                ctl.close();
                done();
              };
              reader.readAsArrayBuffer(this);
            }),
        });
      },
    });
    pick.mockReset();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    for (const name of [...Object.keys(pickers), ...Object.keys(streams)])
      Reflect.deleteProperty(window, name);
    if (before) Object.defineProperty(File.prototype, 'stream', before);
    else Reflect.deleteProperty(File.prototype, 'stream');
    warn.mockRestore();
  });

  const opened = async () => {
    root = new DirEntry();
    idb.clear();
    files.clear();
    containers.clear();
    held.clear();
    Object.assign(calls, { made: 0, at: 0 });
    const A = userFile('A.bitsmixer.bineye', 'A saved', withLongInput);
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    await edit(t, 'A unsaved');
    return { t, A };
  };

  it('over an existing file: whichever step fails, none is left empty, and it can be saved again', async () => {
    const run = async (at: number) => {
      const { t } = await opened();
      const disk: Disk = { text: 'what it held' };
      picks(disk, chosen(disk));
      pick.mockClear();
      Object.assign(calls, { made: 0, at });
      const failed = await t.saveAs().then(
        () => false,
        () => true
      );
      const { made } = calls;
      Object.assign(calls, { made: 0, at: 0 });
      const asked = pick.mock.calls.length > 0;
      if (!asked) expect(disk.text).toBe('what it held');
      else if (failed) expect([null, 'A unsaved']).toContain(disk.text && textIn(disk.text));
      if (!failed) {
        expect(textIn(disk.text)).toBe('A unsaved');
        expect(useDocStore.getState()).toMatchObject({ name: NAME, dirty: false });
      }
      expect(useDocStore.getState()).toMatchObject({ busy: null, progress: null });
      expect((await scratch()).length).toBeLessThanOrEqual(1);
      expect(shown()).toBe('A unsaved');
      picks(disk, chosen(disk));
      await edit(t, 'A more');
      await t.saveAs();
      expect(textIn(disk.text)).toBe('A more');
      expect(useDocStore.getState()).toMatchObject({ dirty: false, busy: null });
      return { made, asked, failed };
    };
    const { made } = await run(0);
    const ends: string[] = [];
    for (let at = 1; at <= made; at++) {
      const { asked, failed } = await run(at);
      if (failed) ends.push(asked ? 'after the choice' : 'before the choice');
    }
    expect(new Set(ends).size).toBe(2);
  });

  it('says that the chosen file was removed, and why', async () => {
    const { t } = await opened();
    const disk: Disk = { text: 'what it held' };
    const handle = chosen(disk);
    handle.createWritable = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
    picks(disk, handle);
    const error: unknown = await t.saveAs().catch((e: unknown) => e);
    expect(docErrorText(error)).toBe(
      `The browser has no room left for this sheet. ${NAME} was left empty, so BinEye removed it.`
    );
    expect(disk.text).toBeNull();
    expect(useDocStore.getState()).toMatchObject({ name: 'A.bitsmixer.bineye', dirty: true });
  });

  it('over its own file: it stays, and Save writes it again', async () => {
    const { t } = await opened();
    const disk: Disk = { text: '' };
    const handle = chosen(disk);
    picks(disk, handle);
    await t.saveAs();
    expect(useDocStore.getState()).toMatchObject({ dirty: false });
    const fails = jest
      .spyOn(handle, 'createWritable')
      .mockRejectedValueOnce(new Error('this one fails'));
    await expect(t.saveAs()).rejects.toThrow('this one fails');
    expect(disk.text).toBe('');
    expect(t.unsavedChanges()).toBe(true);
    expect(fails).toHaveBeenCalled();
    await t.save();
    expect(textIn(disk.text)).toBe('A unsaved');
    expect(t.unsavedChanges()).toBe(false);
  });

  it('a cancelled choice is silent; a picker the browser refused is said', async () => {
    const { t } = await opened();
    pick.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
    await t.saveAs();
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null, message: null });
    pick.mockRejectedValueOnce(new DOMException('too late', 'SecurityError'));
    const error: unknown = await t.saveAs().catch((e: unknown) => e);
    expect(docErrorText(error)).toBe('The browser didn’t allow that. Try again.');
    expect(await scratch()).toHaveLength(0);
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
  });
});
