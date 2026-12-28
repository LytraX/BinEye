/**
 * Values that something damaged in the document's file, over random steps in the desktop's window,
 * the browser and VS Code: edited, replaced, typed back, undone and redone past what the history
 * keeps, duplicated, saved and opened again. A node has the sign exactly while its value is one of
 * them, and the file that's saved still tells which they are.
 */
import '@i18n';
import { waitFor } from '@testing-library/react';
import { WritableStream, TransformStream, ReadableStream } from 'node:stream/web';
import {
  createManifest,
  isEmbedded,
  serializeManifest,
  type ManifestDoc,
} from '@shared/format/bitsmixer';
import type { BmAsk, BmRequest } from '@shared/tools/bitsmixer/vscode/protocol';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { refWithPatch, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { isDamaged } from '@/bitsmixer/stores/damaged-values';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import {
  applyHistory,
  flushHistory,
  historyEntries,
  HISTORY_LIMIT,
} from '@/bitsmixer/stores/history';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as Containers from './container-test-utils';
import { containerOf, contentWith, hexOfText, host } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  disk as desktopDisk,
  picked,
  readValue as readOnDesktop,
  resetDesktopHost,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { BM_SESSION_KEY } from './session-record';
import * as vscode from './vscode-host';
import type * as WebHost from './web-host-test-utils';
import type * as WebStorage from './web-storage';
import { fileOf, readValue as readOnWeb, resetWebHost } from './web-host-test-utils';

/** VS Code: the editor's folder, a file's name -> what it holds */
const mockEditor = new Map<string, string>();
const mockIn = { vscode: false };
const system = jest.requireMock<{ isVSCode: boolean }>('@utils/system');
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: false,
}));
jest.mock('./document-limits', () => ({
  ...jest.requireActual<object>('./document-limits'),
  SAVE_COPY_WAIT_MS: 0,
}));
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () =>
    jest.requireActual<typeof Containers>('./container-test-utils').host.desktop,
  hostMatch: () => Promise.resolve('same'),
}));
const mockInEditor = jest.requireActual<typeof Containers>('./container-test-utils').documentsOver({
  read: file => mockEditor.get(file) ?? '',
  write: (file, content) => void mockEditor.set(file, content),
});
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => {
      if (mockIn.vscode) {
        const openFile = ({ name }: { name: string }) => Promise.resolve({ file: name });
        const closeFile = () => Promise.resolve();
        return Promise.resolve({ ...mockInEditor.client, openFile, closeFile });
      }
      return (
        jest.requireActual<typeof Containers>('./container-test-utils').host.desktop
          ? jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils')
          : jest.requireActual<typeof WebHost>('./web-host-test-utils')
      ).runtime.ensureClient();
    },
  },
}));
jest.mock('./vscode-host', () => ({
  connect: jest.fn(),
  request: jest.fn(),
  copyIn: jest.fn(),
  onAsk: jest.fn(),
  onEvent: jest.fn(),
  serve: jest.fn(),
  unserve: jest.fn(),
}));
jest.mock('./web-storage', () => {
  const actual = jest.requireActual<typeof WebStorage>('./web-storage');
  return {
    ...actual,
    editorHandle: (name: string, create: boolean) =>
      mockIn.vscode ? Promise.resolve({ name }) : actual.editorHandle(name, create),
    removeEditorEntry: (name: string) =>
      mockIn.vscode ? Promise.resolve(mockEditor.delete(name)) : actual.removeEditorEntry(name),
    sweepEditors: () => (mockIn.vscode ? Promise.resolve([]) : actual.sweepEditors()),
  };
});

type HostName = 'desktop' | 'web' | 'vscode';
const FILES = ['C:\\Cases\\A.bitsmixer.bineye', 'C:\\Cases\\B.bitsmixer.bineye'];
/** What a damaged value begins with, and no other does */
const DAMAGE = '!';
/** Past what a source holds itself, so it's an entry; `large`: past what the engine gives at once */
let long = '';
const lengthen = (large: boolean) => void (long = ' and much more'.repeat(large ? 5200 : 400));
const sheet = useSheetStore.getState;
let doc: documentModule.Documents;
let made = 0;
let path = '';
/** By entry, what the document that was opened has of damaged values */
let damagedTexts = new Map<string, string>();
/** Over all seeds: how often a sign was there, and was there again */
const seen = { signs: 0, typedBack: 0, undone: 0 };

// ---- the three hosts ------------------------------------------------------------------------------

const webDisk = new Map<string, string>();
const files = () => (host.desktop ? desktopDisk.files : webDisk);
const handles = new Map<string, FileSystemFileHandle>();
function handleOf(at: string): FileSystemFileHandle {
  const known = handles.get(at);
  if (known) return known;
  const parts: Uint8Array[] = [];
  const handle = {
    kind: 'file',
    name: at.split('\\').at(-1),
    isSameEntry: (other: unknown) => Promise.resolve(other === handles.get(at)),
    getFile: () => Promise.resolve(fileOf(at.split('\\').at(-1) ?? '', webDisk.get(at) ?? '')),
    createWritable: () => {
      parts.length = 0;
      return Promise.resolve(
        new WritableStream<Uint8Array>({
          write: chunk => void parts.push(chunk),
          close: () => void webDisk.set(at, Buffer.concat(parts).toString()),
        })
      );
    },
  } as unknown as FileSystemFileHandle;
  handles.set(at, handle);
  return handle;
}

function start(): documentModule.Documents {
  const made = new documentModule.Documents();
  jest.replaceProperty(documentModule, 'documents', made);
  made.start();
  return made;
}
async function openIn(name: HostName, at: string): Promise<void> {
  if (name === 'desktop') return doc.openPath(at, true);
  if (name === 'web') return doc.openFile(await handleOf(at).getFile(), handleOf(at), true);
  // An editor is a page of its own
  doc.retire();
  const file = { size: 1, mtime: '1' };
  const connected = { name: at, path: at, untitled: false, trusted: true, file, backup: null };
  jest.mocked(vscode.connect).mockResolvedValue({ ...connected, platform: 'windows' });
  jest.mocked(vscode.onAsk).mockClear();
  doc = start();
  await waitFor(() => expect(vscode.onAsk).toHaveBeenCalled());
}
async function saveIn(name: HostName, saveAs: boolean): Promise<void> {
  if (name !== 'vscode') return saveAs ? doc.saveAs() : doc.save();
  const [[ask]] = jest.mocked(vscode.onAsk).mock.calls;
  const { src } = await ask({ op: 'save', saveAs });
  webDisk.set(path, mockEditor.get(String(src)) ?? '');
  const saved: BmAsk = { op: 'saved', src: String(src), saveAs, ok: true, size: 1, path };
  await ask(saved);
}

beforeAll(() => {
  // jsdom's File has no stream()
  Object.defineProperty(File.prototype, 'stream', {
    configurable: true,
    value(this: File) {
      const read = () => this.arrayBuffer();
      return new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(new Uint8Array(await read()));
          controller.close();
        },
      });
    },
  });
});
afterAll(() => void Reflect.deleteProperty(File.prototype, 'stream'));

async function begin(name: HostName): Promise<void> {
  system.isVSCode = mockIn.vscode = name === 'vscode';
  host.desktop = name === 'desktop';
  resetDesktopHost();
  resetWebHost();
  [webDisk, handles, mockEditor].forEach(one => one.clear());
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  Object.assign(window, {
    ...{ ReadableStream, WritableStream, TransformStream },
    showSaveDialog: () => picked(path),
    showSaveFilePicker: () => Promise.resolve(handleOf(path)),
    showOpenFilePicker: () => Promise.resolve([handleOf(path)]),
  });
  jest
    .mocked(vscode.request)
    .mockImplementation((request: BmRequest) =>
      Promise.resolve(request.op === 'open' ? { token: 'file', size: 1, mtime: '1' } : {})
    );
  jest.mocked(vscode.copyIn).mockImplementation((_token, _size, into) => {
    mockEditor.set(into.name, webDisk.get(path) ?? '');
    return Promise.resolve();
  });
  approve(...FILES);
  path = FILES[0];
  files().set(path, written());
  if (name !== 'vscode') {
    doc = start();
    await doc.flush();
  }
  await open(name);
}
afterEach(() => {
  doc.retire();
  for (const name of ['showSaveDialog', 'showSaveFilePicker', 'showOpenFilePicker'])
    Reflect.deleteProperty(window, name);
});

// ---- the document ---------------------------------------------------------------------------------

/** Four Inputs, the first two of them damaged */
function written(): string {
  const manifest = createManifest();
  const ids = ['src-1', 'src-2', 'src-3', 'src-4'];
  const at = { x: 0, y: 0 };
  Object.assign(manifest.sheets[0], {
    nodes: ids.map((source, i) => ({ ...at, id: `n${i + 1}`, type: 'input', source })),
  });
  const texts = ids.map((id, i) => `${i < 2 ? DAMAGE : ''}${id}${long}`);
  manifest.sources = ids.map((id, i) => ({
    ...{ id, kind: 'data', kindVersion: 1, mode: 'embedded', form: 'text' },
    ...{ size: texts[i].length, entry: `sources/${id}/1.bin`, masking: null },
  }));
  const entries = new Map(ids.map((id, i) => [`sources/${id}/1.bin`, texts[i]]));
  const damaged = new Set(ids.slice(0, 2).map(id => `sources/${id}/1.bin`));
  return contentWith(serializeManifest(manifest), entries, damaged);
}

async function open(name: HostName): Promise<void> {
  const { entries, damaged } = containerOf(files().get(path) ?? '');
  damagedTexts = new Map([...entries].filter(([entry]) => damaged.has(entry)));
  await openIn(name, path);
  await doc.flush();
}

const inputs = () => sheet().nodes.flatMap(n => (n.kind === 'input' ? [n] : []));
const refs = () => Object.values(useSourceStore.getState().sources).map(({ ref }) => ref);
const sourceOf = (id: string) => inputs().find(n => n.id === id)?.source ?? '';
const textOf = (id: string) =>
  (mockIn.vscode ? mockInEditor.readValue : host.desktop ? readOnDesktop : readOnWeb)(sourceOf(id));

function type(id: string, text: string): void {
  setTyped(sourceOf(id), hexOfText(text), 'text');
  flushHistory();
}
/** An edit that is kept over the entry until a save; false for a value that has none */
function edit(id: string, count: number, text: string): boolean {
  const source = useSourceStore.getState().sources[sourceOf(id)];
  const { ref, value, size } = source;
  if (!isEmbedded(ref) || !value || !('entry' in value) || value.patch) return false;
  const patch = [{ at: 0, delete: count, hex: hexOfText(text) }];
  const next = (size ?? 0) - count + text.length;
  useSourceStore.getState().put(ref.id, {
    ...source,
    ref: refWithPatch(ref, patch, next),
    value: valueWithPatch(value, patch),
    size: next,
  });
  flushHistory();
  return true;
}
/** What a field's own undo does: the damaged text typed again, whole or as an edit over the entry */
function typeBack(id: string, isEdit: boolean): void {
  const now = textOf(id) ?? '';
  const kept = historyEntries();
  for (const ref of refs()) if (isEmbedded(ref)) kept.add(ref.entry);
  const back = [...damagedTexts].flatMap(([entry, text]) => (kept.has(entry) ? text : []));
  const [text] = [...back.filter(one => one.slice(-9) === now.slice(-9)), ...back];
  if (text === undefined || now === text) return;
  seen.typedBack++;
  const end = now.indexOf(long);
  if (isEdit && end >= 0 && edit(id, end, text.slice(0, text.indexOf(long)))) return;
  type(id, text);
}

const said = () =>
  inputs().flatMap(({ id }) =>
    isDamaged(useSourceStore.getState().sources[sourceOf(id)]) ? id : []
  );
const areDamaged = () => inputs().flatMap(({ id }) => (textOf(id)?.startsWith(DAMAGE) ? id : []));
/** The nodes whose value the file tells to be damaged */
function damagedInFile(): string[] {
  const { manifest, damaged } = containerOf(files().get(path) ?? '');
  const { sheets, sources } = JSON.parse(manifest) as ManifestDoc;
  const entries = new Map(sources.map(s => [s.id, isEmbedded(s) ? s.entry : '']));
  return sheets[0].nodes.flatMap(n =>
    'source' in n && damaged.has(entries.get(String(n.source)) ?? '') ? n.id : []
  );
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise(done => setTimeout(done, 0));
  await doc.checks.known(refs());
}

const STEPS = [
  ...['short', 'long', 'long', 'edit', 'edit', 'typeBack', 'typeBack', 'editBack', 'editBack'],
  ...['undo', 'undo', 'redo', 'duplicate', 'keep', 'keep', 'save', 'saveAs', 'saveAs', 'open'],
];

const CASES = ['desktop', 'web', 'vscode'].flatMap(name =>
  Array.from({ length: 10 }, (_, i) => [name, i + 1] as [HostName, number])
);
// Two damaged values of a size, and a save has dropped the one that's compared first
CASES.push(['desktop', 121]);
it.each(CASES)('%s: the sign is where the value is damaged, seed %i', async (name, seed) => {
  lengthen(seed % 2 === 0);
  await begin(name);
  await settle();
  expect(said()).toEqual(['n1', 'n2']);
  const rng = new Rng(seed * 7919);
  // It takes most of the time
  const forgetsAt = seed % 2 ? Math.floor(rng.next() * 20) : -1;
  const steps: string[] = [];
  for (let step = 0; step < 40; step++) {
    const what = step === forgetsAt ? 'forget' : rng.pick(STEPS);
    const { id } = rng.pick(inputs());
    steps.push(`${what} ${id}`);
    const before = said().length;
    if (what === 'short') type(id, `v${++made}`);
    else if (what === 'long') type(id, `v${++made}${long}`);
    else if (what === 'edit') edit(id, 1, `edit${++made}`);
    else if (what === 'typeBack' || what === 'editBack') {
      typeBack(id, what === 'editBack');
      if (rng.next() < 0.5) {
        // Saved before anything had the time to see it
        await saveIn(name, false);
        expect([steps, damagedInFile()]).toEqual([steps, areDamaged()]);
      }
    } else if (what === 'undo' || what === 'redo') {
      applyHistory(what);
      if (said().length > before) seen.undone++;
    } else if (what === 'duplicate' && inputs().length < 8) sheetCopies.duplicate([id]);
    else if (what === 'keep') await doc.flush();
    else if (what === 'open') {
      await saveIn(name, false);
      await open(name);
    } else if (what === 'save' || what === 'saveAs') {
      if (what === 'saveAs') path = rng.pick(FILES);
      await settle();
      await saveIn(name, what === 'saveAs');
      expect([steps, damagedInFile()]).toEqual([steps, areDamaged()]);
    } else if (what === 'forget') {
      // A damaged value that no step holds any more, unless another node has it
      type(said()[0] ?? id, `v${++made}`);
      for (let i = 0; i <= HISTORY_LIMIT; i++) {
        sheet().moveNodes([{ id, x: i + 1, y: step }]);
        flushHistory();
      }
    }
    await settle();
    expect(useDocStore.getState().message).toBeNull();
    expect([steps, said()]).toEqual([steps, areDamaged()]);
    seen.signs += said().length;
  }
});

it('they came and went', () => {
  expect(seen.signs).toBeGreaterThan(200);
  expect(seen.typedBack).toBeGreaterThan(20);
  expect(seen.undone).toBeGreaterThan(10);
});
