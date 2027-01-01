/**
 * The web's working copies by (document id, file) (web-storage.ts, "slots"). Every
 * byte copy of a file has the same id; the web's working copies were `<doc id>.bitsmixer.bineye`,
 * so with A's tab closed, an Open of its copy B wrote over A's unsaved changes.
 *
 * The browser's storage and the engine are played in memory (web-host-test-utils.ts). Picked files
 * are Files with handles whose `isSameEntry` is true only for the same file.
 */
import { i18n } from '@i18n';
import { createElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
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
import { answering, asked } from './changed-file-test-utils';
import type * as WebHost from './web-host-test-utils';
import {
  calls,
  client,
  closeTab,
  compaction,
  containerOf,
  contentWith,
  docsDir,
  FileEntry,
  fileOf,
  idb,
  mayFail,
  page,
  resetWebHost,
} from './web-host-test-utils';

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

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof WebHost>('./web-host-test-utils').runtime,
}));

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
  const content = serializeManifest({
    ...manifest,
    sheets: manifest.sheets.map(sheet => ({ ...sheet, nodes: [...sheet.nodes, node] })),
    sources: [...manifest.sources, { ...long, form: 'text', masking: null }],
  } as ManifestDoc);
  return contentWith(content, new Map([[entry, 'b'.repeat(5000)]]));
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
  const pick = () => fileOf(name, made(text));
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
  const m = parseManifest(containerOf(document ?? '').manifest);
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
  page.tab = n;
  const d = new Documents();
  await (d as unknown as { restore(): Promise<void> }).restore();
  return d;
}

const B_ID = `${DOC_ID}-1`;

beforeEach(() => {
  resetWebHost();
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
    page.tab = 2;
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
    page.tab = 2;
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
    page.tab = 2;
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

  it('a write lost with an engine that stopped is made again, twice at most', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    const save = jest.spyOn(client, 'docSave');
    const gone = () =>
      Promise.reject(new BmError('engine-gone', 'the engine stopped', { reason: 'crash' }));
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
    save.mockImplementationOnce(gone).mockImplementationOnce(gone);
    await change('A unsaved');
    expect(save).toHaveBeenCalledTimes(3);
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
    // Gone at the last try too: said, not tried for ever
    save.mockClear();
    for (let n = 0; n < 3; n++) save.mockImplementationOnce(gone);
    await change('A unsaved, again');
    expect(save).toHaveBeenCalledTimes(3);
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
    page.tab = 2;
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

const example = JSON.parse(withInput('an example')) as unknown;
const record = () => readBmSession(hostStorage);

describe('a document with no file yet', () => {
  const isNew = () => useDocStore.getState().isNew;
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
    const file = fileOf('A.bitsmixer.bineye', JSON.stringify(two));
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
    page.tab = 3;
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

describe('a last document that can’t be read now', () => {
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let read: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    read = jest.spyOn(client, 'docOpen');
  });
  afterEach(() => {
    for (const spy of [error, warn, read]) spy.mockRestore();
  });

  /** A tab whose document, with no file, was edited and can't be read at the next start */
  const unread = async (): Promise<Documents> => {
    const t1 = await started(1);
    await t1.openExample('full', example);
    await edit(t1, 'only in the browser');
    closeTab(1);
    read.mockRejectedValueOnce(new BmError('document', 'reading', { reason: 'ioError' }));
    page.tab = 2;
    const t2 = new Documents();
    t2.start();
    await t2.flush();
    expect(useDocStore.getState()).toMatchObject({
      reopen: { reason: 'keptUnread', path: '', hasWork: true, name: 'Untitled.bitsmixer.bineye' },
      dirty: true,
      busy: null,
    });
    return t2;
  };

  it('is there again with Retry, whatever is done in the empty sheet', async () => {
    const before = record();
    const t = await unread();
    useSheetStore.getState().addNode({ kind: 'reroute' }, { x: 0, y: 0 });
    t.changed();
    await t.flush();
    await expect(t.save()).resolves.toBeUndefined();
    expect(record()?.docId).not.toBe(before?.docId);
    await t.retryReopen();
    expect(shown()).toBe('only in the browser');
    expect(useDocStore.getState()).toMatchObject({ reopen: null, dirty: true, busy: null });
    t.retire();
  });

  it('is there again at the next start', async () => {
    const t = await unread();
    t.retire();
    closeTab(2);
    await started(3);
    expect(shown()).toBe('only in the browser');
  });

  it('goes with New, once its discard was agreed to', async () => {
    const t = await unread();
    expect(t.unsavedChanges()).toBe(true);
    await t.newDocument();
    expect(useDocStore.getState()).toMatchObject({ reopen: null, dirty: false, isNew: true });
    expect([...(await docsDir()).entries.keys()]).toEqual([]);
    expect(bmSessionHasDocument(record())).toBe(false);
    useSheetStore.getState().addNode({ kind: 'reroute' }, { x: 0, y: 0 });
    t.changed();
    await t.flush();
    t.retire();
    closeTab(2);
    await started(3);
    expect(shown()).toBeNull();
    expect(useSheetStore.getState().nodes).toHaveLength(1);
  });

  it('is replaced by a file opened from there', async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const t = await unread();
    await t.openFile(A.pick(), A.handle, true);
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState()).toMatchObject({ reopen: null, dirty: false });
    await edit(t, 'A more');
    t.retire();
    closeTab(2);
    await started(3);
    expect(shown()).toBe('A more');
  });
});

describe('unsaved changes kept for a file', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => (warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)));
  afterEach(() => warn.mockRestore());

  /** A has unsaved changes, and another document is open in tab 2 */
  const keptForA = async () => {
    const A = userFile('A.bitsmixer.bineye', 'A saved');
    const B = userFile('B.bitsmixer.bineye', 'B saved');
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    await edit(t, 'A unsaved');
    await t.openFile(B.pick(), B.handle);
    return { A, t };
  };

  it('that can’t be read now fail the open, and are there at the next', async () => {
    const { A, t } = await keptForA();
    const { docOpen } = client;
    const read = jest.spyOn(client, 'docOpen');
    read.mockImplementation((doc, file) =>
      doc.startsWith('work')
        ? Promise.reject(new BmError('document', 'reading', { reason: 'ioError' }))
        : docOpen(doc, file)
    );
    await expect(t.openFile(A.pick(), A.handle)).rejects.toMatchObject({
      reason: { reason: 'ioError' },
      isNewer: false,
    });
    read.mockRestore();
    expect(shown()).toBe('B saved');
    await t.openFile(A.pick(), A.handle);
    expect(shown()).toBe('A unsaved');
    expect(useDocStore.getState().dirty).toBe(true);
  });

  it('that are damaged give way to the file', async () => {
    const { A, t } = await keptForA();
    ((await docsDir()).entries.get(`${DOC_ID}.bitsmixer.bineye`) as FileEntry).content = '';
    await t.openFile(A.pick(), A.handle);
    expect(shown()).toBe('A saved');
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
        resetWebHost();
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
    resetWebHost();
    const A = userFile('A.bitsmixer.bineye', 'A saved', withLongInput);
    const t = await started(1);
    await t.openFile(A.pick(), A.handle, true);
    await edit(t, 'A unsaved');
    return { t, A };
  };

  describe('over a file that keeps unsaved changes of its own', () => {
    /** B, a copy of A, has unsaved changes; A is open in tab `n` with others */
    const besideB = async (n: number) => {
      const { t, A } = await opened();
      const disk: Disk = { text: null };
      const B = chosen(disk);
      picks(disk, B);
      await t.saveAs();
      await edit(t, 'B unsaved');
      closeTab(1);
      const other = n === 1 ? t : await started(n);
      page.tab = n;
      await other.openFile(A.pick(), A.handle);
      await edit(other, 'A new');
      return { other, disk, openB: () => other.openFile(fileOf(NAME, disk.text ?? ''), B) };
    };

    it('they go with the file they were of', async () => {
      const { other, disk, openB } = await besideB(1);
      await other.saveAs();
      expect(textIn(disk.text)).toBe('A new');
      expect([...(await docsDir()).entries.keys()]).toHaveLength(1);
      await other.newDocument();
      await openB();
      expect(shown()).toBe('A new');
      expect(useDocStore.getState().dirty).toBe(false);
    });

    it('they stay when another tab has them open', async () => {
      const { other, disk, openB } = await besideB(2);
      const slots = [...(await docsDir()).entries.values()] as FileEntry[];
      const ofB = slots.find(slot => textIn(slot.content) === 'B unsaved') as FileEntry;
      ofB.lockedBy = 1;
      await other.saveAs();
      expect(textIn(disk.text)).toBe('A new');
      expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
      ofB.lockedBy = null;
      await other.newDocument();
      await openB();
      expect(shown()).toBe('B unsaved');
      expect(useDocStore.getState().dirty).toBe(true);
    });
  });

  describe('and after it Save, over a file that another program may have changed', () => {
    let unsubscribe: () => void;
    beforeEach(() => void (unsubscribe = answering()));
    afterEach(() => unsubscribe());

    /** The document saved as B, and changed since; what another program does follows */
    const changedB = async (isReloaded: boolean, change: (disk: Disk) => void) => {
      const { t } = await opened();
      const disk: Disk = { text: null };
      const handle = chosen(disk);
      Object.assign(handle, {
        getFile: () =>
          disk.text === null
            ? Promise.reject(new DOMException('gone', 'NotFoundError'))
            : Promise.resolve(new File([disk.text], NAME)),
      });
      picks(disk, handle);
      await t.saveAs();
      await edit(t, 'B unsaved');
      change(disk);
      if (!isReloaded) return { t, disk, handle };
      closeTab(1);
      const other = await started(2);
      page.tab = 2;
      return { t: other, disk, handle };
    };
    const goesOn = async (t: Documents, disk: Disk) => {
      const { times } = asked;
      expect(textIn(disk.text)).toBe('B unsaved');
      await edit(t, 'B more');
      await t.save();
      expect(asked.times).toBe(times);
      expect(textIn(disk.text)).toBe('B more');
      expect(useDocStore.getState()).toMatchObject({ name: NAME, dirty: false, busy: null });
    };

    describe.each([
      ['in the same page', false],
      ['after a reload', true],
    ])('%s', (_, isReloaded) => {
      it('other contents are asked about', async () => {
        const { t, disk } = await changedB(isReloaded, disk => (disk.text = withInput('theirs')));
        asked.answer = 'Cancel';
        for (const times of [1, 2]) {
          await t.save();
          expect(asked.times).toBe(times);
          expect(textIn(disk.text)).toBe('theirs');
          expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
        }
        asked.answer = 'Replace';
        await t.save();
        expect(asked.times).toBe(3);
        await goesOn(t, disk);
      });

      it.each([
        // Each File of these has a time of its own
        ['the same contents', () => undefined],
        ['a file that was removed', (disk: Disk) => (disk.text = null)],
      ])('%s: nothing is asked', async (_, change) => {
        const { t, disk } = await changedB(isReloaded, change);
        await t.save();
        expect(asked.times).toBe(0);
        await goesOn(t, disk);
      });
    });

    it('Save as… keeps theirs', async () => {
      const { t, disk } = await changedB(false, disk => (disk.text = withInput('theirs')));
      const other: Disk = { text: null };
      picks(other, chosen(other, 'C.bitsmixer.bineye'));
      asked.answer = 'Save as…';
      await t.save();
      expect([disk.text, other.text].map(textIn)).toEqual(['theirs', 'B unsaved']);
      expect(useDocStore.getState()).toMatchObject({ name: 'C.bitsmixer.bineye', dirty: false });
    });

    it('what comes as the file is written is asked about too', async () => {
      const { t, disk, handle } = await changedB(false, () => undefined);
      const createWritable = handle.createWritable.bind(handle);
      jest.spyOn(handle, 'createWritable').mockImplementationOnce(() => {
        disk.text = withInput('theirs');
        return createWritable();
      });
      asked.answer = 'Cancel';
      await t.save();
      expect(asked.times).toBe(1);
      expect(textIn(disk.text)).toBe('theirs');
      asked.answer = 'Replace';
      await t.save();
      await goesOn(t, disk);
    });
  });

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

  describe('that takes long', () => {
    beforeEach(() => jest.spyOn(performance, 'now').mockImplementation(() => (time += 5000)));
    afterEach(() => {
      jest.restoreAllMocks();
      compaction.during = null;
    });
    let time = 0;
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const cancelled = { name: 'A.bitsmixer.bineye', dirty: true, busy: null, progress: null };

    it('a cancelled choice stops the copy that was being made for it', async () => {
      const { t } = await opened();
      const { docCompact } = client;
      const copy = jest.spyOn(client, 'docCompact').mockImplementation(docCompact);
      let isAsked = () => undefined;
      const asked = new Promise<undefined>(resolve => (isAsked = () => void resolve(undefined)));
      pick.mockImplementation(async () => {
        isAsked();
        await asked;
        throw new DOMException('cancelled', 'AbortError');
      });
      // Longer than the cancel takes to be told
      compaction.during = async () => {
        await asked;
        await wait(20);
      };
      await t.saveAs();
      await expect(copy.mock.results[0].value).rejects.toThrow('the save was cancelled');
      expect(await scratch()).toHaveLength(0);
      expect(useDocStore.getState()).toMatchObject({ ...cancelled, message: null });
    });

    it('its Cancel: the file chosen, which the browser emptied, is removed', async () => {
      const { t } = await opened();
      const disk: Disk = { text: 'what it held' };
      picks(disk, chosen(disk));
      compaction.during = async watch => {
        // Nothing to cancel behind the browser's dialog
        expect(useDocStore.getState().progress).toBeNull();
        while (disk.text) await wait(20);
        watch?.progress?.(1, 2);
        useDocStore.getState().progress?.cancel?.();
      };
      const error: unknown = await t.saveAs().catch((e: unknown) => e);
      expect(docErrorText(error)).toBe(
        `The save was cancelled. ${NAME} was left empty, so BinEye removed it.`
      );
      expect(disk.text).toBeNull();
      expect(await scratch()).toHaveLength(0);
      expect(useDocStore.getState()).toMatchObject(cancelled);
    });

    it('its Cancel while the copy goes into the file chosen', async () => {
      const { t } = await opened();
      const disk: Disk = { text: 'what it held' };
      const cancel = { write: () => useDocStore.getState().progress?.cancel?.() };
      picks(disk, { ...chosen(disk), createWritable: () => new WritableStream(cancel) } as never);
      const error: unknown = await t.saveAs().catch((e: unknown) => e);
      expect(docErrorText(error)).toMatch(/^The save was cancelled/);
      expect(disk.text).toBeNull();
      expect(useDocStore.getState()).toMatchObject(cancelled);
    });

    it('no Cancel while the browser puts the file in its place', async () => {
      const { t } = await opened();
      const disk: Disk = { text: 'what it held' };
      const seen: boolean[] = [];
      const see = () => void seen.push(useDocStore.getState().progress !== null);
      const createWritable = () => new WritableStream({ write: see, close: see });
      picks(disk, { ...chosen(disk), createWritable } as never);
      await t.saveAs();
      expect(seen).toEqual([true, false]);
    });

    it('a Save’s Cancel leaves the file as it was, and one over its own file says it is empty', async () => {
      const { t } = await opened();
      const disk: Disk = { text: '' };
      const handle = chosen(disk);
      picks(disk, handle);
      await t.saveAs();
      const saved = disk.text;
      await edit(t, 'A more');
      const seen: unknown[] = [];
      compaction.during = () => {
        const { progress } = useDocStore.getState();
        seen.push([progress?.done, progress?.total]);
        progress?.cancel?.();
      };
      await t.save();
      expect(disk.text).toBe(saved);
      expect(seen).toEqual([[1, 2]]);
      expect(useDocStore.getState()).toMatchObject({ ...cancelled, name: NAME, message: null });
      compaction.during = async watch => {
        while (disk.text) await wait(20);
        watch?.progress?.(1, 2);
        useDocStore.getState().progress?.cancel?.();
      };
      const error: unknown = await t.saveAs().catch((e: unknown) => e);
      expect(docErrorText(error)).toBe(`${NAME} is empty until you save it again.`);
      compaction.during = null;
      await t.save();
      expect(textIn(disk.text)).toBe('A more');
    });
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
