/**
 * A working copy belongs to one file, not only to a document id. Every byte copy of a
 * file has the same id (it is in the manifest), and the desktop's working copies were keyed by the
 * id alone: opening a copy B deleted the unsaved changes of its original A.
 *
 * The desktop host is played here (`__bmDocFile`): its work folder names a working copy and its
 * note by the id and the file, as WorkCopies.h does (the native tests hold the real names and the
 * real paths), and moves an old-named one ("<doc id>", a note naming a file) to its file's name at
 * the first working-copy op. The engine's client is played too: a container reads and writes the
 * manifest of the file or working copy it was opened on. What's checked is the page's side: which
 * file it names to each op, so a copy's open, the restore and a remove reach only their own.
 */
import { i18n } from '@i18n';
import {
  hashChain,
  parseManifest,
  serializeManifest,
  type ChainDoc,
  type ManifestDoc,
} from '@shared/format/bitsmixer';
import { hostStorage } from '@utils/store/host-storage';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { PlaceTaken } from '@features/tools/bitsmixer/open-request';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';

void i18n;

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  linkedRuntime: jest.fn(),
  relink: jest.fn(),
  resolveAll: jest.fn(() => Promise.resolve()),
  setTrusted: jest.fn(),
  fillChosen: jest.requireActual<typeof Links>('./links').fillChosen,
  SaveFailed: jest.requireActual<typeof Links>('./links').SaveFailed,
}));
jest.mock('./vscode-host', () => ({
  VscodeHostError: class extends Error {},
  request: jest.fn(),
  onAsk: jest.fn(),
}));
jest.mock('./web-storage', () => ({ getHandle: jest.fn() }));

// ---- the host's work folder and the user's files ----------------------------------------------

interface Note {
  doc?: string;
  name: string;
  path?: string;
}
const disk = {
  /** The user's files: path -> manifest */
  files: new Map<string, string>(),
  /** The working copies: name -> manifest ("" while nothing was written) */
  work: new Map<string, string>(),
  notes: new Map<string, Note>(),
};
/** Every op the page sent the host, in order */
const ops: Record<string, unknown>[] = [];
let adopted = false;
/**
 * Files another BinEye instance has open for writing, and the words its refusal
 * has: Windows' sharing violation, or the POSIX host's flock
 */
const busy = new Map<string, string>();
/** Files that can't be written, and the code the host refuses them with */
const refused = new Map<string, string>();
/** Files the host could only open for reading */
const readOnly = new Set<string>();
/** Paths on a full disk: they open, and nothing fits in them */
const full = new Set<string>();
const writes = jest.fn();
/** One call of the host or the engine can fail: the `at`th from `made` on */
const calls = { made: 0, at: 0 };
function mayFail(): void {
  if (++calls.made === calls.at) throw new Error('this one fails');
}

/** WorkCopies.h's name, with the path itself for its hash (paths here are plain) */
const nameOf = (doc: string, path: string) => (path ? `${doc}-${path.toLowerCase()}` : doc);

/** Files the engine holds: id -> a user's file or a working copy */
const handles = new Map<string, { path?: string; work?: string }>();
/** The files of saves under way, each beside the one it replaces */
const staged = new Map<string, { path: string; replaces: string }>();
let nextHandle = 1;
const handle = (h: { path?: string; work?: string }) => {
  // A file that is open is given again
  for (const [id, { path, work }] of handles) if (path === h.path && work === h.work) return id;
  const id = `d${nextHandle++}`;
  handles.set(id, h);
  return id;
};
const refuse = (code: string) => ({ ok: false, error: { code, message: code } });

function adoptOld(): void {
  if (adopted) return;
  adopted = true;
  for (const [name, note] of [...disk.notes]) {
    if (note.doc || !note.path) continue;
    const to = nameOf(name, note.path);
    if (disk.notes.has(to) || disk.work.has(to)) continue;
    const w = disk.work.get(name);
    if (w !== undefined) {
      disk.work.delete(name);
      disk.work.set(to, w);
    }
    disk.notes.delete(name);
    disk.notes.set(to, { ...note, doc: name });
  }
}

function hostDocFile(req: Record<string, unknown>): Record<string, unknown> {
  ops.push(req);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const doc = str(req.doc);
  const docPath = str(req.docPath);
  switch (req.op) {
    case 'close':
      handles.delete(str(req.file));
      return { ok: true };
    case 'sameFile': {
      const open = handles.get(str(req.file))?.path;
      return { ok: true, same: open?.toLowerCase() === str(req.path).toLowerCase() };
    }
    case 'page':
    case 'approvalsCopy':
    case 'savePrune':
      return { ok: true };
    // A save's file goes in the place of the chosen one, or it's removed
    case 'saveCommit':
    case 'saveAbort': {
      const { path = '', replaces } = staged.get(str(req.file)) ?? {};
      if (!replaces) return refuse('not-approved');
      staged.delete(str(req.file));
      handles.delete(str(req.file));
      if (req.op === 'saveCommit') disk.files.set(replaces, disk.files.get(path) ?? '');
      disk.files.delete(path);
      return { ok: true };
    }
    case 'open': {
      const path = String(req.path);
      if (req.target === 'save') {
        if (busy.has(path)) return refuse('save-file-open');
        if (refused.has(path)) return refuse(refused.get(path) as string);
        const replaces = disk.files.has(path);
        const beside = `${path}.part`;
        disk.files.set(beside, '');
        const file = handle({ path: beside });
        staged.set(file, { path: beside, replaces: path });
        return { ok: true, file, size: 0, writable: true, path: beside, staged: true, replaces };
      }
      if (busy.has(path))
        return { ok: false, error: { code: 'open-failed', message: busy.get(path) } };
      if (!disk.files.has(path)) return refuse('open-failed');
      return { ok: true, file: handle({ path }), size: 1, writable: true, path };
    }
  }
  adoptOld();
  switch (req.op) {
    case 'work': {
      const name = nameOf(doc, docPath);
      if (busy.has(name))
        return { ok: false, error: { code: 'open-failed', message: busy.get(name) } };
      if (!req.create && !disk.work.has(name)) return refuse('not-found');
      if (req.create) disk.work.set(name, '');
      return { ok: true, file: handle({ work: name }), size: 1, writable: true };
    }
    case 'workMeta': {
      const meta = req.meta as Note;
      disk.notes.set(nameOf(doc, meta.path ?? ''), { doc, ...meta });
      return { ok: true };
    }
    case 'workRemove': {
      const name = nameOf(doc, docPath);
      disk.work.delete(name);
      if (!req.keepMeta) disk.notes.delete(name);
      return { ok: true };
    }
    case 'workMove': {
      const from = nameOf(doc, docPath);
      const to = nameOf(doc, str(req.to));
      if (disk.work.has(to)) return refuse('failed');
      const w = disk.work.get(from);
      if (w !== undefined) {
        disk.work.delete(from);
        disk.work.set(to, w);
      }
      return { ok: true };
    }
    case 'base': {
      const note = disk.notes.get(nameOf(doc, docPath));
      if (!docPath || !note?.path || !disk.files.has(note.path)) return refuse('not-found');
      if (busy.has(note.path))
        return { ok: false, error: { code: 'open-failed', message: busy.get(note.path) } };
      return {
        ok: true,
        file: handle({ path: note.path }),
        size: 1,
        writable: !readOnly.has(note.path),
        path: note.path,
      };
    }
  }
  return refuse('bad-command');
}
(globalThis as unknown as { __bmDocFile: unknown }).__bmDocFile = async (
  req: Record<string, unknown>
) => {
  mayFail();
  return Promise.resolve(hostDocFile(req));
};

// ---- the engine: containers over those files ---------------------------------------------------

const containers = new Map<string, string>(); // container -> file id
const target = (file: string) => handles.get(file) ?? {};
const readOf = (file: string) => {
  const t = target(file);
  return t.path !== undefined ? disk.files.get(t.path) : disk.work.get(t.work ?? '');
};
const writeOf = (file: string, manifest: string) => {
  const t = target(file);
  if (t.path !== undefined) disk.files.set(t.path, manifest);
  else disk.work.set(t.work ?? '', manifest);
};
const failing = (client: Record<string, (...args: never[]) => unknown>) =>
  Object.fromEntries(
    Object.entries(client).map(([name, call]) => [
      name,
      (...args: never[]) =>
        Promise.resolve().then(() => {
          mayFail();
          return call(...args);
        }),
    ])
  );
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve(
        failing({
          docOpen: (doc: string, file: string) => {
            const m = readOf(file);
            if (!m) return Promise.reject(new BmError('document', 'empty', { reason: 'notZip' }));
            containers.set(doc, file);
            return Promise.resolve({ manifest: m, entries: [], truncated: false, fileSize: 1 });
          },
          docCreate: (doc: string, file: string) => {
            containers.set(doc, file);
            return Promise.resolve();
          },
          docSave: (doc: string, spec: { manifest: string }) => {
            writes(doc);
            writeOf(containers.get(doc) ?? '', spec.manifest);
            return Promise.resolve({ written: 1, fileSize: 1, entries: [], dead: 0 });
          },
          docCompact: (_from: string, into: string, file: string, spec: { manifest: string }) => {
            if (full.has((target(file).path ?? '').replace('.part', '')))
              return Promise.reject(new BmError('document', 'no room', { reason: 'diskFull' }));
            containers.set(into, file);
            writeOf(file, spec.manifest);
            return Promise.resolve({ written: 1, fileSize: 1, entries: [] });
          },
          docInfo: () => Promise.resolve({ entries: [] }),
          docClose: (doc: string) => {
            containers.delete(doc);
            return Promise.resolve();
          },
          closeFile: (file: string) => Promise.resolve(void handles.delete(file)),
        })
      ),
  },
}));

import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { docErrorText } from './document-errors';
import { relink } from './links';
import type * as Links from './links';
import { Documents, documents } from './document';
import './open';
import { startAgentConnection } from '@features/agents/agent-connection';
import { openDocuments, tellsOpening } from '@features/agents/open-documents';
import { useStartStore } from '@ui/start-loader/start-status';
import { loadMarked, onLoadMark, resetLoadMarks } from '@utils/load-marks';
import { BM_SESSION_KEY, bmSessionHasDocument, readBmSession } from './session-record';

const DOC_ID = 'doc-0123456789abcdef0123456789abcdef';
const A = 'C:\\Cases\\A.bitsmixer.bineye';
const B = 'C:\\Cases\\B.bitsmixer.bineye'; // a byte copy of A: the same id
const C = 'C:\\Cases\\C.bitsmixer.bineye';
const VIEW_KEY = 'bineye.bitsmixer.sessionView';

/** A manifest of one sheet with one typed Input */
function withInput(text: string): string {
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
          nodes: [{ id: 'n1', type: 'input', x: 0, y: 0, source: 'src-1' }],
          edges: [],
        },
      ],
      sources: [
        { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: text },
      ],
    })
  );
  if (!m.success) throw new Error(`fixture: ${JSON.stringify(m.error)}`);
  return serializeManifest(m.manifest);
}

/** What the sheet shows: its Input's text */
function shown(): string | null {
  const n = useSheetStore.getState().nodes.find(x => x.kind === 'input') as
    | { source?: string }
    | undefined;
  const ref = n?.source ? useSourceStore.getState().sources[n.source]?.ref : undefined;
  return ref && 'value' in ref ? String(ref.value) : null;
}

const work = (path: string) => disk.work.get(nameOf(DOC_ID, path));
const textOf = (manifest: string | undefined) => {
  const m = manifest ? parseManifest(manifest) : null;
  return m?.success ? (m.manifest.sources[0] as { value?: string }).value : undefined;
};
const removes = () => ops.filter(o => o.op === 'workRemove').map(o => o.docPath);

/** A's file saved ("A saved"), then edited: "A unsaved work" in A's working copy; B a copy of A */
function aWithUnsavedWork(): void {
  disk.files.set(A, withInput('A saved'));
  disk.files.set(B, withInput('A saved'));
  disk.files.set(C, withInput('A saved'));
  disk.work.set(nameOf(DOC_ID, A), withInput('A unsaved work'));
  disk.notes.set(nameOf(DOC_ID, A), { doc: DOC_ID, name: 'A.bitsmixer.bineye', path: A });
}

/** The session's record, as the app wrote it; a file's session has its note (written at its open) */
function session(path: string | null, dirty: boolean): void {
  if (path && !disk.notes.has(nameOf(DOC_ID, path)))
    disk.notes.set(nameOf(DOC_ID, path), { doc: DOC_ID, name: 'x', path });
  hostStorage.setItem(
    BM_SESSION_KEY,
    JSON.stringify({ docId: DOC_ID, name: 'x', path, dirty, work: dirty })
  );
}

async function started(): Promise<Documents> {
  const d = new Documents();
  await (d as unknown as { restore(): Promise<void> }).restore();
  return d;
}

function clean(): void {
  disk.files.clear();
  disk.work.clear();
  disk.notes.clear();
  ops.length = 0;
  writes.mockClear();
  handles.clear();
  staged.clear();
  containers.clear();
  Object.assign(calls, { made: 0, at: 0 });
  adopted = false;
  busy.clear();
  refused.clear();
  full.clear();
  readOnly.clear();
  hostStorage.removeItem(BM_SESSION_KEY);
  hostStorage.removeItem(VIEW_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
}
beforeEach(clean);

describe('settled viewport writes', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('writes a burst of view changes once and keeps the unsaved and view flags', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();

    useSheetStore.getState().setViewport({ x: 100, y: 40, zoom: 1 });
    d.viewChanged();
    await jest.advanceTimersByTimeAsync(800);
    useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
    d.viewChanged();
    await jest.advanceTimersByTimeAsync(999);
    expect(writes).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);

    expect(writes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(work(A) ?? '{}').sheets[0]).toMatchObject({
      pan: { x: 320, y: 140 },
      zoom: 1.5,
    });
    expect(useDocStore.getState()).toMatchObject({ dirty: true, viewChanged: true });

    await d.save();
    expect(JSON.parse(disk.files.get(A) ?? '{}').sheets[0]).toMatchObject({
      pan: { x: 320, y: 140 },
      zoom: 1.5,
    });
  });

  it('keeps a clean document’s view without writing the file or creating a working copy', async () => {
    disk.files.set(A, withInput('A saved'));
    session(A, false);
    const d = await started();

    useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
    d.viewChanged();
    await jest.advanceTimersByTimeAsync(1000);

    expect(writes).not.toHaveBeenCalled();
    expect(work(A)).toBeUndefined();
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: true });
    expect(hostStorage.getItem(VIEW_KEY)).not.toBeNull();

    await started();
    expect(useSheetStore.getState().viewport).toEqual({ x: 320, y: 140, zoom: 1.5 });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: true });
  });

  it('writes one clean view record for a burst and skips an identical view', async () => {
    disk.files.set(A, withInput('A saved'));
    session(A, false);
    const d = await started();
    const set = jest.spyOn(hostStorage, 'setItem');
    const records = () => set.mock.calls.filter(([key]) => key === VIEW_KEY);
    try {
      useSheetStore.getState().setViewport({ x: 100, y: 40, zoom: 1 });
      d.viewChanged();
      await jest.advanceTimersByTimeAsync(800);
      useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
      d.viewChanged();
      await jest.advanceTimersByTimeAsync(999);
      expect(records()).toHaveLength(0);
      await jest.advanceTimersByTimeAsync(1);
      expect(records()).toHaveLength(1);

      d.viewChanged();
      await jest.advanceTimersByTimeAsync(1000);
      expect(records()).toHaveLength(1);
    } finally {
      set.mockRestore();
    }
  });

  it('drops the kept view if the same file was edited elsewhere', async () => {
    await cleanWithKeptView();
    disk.files.set(A, withInput('A externally edited'));

    await started();
    expect(hostStorage.getItem(VIEW_KEY)).toBeNull();
    expect(shown()).toBe('A externally edited');
    expect(useSheetStore.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: false });
  });

  it('keeps the session view when the command line names the file just restored', async () => {
    await cleanWithKeptView();
    const d = await started();
    await d.openPath(A, false, true);

    expect(useSheetStore.getState().viewport).toEqual({ x: 320, y: 140, zoom: 1.5 });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: true });
  });

  it('keeps the active tab and the separate sheet and chain viewports', async () => {
    const manifest = JSON.parse(withInput('A saved')) as ManifestDoc;
    manifest.sheets.push({ ...manifest.sheets[0], id: 'sheet-2', nodes: [] });
    const wire = {
      id: `ch-${'a'.repeat(32)}`,
      defVersion: 1,
      hash: '',
      history: [],
      card: { name: 'Pass' },
      inputs: [{ port: 'i1', node: 'c1' }],
      outputs: [{ port: 'o1', node: 'c2' }],
      params: [],
      pair: null,
      sheet: {
        nodes: [
          {
            id: 'c1',
            type: 'chainInput',
            port: 'i1',
            name: 'In',
            order: 0,
            valueType: 'bytes',
            x: 0,
            y: 0,
          },
          {
            id: 'c2',
            type: 'chainOutput',
            port: 'o1',
            name: 'Out',
            order: 0,
            valueType: 'bytes',
            x: 400,
            y: 0,
          },
        ],
        edges: [{ from: { node: 'c1', port: 'out' }, to: { node: 'c2', port: 'in' } }],
      },
      sources: [],
      view: { zoom: 1, pan: { x: 0, y: 0 } },
    } as ChainDoc;
    manifest.chains = [{ ...wire, hash: hashChain(wire) }];
    disk.files.set(A, serializeManifest(manifest));
    session(A, false);
    const d = await started();
    const [chain] = useChainsStore.getState().versions;
    const chainView = { zoom: 2, pan: { x: 50, y: -70 } };
    useChainsStore.getState().setVersions({ versions: [{ ...chain, view: chainView }], bases: {} });
    useSheetStore.getState().setViewport({ x: 100, y: 40, zoom: 1 });
    useSheetsStore.getState().select('sheet-2');
    useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
    d.viewChanged();
    await jest.advanceTimersByTimeAsync(1000);

    // Unknown ids in a record have no influence on the opened document.
    const kept = JSON.parse(hostStorage.getItem(VIEW_KEY) ?? '{}');
    kept.sheets['missing'] = { x: 20, y: 20, zoom: 3 };
    hostStorage.setItem(VIEW_KEY, JSON.stringify(kept));
    const restored = await started();
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
    expect(useSheetsStore.getState().held['sheet-1'].viewport).toEqual({ x: 100, y: 40, zoom: 1 });
    expect(useSheetStore.getState().viewport).toEqual({ x: 320, y: 140, zoom: 1.5 });
    expect(useChainsStore.getState().versions[0].view).toEqual(chainView);
    await restored.save();
    expect(JSON.parse(disk.files.get(A) ?? '{}').chains[0].view).toEqual(chainView);
  });

  it('drops the kept view when the session names another copy of the file', async () => {
    await cleanWithKeptView();
    disk.files.set(B, withInput('A saved'));
    session(B, false);

    await started();
    expect(hostStorage.getItem(VIEW_KEY)).toBeNull();
    expect(useSheetStore.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('ignores a malformed view record', async () => {
    await cleanWithKeptView();
    hostStorage.setItem(VIEW_KEY, '{"activeSheet":42}');

    await started();
    expect(hostStorage.getItem(VIEW_KEY)).toBeNull();
    expect(useSheetStore.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('drops the view after Save and writes the kept view into the file', async () => {
    await cleanWithKeptView();
    const d = await started();
    await d.save();

    expect(hostStorage.getItem(VIEW_KEY)).toBeNull();
    expect(JSON.parse(disk.files.get(A) ?? '{}').sheets[0]).toMatchObject({
      pan: { x: 320, y: 140 },
      zoom: 1.5,
    });
  });

  it.each(['New', 'Open'] as const)('drops the view on %s', async action => {
    const d = await cleanWithKeptView();
    if (action === 'New') await d.newDocument();
    else await d.openPath(A, true);

    expect(hostStorage.getItem(VIEW_KEY)).toBeNull();
    expect(useSheetStore.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

async function cleanWithKeptView(): Promise<Documents> {
  disk.files.set(A, withInput('A saved'));
  session(A, false);
  const d = await started();
  useSheetStore.getState().setViewport({ x: 320, y: 140, zoom: 1.5 });
  d.viewChanged();
  await jest.advanceTimersByTimeAsync(1000);
  expect(hostStorage.getItem(VIEW_KEY)).not.toBeNull();
  return d;
}

describe("a copy of a file never touches the original's working copy", () => {
  it('copy B opened beside A, unsaved: A keeps its working copy, and shows it again', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    expect(shown()).toBe('A unsaved work');
    // Another instance (or this one after a restart) opens B: no question about A here
    session(B, false);
    const d2 = await started();
    expect(useDocStore.getState().path).toBe(B);
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState().dirty).toBe(false);
    await d2.openPath(B);
    expect(shown()).toBe('A saved');
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(removes()).not.toContain(A);
    // A opened again: its changes are there
    await d2.openPath(A, true);
    expect(useDocStore.getState().path).toBe(A);
    expect(shown()).toBe('A unsaved work');
    expect(useDocStore.getState().dirty).toBe(true);
    void d;
  });

  it("the toolbar's Open of B from A (asked: Discard) removes A's own working copy, never B's name", async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    expect(shown()).toBe('A unsaved work');
    await d.openPath(B, true);
    expect(shown()).toBe('A saved');
    // The user discarded A's changes: A's working copy goes, by A's name
    expect(work(A)).toBeUndefined();
    expect(removes()).toEqual([A]);
  });

  it('a file handed over (no question) keeps the open document’s working copy', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    await d.openPath(C);
    expect(useDocStore.getState().path).toBe(C);
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(removes()).toEqual([]);
    await d.openPath(A, true);
    expect(shown()).toBe('A unsaved work');
  });
});

describe('the open document’s own file opened again', () => {
  const edit = async (d: Documents, value: string) => {
    const source = useSourceStore.getState().sources['src-1'];
    const ref = { ...source.ref, value } as typeof source.ref;
    useSourceStore.getState().put('src-1', { ...source, ref });
    d.changed();
    await d.flush();
  };
  let warn: jest.SpyInstance;
  beforeEach(() => (warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)));
  afterEach(() => warn.mockRestore());

  it('from the toolbar: the file’s contents, its changes discarded', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    await d.openPath(A, true);
    expect(shown()).toBe('A saved');
    expect(work(A)).toBeUndefined();
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: false, message: null });
    await edit(d, 'A again');
    expect(textOf(work(A))).toBe('A again');
    await d.save();
    expect(textOf(disk.files.get(A))).toBe('A again');
  });

  it('handed over: its changes stay', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    await d.openPath(A);
    expect(shown()).toBe('A unsaved work');
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true, busy: null });
    await edit(d, 'A more');
    expect(textOf(work(A))).toBe('A more');
    await d.save();
    expect(textOf(disk.files.get(A))).toBe('A more');
  });

  it.each([
    ['its own file', A, true],
    ['its own file, handed over', A, false],
    ['another file', C, true],
    ['another file, handed over', C, false],
    ['a new document', '', true],
  ])('%s: whichever step fails, what is shown can be saved', async (_, path, asked) => {
    const run = async (at: number) => {
      for (const map of [disk.files, disk.work, disk.notes, handles, containers]) map.clear();
      Object.assign(calls, { made: 0, at: 0 });
      aWithUnsavedWork();
      session(A, true);
      const d = await started();
      Object.assign(calls, { made: 0, at });
      const failed = await (path ? d.openPath(path, asked) : d.newDocument()).then(
        () => false,
        () => true
      );
      const { made } = calls;
      Object.assign(calls, { made: 0, at: 0 });
      if (failed) {
        expect(shown()).toBe('A unsaved work');
        expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true, busy: null });
      }
      const now = useDocStore.getState().path;
      expect(now).toBe(failed ? A : path || null);
      if (now) {
        await edit(d, 'typed after');
        expect(textOf(work(now))).toBe('typed after');
        await d.save();
        expect(textOf(disk.files.get(now))).toBe('typed after');
        expect(useDocStore.getState()).toMatchObject({ dirty: false, busy: null });
      }
      // Left without a question, its changes are there at its next open
      if (now === C && !asked) expect(textOf(work(A))).toBe('A unsaved work');
      return { failed, made };
    };
    const { failed, made } = await run(0);
    expect(failed).toBe(false);
    let refused = 0;
    for (let at = 1; at <= made; at++) if ((await run(at)).failed) refused++;
    expect(refused).toBeGreaterThan(path ? 1 : -1);
  });
});

describe('the restore picks the working copy of the session’s file', () => {
  it('a session naming B never opens A’s working copy', async () => {
    aWithUnsavedWork();
    session(B, false);
    await started();
    expect(useDocStore.getState().path).toBe(B);
    expect(shown()).toBe('A saved');
    expect(ops.find(o => o.op === 'work')).toMatchObject({ doc: DOC_ID, docPath: B });
    expect(ops.find(o => o.op === 'base')).toMatchObject({ doc: DOC_ID, docPath: B });
  });

  it('a session naming A opens A’s', async () => {
    aWithUnsavedWork();
    session(A, true);
    await started();
    expect(useDocStore.getState().path).toBe(A);
    expect(shown()).toBe('A unsaved work');
    expect(useDocStore.getState().dirty).toBe(true);
  });

  it('B’s own working copy and A’s, side by side: each restore shows its own', async () => {
    aWithUnsavedWork();
    disk.work.set(nameOf(DOC_ID, B), withInput('B unsaved work'));
    disk.notes.set(nameOf(DOC_ID, B), { doc: DOC_ID, name: 'B.bitsmixer.bineye', path: B });
    session(B, true);
    await started();
    expect(shown()).toBe('B unsaved work');
    session(A, true);
    await started();
    expect(shown()).toBe('A unsaved work');
  });
});

describe('a working copy with an old name (an older build’s) is its note’s file’s', () => {
  it('adopted by A (its note’s file), never by B', async () => {
    disk.files.set(A, withInput('A saved'));
    disk.files.set(B, withInput('A saved'));
    // An old build's: "<doc id>" for the working copy and the note, the note naming A
    disk.work.set(DOC_ID, withInput('A unsaved work'));
    disk.notes.set(DOC_ID, { name: 'A.bitsmixer.bineye', path: A });
    session(B, false);
    await started();
    expect(shown()).toBe('A saved');
    expect(disk.work.has(DOC_ID)).toBe(false);
    expect(work(A)).toBe(withInput('A unsaved work'));
    session(A, true);
    await started();
    expect(shown()).toBe('A unsaved work');
  });

  it('a note with no file stays the id’s: an untitled document’s session finds it', async () => {
    disk.work.set(DOC_ID, withInput('untitled work'));
    disk.notes.set(DOC_ID, { name: 'Untitled.bitsmixer.bineye' });
    session(null, true);
    await started();
    expect(shown()).toBe('untitled work');
    expect(ops.find(o => o.op === 'work')).toMatchObject({ docPath: '' });
  });
});

describe('Save As: the working copy follows the new file', () => {
  it('the old file’s working copy goes, by its own name; the new file has the note', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    (globalThis as unknown as { showSaveDialog: unknown }).showSaveDialog = () =>
      Promise.resolve({ success: true, path: C });
    await d.saveAs();
    expect(useDocStore.getState().path).toBe(C);
    expect(textOf(disk.files.get(C))).toBe('A unsaved work');
    expect(work(A)).toBeUndefined();
    expect(removes()).toEqual([A]);
    // A's note stays (it names A); C's names C
    expect(disk.notes.get(nameOf(DOC_ID, A))?.path).toBe(A);
    expect(disk.notes.get(nameOf(DOC_ID, C))).toMatchObject({ doc: DOC_ID, path: C });
    // The id is kept (step 4: no re-id)
    expect(parseManifest(disk.files.get(C) ?? '').success && d.docId).toBe(DOC_ID);
  });

  const saveAsTo = async (d: Documents, path: string) => {
    (globalThis as unknown as { showSaveDialog: unknown }).showSaveDialog = () =>
      Promise.resolve({ success: true, path });
    await d.saveAs();
  };

  it.each([
    ['its name', A],
    ['its name in other letters', A.toLowerCase()],
  ])('the document’s own file, by %s, is saved', async (_, path) => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    await saveAsTo(d, path);
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: false, message: null });
    expect(textOf(disk.files.get(A))).toBe('A unsaved work');
    expect(work(A)).toBeUndefined();
    expect(ops.some(o => o.op === 'open' && o.create)).toBe(false);
  });

  it('a file another window has open is refused, and nothing changes', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    busy.set(C, 'open: Resource busy (another BinEye has it open)');
    await expect(saveAsTo(d, C)).rejects.toMatchObject({ reason: 'save-file-open' });
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true });
    expect(textOf(disk.files.get(C))).toBe('A saved');
  });

  describe('that can’t be written says why, and nothing changes', () => {
    const NEW = 'C:\\Shut\\New.bitsmixer.bineye';
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      aWithUnsavedWork();
      session(A, true);
    });
    afterEach(() => warn.mockRestore());

    const refusal = (d: Documents, path: string) =>
      saveAsTo(d, path).then(
        () => 'saved',
        (error: unknown) => docErrorText(error)
      );

    it.each([
      ['folder-read-only', 'This folder is read-only'],
      ['file-read-only', 'This file is read-only'],
      ['disk-full', 'The disk is full'],
    ])('%s', async (code, words) => {
      const d = await started();
      refused.set(NEW, code);
      expect(await refusal(d, NEW)).toBe(words);
      expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true, busy: null });
      expect(textOf(work(A))).toBe('A unsaved work');
      refused.clear();
      expect(await refusal(d, NEW)).toBe('saved');
      expect(useDocStore.getState()).toMatchObject({ path: NEW, dirty: false });
    });

    it('a disk that fills while it’s written: the unfinished file goes', async () => {
      const d = await started();
      full.add(NEW);
      jest.mocked(relink).mockImplementationOnce(() => {
        const [id, source] = Object.entries(useSourceStore.getState().sources)[0];
        useSourceStore
          .getState()
          .patch(id, { ref: { ...source.ref, value: 'as seen from the new folder' } as never });
      });
      expect(await refusal(d, NEW)).toBe('The disk is full');
      expect(disk.files.has(NEW)).toBe(false);
      expect(shown()).toBe('A unsaved work');
      expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true, busy: null });
      full.clear();
      expect(await refusal(d, NEW)).toBe('saved');
      expect(textOf(disk.files.get(NEW))).toBe('A unsaved work');
    });

    it('whichever step fails, a file that was there is whole, and it can be saved again', async () => {
      const run = async (at: number) => {
        clean();
        aWithUnsavedWork();
        session(A, true);
        const d = await started();
        Object.assign(calls, { made: 0, at });
        const words = await refusal(d, C);
        const { made } = calls;
        Object.assign(calls, { made: 0, at: 0 });
        const { path } = useDocStore.getState();
        expect(textOf(disk.files.get(C))).toMatch(words === 'saved' ? 'A unsaved work' : /./);
        expect(shown()).toBe('A unsaved work');
        expect([...disk.files.keys()].filter(name => name.endsWith('.part'))).toEqual([]);
        await d.saveTo(null);
        expect(textOf(disk.files.get(path ?? ''))).toBe('A unsaved work');
        expect(await refusal(d, path === C ? A : C)).toBe('saved');
        expect(useDocStore.getState()).toMatchObject({ dirty: false, busy: null });
        return { made, words };
      };
      const { made, words } = await run(0);
      expect(words).toBe('saved');
      let failed = 0;
      for (let at = 1; at <= made; at++) if ((await run(at)).words !== 'saved') failed++;
      expect(failed).toBeGreaterThan(3);
    });

    it('its own file, opened read-only: it isn’t emptied', async () => {
      readOnly.add(A);
      const d = await started();
      expect(await refusal(d, A)).toBe('This file is read-only');
      expect(ops.some(o => o.op === 'open' && o.create)).toBe(false);
      expect(textOf(disk.files.get(A))).toBe('A saved');
    });
  });
});

export type { ManifestDoc };

describe('a new document in the place of the open one', () => {
  const record = () => readBmSession(hostStorage);

  it('the file didn’t reopen, its edits discarded: the record and the working copy go', async () => {
    aWithUnsavedWork();
    disk.files.delete(A);
    session(A, true);
    const d = await started();
    expect(useDocStore.getState().reopen?.hasWork).toBe(true);
    expect(d.unsavedChanges()).toBe(true);
    await d.newDocument();
    expect(work(A)).toBeUndefined();
    expect(useDocStore.getState().reopen).toBeNull();
    expect(bmSessionHasDocument(record())).toBe(false);
    await started();
    expect(useDocStore.getState()).toMatchObject({ reopen: null, path: null, dirty: false });
  });

  it('the file didn’t reopen, and a working copy nobody could read: it’s kept', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    aWithUnsavedWork();
    disk.files.delete(A);
    disk.work.set(nameOf(DOC_ID, A), '');
    session(A, true);
    const d = await started();
    expect(useDocStore.getState().reopen?.hasWork).toBe(false);
    expect(d.unsavedChanges()).toBe(false);
    await d.newDocument();
    expect(work(A)).toBe('');
    expect(bmSessionHasDocument(record())).toBe(false);
    expect(warn.mock.calls).toEqual([['bitsmixer: the working copy', expect.any(Error)]]);
    warn.mockRestore();
  });

  it('a save under way is written whole first', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    const saved = d.save();
    let settled = false;
    const wait = d.settled().then(() => (settled = true));
    const gone = d.newDocument();
    expect(settled).toBe(false);
    await wait;
    await saved;
    await gone;
    expect(textOf(disk.files.get(A))).toBe('A unsaved work');
    expect(bmSessionHasDocument(record())).toBe(false);
    expect(useDocStore.getState().path).toBeNull();
  });
});

describe('a second instance whose session another one has open', () => {
  it.each([
    ['Windows', 'CreateFile failed (32)'],
    ['POSIX', 'open: Resource busy (another BinEye has it open)'],
  ])('%s: a new sheet, said once, never the first’s working copy', async (_os, words) => {
    aWithUnsavedWork();
    session(A, true);
    busy.set(nameOf(DOC_ID, A), words);
    busy.set(A, words);
    await started();
    expect(useDocStore.getState().docId).not.toBe(DOC_ID);
    expect(useDocStore.getState().path).toBeNull();
    expect(shown()).toBeNull();
    expect(useDocStore.getState().message?.text).toBe(
      'The last document is open in another BinEye window'
    );
    // The session's record stays the first's, and nothing of A's is written or removed
    expect(JSON.parse(hostStorage.getItem(BM_SESSION_KEY) ?? '{}').path).toBe(A);
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(ops.some(o => o.op === 'workRemove' || (o.op === 'work' && o.create))).toBe(false);
  });

  // Only the document file held (no working copy): on Windows any program may hold it
  it.each([
    [
      'Windows',
      'CreateFile failed (32)',
      'The last document is open in another BinEye window or another program',
    ],
    [
      'Windows, a lock violation',
      'CreateFile failed (33)',
      'The last document is open in another BinEye window or another program',
    ],
    [
      'POSIX',
      'open: Resource busy (another BinEye has it open)',
      'The last document is open in another BinEye window',
    ],
  ])(
    '%s: its file held, no working copy: a new sheet, in its own words',
    async (_os, refusal, words) => {
      disk.files.set(A, withInput('A saved'));
      session(A, false);
      busy.set(A, refusal);
      await started();
      expect(useDocStore.getState().reopen).toBeNull();
      expect(useDocStore.getState().path).toBeNull();
      expect(useDocStore.getState().message?.text).toBe(words);
    }
  );

  // The working copy is refused first (BinEye's own file, in its app data): BinEye's words
  it('Windows: the working copy and the file held: the working copy’s words', async () => {
    aWithUnsavedWork();
    session(A, true);
    busy.set(nameOf(DOC_ID, A), 'CreateFile failed (32)');
    busy.set(A, 'CreateFile failed (32)');
    await started();
    expect(useDocStore.getState().message?.text).toBe(
      'The last document is open in another BinEye window'
    );
  });
});

describe('an Open refused because the file is held', () => {
  it.each([
    [
      'Windows',
      'CreateFile failed (32)',
      'This document is open in another BinEye window or another program',
    ],
    [
      'POSIX',
      'open: Resource busy (another BinEye has it open)',
      'This document is open in another BinEye window',
    ],
  ])('%s: the document file itself', async (_os, refusal, words) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    disk.files.set(A, withInput('A saved'));
    disk.files.set(B, withInput('B saved'));
    session(A, false);
    const d = await started();
    busy.set(B, refusal);
    // The toolbar's Open shows its refusal in words (doc-bar.tsx)
    const text = await d.openPath(B, true).then(
      () => null,
      (error: unknown) => docErrorText(error)
    );
    expect(text).toBe(words);
    // The open document stays
    expect(useDocStore.getState().path).toBe(A);
    expect(warn.mock.calls).toEqual([['bitsmixer: the document', expect.any(Error)]]);
    warn.mockRestore();
  });

  it('a file whose place another document took meanwhile leaves that one', async () => {
    disk.files.set(A, withInput('A saved'));
    disk.files.set(B, withInput('B saved'));
    session(A, false);
    const d = await started();
    await expect(d.openPath(B, false, false, () => false)).rejects.toBeInstanceOf(PlaceTaken);
    expect(useDocStore.getState()).toMatchObject({ path: A, busy: null });
    expect(shown()).toBe('A saved');
    await d.openPath(B, true);
    expect(shown()).toBe('B saved');
  });

  it.each([
    ['Windows', 'CreateFile failed (32)'],
    ['POSIX', 'open: Resource busy (another BinEye has it open)'],
  ])('%s: only its working copy held: BinEye’s words, the file shown', async (_os, refusal) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    aWithUnsavedWork();
    session(C, false);
    const d = await started();
    busy.set(nameOf(DOC_ID, A), refusal);
    await d.openPath(A, true);
    expect(useDocStore.getState().path).toBe(A);
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState().message?.text).toBe(
      'This document is open in another BinEye window'
    );
    expect(warn.mock.calls).toEqual([
      ['bitsmixer: the working copy of the file', expect.any(Error)],
    ]);
    warn.mockRestore();
  });
});

// Last: the app's own document starts, and listens to the stores from then on
describe('what the agents’ host is told', () => {
  const told: string[][] = [];
  const last = async () => {
    await new Promise(resolve => setTimeout(resolve));
    return told[told.length - 1];
  };

  it('follows the session’s document through its restore, and a reopen that fails', async () => {
    Object.assign(window, {
      bineye: {},
      agentsReady: () => Promise.resolve({ success: true, agents: [], questions: [] }),
      agentsFiles: (paths: string[]) => {
        told.push(paths);
        return Promise.resolve({ success: true });
      },
    });
    resetLoadMarks();
    useStartStore.setState({ tool: 'bitsmixer' });
    disk.files.set(A, withInput('A saved'));
    session(A, false);
    startAgentConnection();
    expect(await last()).toEqual([]);
    expect(tellsOpening()).toBe(true);
    const restored = new Promise<void>(resolve =>
      onLoadMark(stage => stage === 'doc-restored' && resolve())
    );
    documents.start();
    await restored;
    expect(loadMarked('doc-restored')).toBe(true);
    expect(await last()).toEqual([A]);
    expect(tellsOpening()).toBe(false);

    useDocStore.getState().set({ closing: true });
    expect(await last()).toEqual([]);
    useDocStore.getState().set({ closing: false });
    expect(await last()).toEqual([A]);

    disk.files.delete(A);
    await documents.retryReopen();
    expect(useDocStore.getState().reopen).not.toBeNull();
    expect(await last()).toEqual([]);
    disk.files.set(A, withInput('A saved'));
    await documents.retryReopen();
    expect(await last()).toEqual([A]);
  });

  it('is read without closing a step somebody is making', () => {
    const flushed = jest.spyOn(documents, 'unsavedChanges');
    const [{ unsaved }] = openDocuments();
    expect(unsaved).toBe(false);
    expect(flushed).not.toHaveBeenCalled();
    useDocStore.getState().set({ dirty: true });
    expect(openDocuments()[0].unsaved).toBe(true);
    flushed.mockRestore();
  });
});
