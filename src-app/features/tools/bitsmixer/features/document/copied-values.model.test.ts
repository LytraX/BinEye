/**
 * Values of copied nodes, over random steps of the desktop: copies that share an entry, edits of one
 * of them, steps undone and forgotten, and saves between a copy and its paste. Every node reads what
 * it read before, on the sheet and in the file.
 */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import {
  createManifest,
  isEmbedded,
  serializeManifest,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { refWithPatch, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { copiedText, putCopied } from '@features/node-canvas/canvas/copied-content';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { pasteNodes } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  containerOf,
  contentWith,
  disk,
  hexOfText,
  notAllowed,
  picked,
  readValue,
  resetDesktopHost,
  runtime,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { linkedRuntime, resolveAll } from './links';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));
const mockSaid = jest.fn<undefined, [string]>();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSaid(text),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
/** Past what a source holds itself, so it's an entry */
const LONG = ' and much more'.repeat(400);
const sheet = useSheetStore.getState;
let doc: documentModule.Documents;
let made = 0;
/** The clipboard, and what the nodes on it read when they were copied */
let held = new Map<string, string>();
let clip: string[] = [];
/** Whether the browser lets the page put the values there once they are read, after the copy */
let isAllowed = true;

const clipboardData = () => ({
  setData: (type: string, text: string) => void held.set(type, text),
  getData: (type: string) => held.get(type) ?? '',
});
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise(done => setTimeout(done, 0));
  flushHistory();
};

async function begin(allowed = true): Promise<void> {
  isAllowed = allowed;
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  const chosen: DialogResult = { success: true, path: OTHER };
  Object.assign(window, { showSaveDialog: () => Promise.resolve(chosen) });
  document.execCommand = () => {
    if (!isAllowed) return false;
    held = new Map();
    const event = Object.assign(new Event('copy'), { clipboardData: clipboardData() });
    window.dispatchEvent(event);
    return true;
  };
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE, OTHER);
  mockSaid.mockClear();
  clip = [];
  doc = new documentModule.Documents();
  jest.replaceProperty(documentModule, 'documents', doc);
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
}
afterEach(() => {
  doc.retire();
  Reflect.deleteProperty(window, 'showSaveDialog');
  Reflect.deleteProperty(document, 'execCommand');
});

const inputs = () => sheet().nodes.flatMap(n => (n.kind === 'input' ? [n] : []));
const sourceOf = (id: string) => inputs().find(n => n.id === id)?.source ?? '';
const textOf = (id: string) => readValue(sourceOf(id));
const texts = () => inputs().map(({ id }) => [id, textOf(id)]);

function add(text: string): string {
  const id = sheet().addNode({ kind: 'input' }, { x: 0, y: 0 });
  setTyped(sourceOf(id), hexOfText(text), 'text');
  flushHistory();
  return id;
}
function copy(ids: readonly string[]): void {
  clip = sheet().zStack.flatMap(id => (ids.includes(id) ? (textOf(id) ?? '') : []));
  held = new Map();
  putCopied(clipboardData(), sheetCopies.copy(ids), ids.length);
}
const cut = (ids: readonly string[]) => {
  copy(ids);
  sheetCopies.remove(ids);
  flushHistory();
};
async function paste(): Promise<string[]> {
  const before = new Set(sheet().nodes.map(n => n.id));
  await pasteNodes(copiedText(clipboardData()) ?? '', () => ({ x: 50, y: 50 }));
  await settle();
  return sheet().nodes.flatMap(({ id }) => (before.has(id) ? [] : id));
}
/** An edit that is kept over the entry until a save */
function edit(id: string): void {
  const source = useSourceStore.getState().sources[sourceOf(id)];
  const { ref, value, size } = source;
  const isPlain = value && ('file' in value || 'entry' in value) && !value.patch;
  if (!isEmbedded(ref) || !isPlain) return;
  const hex = hexOfText(`edit${++made}`);
  const patch = [{ at: 0, delete: 1, hex }];
  const next = (size ?? 0) - 1 + hex.length / 2;
  useSourceStore.getState().put(ref.id, {
    ...source,
    ref: refWithPatch(ref, patch, next),
    value: valueWithPatch(value, patch),
    size: next,
  });
  flushHistory();
}
/** What the Inputs of a file read, by their ids */
function inFile(path: string): (string | null)[][] {
  const { manifest, entries } = containerOf(disk.files.get(path) ?? '');
  const { sheets, sources } = JSON.parse(manifest) as ReturnType<typeof createManifest>;
  return sheets[0].nodes.map(node => {
    const source = sources.find(s => 'source' in node && s.id === node.source);
    if (source && isEmbedded(source)) return [node.id, entries.get(source.entry) ?? null];
    return [node.id, source && 'value' in source ? String(source.value) : null];
  });
}

const STEPS = [
  ...['add', 'add', 'addShort', 'copy', 'copy', 'cut', 'paste', 'paste', 'paste', 'duplicate'],
  ...['delete', 'edit', 'edit', 'undo', 'undo', 'redo', 'keep', 'save', 'save', 'saveAs', 'open'],
  ...['elsewhere', 'elsewhere'],
];

// In every other one the clipboard has no bytes, so all is from what the document keeps
it.each(Array.from({ length: 24 }, (_, i) => i + 1))('each value stays, seed %i', async seed => {
  await begin(seed % 2 === 0);
  const rng = new Rng(seed * 7919);
  let path = FILE;
  add(`first${LONG}`);
  for (let step = 0; step < 40; step++) {
    const some = inputs().flatMap(({ id }) => (rng.next() < 0.5 ? id : []));
    const now = texts();
    const what = rng.pick(STEPS);
    const at = `step ${step}, ${what}`;
    const isAsBefore = () => expect([at, texts()]).toEqual([at, now]);
    if (what === 'add') add(`v${++made}${LONG}`);
    else if (what === 'addShort') add(`v${++made}`);
    else if (what === 'copy' && some.length) {
      copy(some);
      // Half of them pasted while the bytes are still read
      if (rng.next() < 0.5) await settle();
    } else if (what === 'cut' && some.length) {
      cut(some);
      await settle();
    } else if (what === 'paste' && clip.length) {
      await settle();
      mockSaid.mockClear();
      const ids = await paste();
      expect([at, ids.map(textOf), mockSaid.mock.calls]).toEqual([at, clip, []]);
    } else if (what === 'duplicate' && some.length) {
      const was = sheet().zStack.flatMap(id => (some.includes(id) ? textOf(id) : []));
      const count = sheet().nodes.length;
      sheetCopies.duplicate(some);
      await settle();
      const ids = sheet().nodes.slice(count);
      expect([at, ids.map(n => textOf(n.id))]).toEqual([at, was]);
    } else if (what === 'delete') {
      sheet().removeNodes(some);
      flushHistory();
    } else if (what === 'edit' && some.length) edit(some[0]);
    else if (what === 'undo' || what === 'redo') {
      applyHistory(what);
      flushHistory();
    } else if (what === 'keep') {
      await doc.flush();
      isAsBefore();
    } else if (what === 'save' || what === 'saveAs') {
      if (what === 'saveAs') path = OTHER;
      await (what === 'save' ? doc.save() : doc.saveAs());
      isAsBefore();
      expect([at, inFile(path)]).toEqual([at, now]);
      expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
    } else if (what === 'open') {
      await doc.save();
      await doc.openPath(path);
      isAsBefore();
      if (!isAllowed) clip = [];
    } else if (what === 'elsewhere' && isAllowed && some.length) {
      // One edited since it was duplicated, and both in another document
      await doc.flush();
      sheetCopies.duplicate(some);
      await settle();
      edit(some[0]);
      copy(inputs().map(({ id }) => id));
      await settle();
      await doc.openPath(path);
      const ids = await paste();
      expect([at, ids.map(textOf)]).toEqual([at, clip]);
    }
    expect([at, texts().filter(([, text]) => text === null)]).toEqual([at, []]);
  }
});

const linked = 'C:\\Cases\\in.bin';
const elsewhere = 'C:\\Else\\C.bitsmixer.bineye';

/** A File linked to a file beside the document */
async function addLinked(): Promise<string> {
  disk.files.set(linked, 'linked');
  const ref: SourceDoc = {
    id: 'link',
    kind: 'file',
    kindVersion: 1,
    mode: 'linked',
    name: 'in.bin',
    fingerprint: { size: 6 },
    path: { relative: 'in.bin', absolute: linked, platform: 'windows' },
  };
  const id = sheet().addNode({ kind: 'file' }, { x: 0, y: 0 });
  useSourceStore.getState().put(ref.id, linkedRuntime(ref));
  sheet().setSource(id, ref.id);
  await resolveAll();
  expect(useSourceStore.getState().sources.link).toMatchObject({ state: 'ready' });
  return id;
}

it('a link has the place its document gave it since, after a Save As into another folder', async () => {
  await begin();
  copy([await addLinked()]);
  Object.assign(window, { showSaveDialog: () => picked(elsewhere) });
  await doc.saveAs();
  await paste();
  const refs = Object.values(useSourceStore.getState().sources).map(({ ref }) => ref);
  const path = { relative: '../Cases/in.bin', absolute: linked };
  expect(refs).toMatchObject([{ path }, { path }]);
});

it('a link is one that its new document has to allow, by its place from there', async () => {
  await begin();
  disk.files.set(elsewhere, contentWith(serializeManifest(createManifest()), new Map()));
  approve(elsewhere);
  copy([await addLinked()]);
  await doc.openPath(elsewhere);
  notAllowed.add(linked);
  await paste();
  const [made] = Object.values(useSourceStore.getState().sources);
  expect(made).toMatchObject({
    state: 'awaiting-approval',
    value: null,
    ref: { path: { relative: '../Cases/in.bin', absolute: linked } },
  });
  expect(made.file).toBeUndefined();
});

describe('a value that only the clipboard still has', () => {
  it.each([
    ['', true],
    [', with none of its bytes there', false],
  ])('is pasted after a save that nothing else named it at%s', async (_, allowed) => {
    await begin(allowed);
    const id = add(`copied${LONG}`);
    await doc.flush();
    copy([id]);
    applyHistory('undo');
    flushHistory();
    add('another');
    await doc.save();
    const [pasted] = await paste();
    expect(textOf(pasted)).toBe(clip[0]);
    await doc.save();
    expect(inFile(FILE)).toContainEqual([pasted, clip[0]]);
  });

  it('is the edited one, once a save wrote the edit into an entry of its own', async () => {
    await begin(false);
    const id = add(`copied${LONG}`);
    await doc.flush();
    edit(id);
    copy([id]);
    const moved = add('moved');
    // So many that no step names the value without the edit any more
    for (let i = 1; i < 220; i++) {
      sheet().moveNode(moved, i * 10, 0);
      flushHistory();
    }
    await doc.save();
    const [pasted] = await paste();
    expect(textOf(pasted)).toBe(clip[0]);
    expect(clip[0]).toMatch(/^edit/);
  });

  it('is there before the document has written it', async () => {
    await begin();
    const id = add(`copied${LONG}`);
    await doc.flush();
    copy([id]);
    await settle();
    await doc.save();
    await doc.openPath(FILE);
    const [pasted] = await paste();
    isAllowed = false;
    copy([pasted]);
    const [again] = await paste();
    expect(textOf(again)).toBe(clip[0]);
    // And once in the file, for both
    const { sources } = useSourceStore.getState();
    const entries = [pasted, again].map(id => {
      const { ref } = sources[sourceOf(id)];
      return isEmbedded(ref) ? ref.entry : null;
    });
    expect(entries[1]).toBe(entries[0]);
    await doc.save();
    expect(inFile(FILE)).toContainEqual([again, clip[0]]);
  });

  it('is taken from the clipboard where the document lost it, and the paste refused without', async () => {
    await begin();
    const id = add(`copied${LONG}`);
    await doc.flush();
    copy([id]);
    await settle();
    const { homes } = doc as unknown as { homes: Map<string, string> };
    homes.clear();
    const [pasted] = await paste();
    expect(textOf(pasted)).toBe(clip[0]);
    // One whose bytes aren't read yet, so the clipboard hasn't got them
    const other = add(`other${LONG}`);
    await doc.flush();
    copy([other]);
    homes.clear();
    expect(await paste()).toEqual([]);
    expect(mockSaid.mock.calls).toEqual([
      ['The data of the copied nodes isn’t there any more, so none were pasted'],
    ]);
  });

  /** The user's save, with something done while the file is written */
  async function saveDuring(during: () => Promise<void>): Promise<void> {
    const client = await runtime.ensureClient();
    const { docSave } = client;
    const saving = jest.spyOn(client, 'docSave').mockImplementation(async (into, spec) => {
      if (String(into).startsWith('base')) await during();
      return docSave(into, spec);
    });
    await doc.save();
    saving.mockRestore();
  }

  it('pasted while a save writes, it’s there for the next one and not said to be lost', async () => {
    await begin();
    const id = add(`copied${LONG}`);
    await doc.flush();
    copy([id]);
    await settle();
    disk.files.set(OTHER, contentWith(serializeManifest(createManifest()), new Map()));
    await doc.openPath(OTHER);
    add('an edit');
    let pasted: string[] = [];
    await saveDuring(async () => void (pasted = await paste()));
    expect(pasted).toHaveLength(1);
    expect(useDocStore.getState().message).toBeNull();
    await doc.save();
    expect(inFile(OTHER)).toContainEqual([pasted[0], clip[0]]);
  });

  it('added and duplicated while a save writes, both are there for the next one', async () => {
    await begin();
    add('an edit');
    let id = '';
    await saveDuring(async () => {
      id = sheet().addNode({ kind: 'input' }, { x: 0, y: 0 });
      const picked = doc.embedBytes(sourceOf(id), 'in.bin', Buffer.from('dropped'));
      useSourceStore.getState().put(sourceOf(id), picked);
      sheetCopies.duplicate([id]);
      await settle();
    });
    const { length } = inputs();
    expect(length).toBe(3);
    expect(useDocStore.getState()).toMatchObject({ dirty: true, message: null });
    await doc.save();
    expect(inFile(FILE).filter(([, value]) => value === 'dropped')).toHaveLength(2);
  });

  it('a Report’s picture added while a save writes is in the file after the next one', async () => {
    await begin();
    const report = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
    let source = '';
    await saveDuring(async () => {
      const store = useSourceStore.getState();
      source = store.newId();
      store.put(source, doc.embedBytes(source, 'a.png', Buffer.from('picture')));
      sheet().editReport(report, { images: [{ url: 'a.png', source, size: 7 }] });
      flushHistory();
      await settle();
    });
    expect(useSourceStore.getState().sources[source].state).toBe('ready');
    expect(useDocStore.getState()).toMatchObject({ dirty: true, message: null });
    await doc.save();
    const { ref } = useSourceStore.getState().sources[source];
    const { entries } = containerOf(disk.files.get(FILE) ?? '');
    expect(entries.get(isEmbedded(ref) ? ref.entry : '')).toBe('picture');
    expect(readValue(source)).toBe('picture');
  });

  it('a save says which node it had no value for, and saves the rest', async () => {
    await begin();
    add(`lost${LONG}`);
    const kept = add('kept');
    await doc.flush();
    (doc as unknown as { homes: Map<string, string> }).homes.clear();
    await doc.save();
    expect(useDocStore.getState()).toMatchObject({
      dirty: false,
      message: {
        text: 'Input on sheet “Sheet 1” has lost its value: the file was saved without it',
      },
    });
    expect(inFile(FILE)).toContainEqual([kept, 'kept']);
    // Opened again the node says it itself, and so does a copy of it: a save has nothing to add
    await doc.openPath(FILE);
    const broken = inputs().find(n => n.id !== kept)?.id ?? '';
    sheetCopies.duplicate([broken]);
    await settle();
    expect(inputs()).toHaveLength(3);
    await doc.save();
    expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
  });
});
