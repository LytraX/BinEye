/**
 * A working copy belongs to one file, not only to a document id. Every byte copy of a
 * file has the same id (it is in the manifest), and the desktop's working copies were keyed by the
 * id alone: opening a copy B deleted the unsaved changes of its original A.
 *
 * The desktop host and the engine are played (desktop-host-test-utils.ts). What's checked is the
 * page's side: which file it names to each op, so a copy's open, the restore and a remove reach
 * only their own.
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
import { PlaceTaken, startFileWaits } from '@features/tools/bitsmixer/open-request';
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
  parentDir: jest.requireActual<typeof Links>('./links').parentDir,
  SaveFailed: jest.requireActual<typeof Links>('./links').SaveFailed,
}));
jest.mock('./vscode-host', () => ({
  VscodeHostError: class extends Error {},
  request: jest.fn(),
  onAsk: jest.fn(),
}));
jest.mock('./web-storage', () => ({ getHandle: jest.fn() }));
jest.mock('@features/tools/bitsmixer/open-request', () => ({
  ...jest.requireActual('@features/tools/bitsmixer/open-request'),
  startFileWaits: jest.fn(() => null),
}));

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

import {
  approve,
  busy,
  calls,
  client,
  containerOf,
  contentWith,
  disk,
  full,
  nameOf,
  ops,
  picked,
  readOnly,
  refused,
  resetDesktopHost,
  writes,
} from './desktop-host-test-utils';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type * as DesktopHost from './desktop-host-test-utils';
import { docErrorText } from './document-errors';
import { relink } from './links';
import type * as Links from './links';
import { Documents, documents } from './document';
import './open';
import { startAgentConnection } from '@features/agents/agent-connection';
import { openDocuments, tellsOpening } from '@features/agents/open-documents';
import { useStartStore } from '@ui/start-loader/start-status';
import { loadMarked, onLoadMark, resetLoadMarks } from '@utils/load-marks';
import { KeptUnread } from './reopen-reason';
import { BM_SESSION_KEY, bmPlace, bmSessionHasDocument, readBmSession } from './session-record';

const DOC_ID = 'doc-0123456789abcdef0123456789abcdef';
const A = 'C:\\Cases\\A.bitsmixer.bineye';
const B = 'C:\\Cases\\B.bitsmixer.bineye'; // a byte copy of A: the same id
const C = 'C:\\Cases\\C.bitsmixer.bineye';
const documentHost = globalThis as unknown as {
  __bmDocFile: (req: Record<string, unknown>) => Promise<unknown>;
};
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

/** With a dialog or on the command line: only then may the host open the path */
function userOpens(d: Documents, ...asked: Parameters<Documents['openPath']>): Promise<void> {
  approve(asked[0]);
  return d.openPath(...asked);
}

async function started(): Promise<Documents> {
  const d = new Documents();
  await (d as unknown as { restore(): Promise<void> }).restore();
  return d;
}

function clean(): void {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  hostStorage.removeItem(VIEW_KEY);
  bmPlace.forgetLeft(DOC_ID);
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
    await userOpens(d, A, false, { atStartup: true });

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
    else await userOpens(d, A, true);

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
    await userOpens(d2, B);
    expect(shown()).toBe('A saved');
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(removes()).not.toContain(A);
    // A opened again: its changes are there
    await userOpens(d2, A, true);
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
    await userOpens(d, B, true);
    expect(shown()).toBe('A saved');
    // The user discarded A's changes: A's working copy goes, by A's name
    expect(work(A)).toBeUndefined();
    expect(removes()).toEqual([A]);
  });

  it('a file handed over (no question) keeps the open document’s working copy', async () => {
    aWithUnsavedWork();
    session(A, true);
    const d = await started();
    await userOpens(d, C);
    expect(useDocStore.getState().path).toBe(C);
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(removes()).toEqual([]);
    await userOpens(d, A, true);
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
    await userOpens(d, A, true);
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
    await userOpens(d, A);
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
      resetDesktopHost();
      aWithUnsavedWork();
      session(A, true);
      const d = await started();
      Object.assign(calls, { made: 0, at });
      const failed = await (path ? userOpens(d, path, asked) : d.newDocument()).then(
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
    (globalThis as unknown as { showSaveDialog: unknown }).showSaveDialog = () => picked(C);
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
    (globalThis as unknown as { showSaveDialog: unknown }).showSaveDialog = () => picked(path);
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

  describe('over a file that keeps unsaved changes of its own', () => {
    /** B's changes were left without a question, and A is open */
    const besideB = async () => {
      aWithUnsavedWork();
      disk.work.set(nameOf(DOC_ID, B), withInput('B unsaved'));
      disk.notes.set(nameOf(DOC_ID, B), { doc: DOC_ID, name: 'B', path: B });
      session(A, true);
      return started();
    };

    it('they go: the next start and the next open show what was saved', async () => {
      const d = await besideB();
      await saveAsTo(d, B);
      expect(textOf(disk.files.get(B))).toBe('A unsaved work');
      expect(disk.work.size).toBe(0);
      const next = await started();
      expect(shown()).toBe('A unsaved work');
      expect(useDocStore.getState()).toMatchObject({ path: B, dirty: false });
      await userOpens(next, C, true);
      await userOpens(next, B, true);
      expect(shown()).toBe('A unsaved work');
      expect(useDocStore.getState().dirty).toBe(false);
    });

    it('they stay when the save fails', async () => {
      const d = await besideB();
      full.add(B);
      await expect(saveAsTo(d, B)).rejects.toMatchObject({ reason: 'diskFull' });
      expect(textOf(work(B))).toBe('B unsaved');
    });

    it('they stay another window’s that has them open, and are shown as unsaved', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const d = await besideB();
      busy.set(nameOf(DOC_ID, B), 'CreateFile failed (32)');
      await saveAsTo(d, B);
      expect(textOf(disk.files.get(B))).toBe('A unsaved work');
      expect(useDocStore.getState()).toMatchObject({ path: B, dirty: false, message: null });
      expect(textOf(work(B))).toBe('B unsaved');
      busy.clear();
      await started();
      expect(shown()).toBe('B unsaved');
      expect(useDocStore.getState().dirty).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });

  /** The host refuses the calls that `when` picks, until what this gives is called */
  const refusing = (when: (req: Record<string, unknown>) => boolean): (() => void) => {
    const open = documentHost.__bmDocFile;
    documentHost.__bmDocFile = req =>
      when(req)
        ? Promise.resolve({
            ok: false,
            error: { code: 'open-failed', message: 'CreateFile failed (32)' },
          })
        : open(req);
    return () => void (documentHost.__bmDocFile = open);
  };
  const isOpened = (req: Record<string, unknown>) => req.op === 'open' && !req.target;

  it.each(['its file', 'its container'])(
    'written, and then %s can’t be opened: said so, and the document stays',
    async what => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      aWithUnsavedWork();
      session(A, true);
      const d = await started();
      const read = jest.spyOn(client, 'docOpen');
      if (what === 'its container') read.mockRejectedValueOnce(new Error('not now'));
      const back = what === 'its file' ? refusing(isOpened) : () => undefined;
      const words = await saveAsTo(d, C).then(() => 'saved', docErrorText);
      back();
      read.mockRestore();
      expect(words).toMatch(/^C\.bitsmixer\.bineye was saved, but BinEye couldn’t open it\. ./);
      expect(textOf(disk.files.get(C))).toBe('A unsaved work');
      expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true, busy: null });
      await d.save();
      expect(textOf(disk.files.get(A))).toBe('A unsaved work');
      warn.mockRestore();
    }
  );

  it('the edits opened without their file, saved there again: they stay until it is open', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    aWithUnsavedWork();
    disk.files.delete(A);
    session(A, true);
    const d = await started();
    // The working copy keeps the name it has for the file
    const back = refusing(({ op }) => op === 'workMove');
    await d.openReopenEdits();
    back();
    const again = refusing(isOpened);
    await expect(saveAsTo(d, A)).rejects.toThrow();
    again();
    expect(textOf(disk.files.get(A))).toBe('A unsaved work');
    expect(textOf(work(A))).toBe('A unsaved work');
    await saveAsTo(d, C);
    expect(textOf(disk.files.get(C))).toBe('A unsaved work');
    warn.mockRestore();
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

describe('an embedded source that no node uses', () => {
  const ENTRY = 'sources/src-9/1.bin';
  const withUnused = () => {
    const manifest = JSON.parse(withInput('A saved')) as ManifestDoc;
    manifest.sources.push({
      ...{ id: 'src-9', kind: 'data', kindVersion: 1, mode: 'embedded' },
      ...{ form: 'text', size: 8, entry: ENTRY, masking: null },
    } as never);
    return contentWith(JSON.stringify(manifest), new Map([[ENTRY, 'left over']]));
  };
  const type = (value: string) => {
    const source = useSourceStore.getState().sources['src-1'];
    useSourceStore.getState().put('src-1', { ...source, ref: { ...source.ref, value } as never });
  };

  it('is out of the file with the first save, and every later one works', async () => {
    disk.files.set(A, withUnused());
    session(A, false);
    const d = await started();
    await d.save();
    expect(containerOf(disk.files.get(A) ?? '').entries.size).toBe(0);
    for (const text of ['one', 'two']) {
      type(text);
      d.changed();
      await d.save();
      expect(textOf(disk.files.get(A))).toBe(text);
      // An agent's copy has it, and says where it's kept
      expect(Object.keys(d.copyNow().entries)).toHaveLength(1);
      expect(d.copyNow().content).toContain('src-9');
    }
    type('three');
    d.changed();
    (globalThis as unknown as { showSaveDialog: unknown }).showSaveDialog = () => picked(C);
    await d.saveAs();
    expect(textOf(disk.files.get(C))).toBe('three');
    // Kept for the undo steps, in a container of its own
    expect([...disk.work.values()].map(content => [...containerOf(content).entries])).toEqual([
      [[ENTRY, 'left over']],
    ]);
  });
});

describe('unsaved changes that can’t be read now', () => {
  let said: jest.SpyInstance[];
  beforeEach(
    () =>
      (said = (['warn', 'error'] as const).map(kind =>
        jest.spyOn(console, kind).mockImplementation(() => undefined)
      ))
  );
  afterEach(() => said.forEach(spy => spy.mockRestore()));
  const unreadable = new BmError('document', 'reading', { reason: 'ioError' });

  it('of a file: it isn’t opened, and they are there at the next open', async () => {
    aWithUnsavedWork();
    session(C, false);
    const d = await started();
    const { docOpen } = client;
    const read = jest.spyOn(client, 'docOpen');
    read.mockImplementation((doc, file) =>
      doc.startsWith('work') ? Promise.reject(unreadable) : docOpen(doc, file)
    );
    const refused = await userOpens(d, A, true).catch((error: unknown) => error);
    expect(refused).toMatchObject({ reason: unreadable, isNewer: false });
    expect(docErrorText(refused)).toBe('The unsaved changes can’t be read');
    read.mockRestore();
    expect(useDocStore.getState()).toMatchObject({ path: C, dirty: false });
    await userOpens(d, A, true);
    expect(shown()).toBe('A unsaved work');
  });

  it('of a document with no file: Retry shows them, and New drops them', async () => {
    disk.work.set(DOC_ID, withInput('untitled work'));
    session(null, true);
    const unread = async () => {
      const read = jest.spyOn(client, 'docOpen').mockRejectedValueOnce(unreadable);
      const d = await started();
      read.mockRestore();
      expect(useDocStore.getState()).toMatchObject({
        reopen: { reason: 'keptUnread', path: '', hasWork: true },
        dirty: true,
      });
      return d;
    };
    await (await unread()).retryReopen();
    expect(shown()).toBe('untitled work');
    expect(useDocStore.getState()).toMatchObject({ reopen: null, dirty: true });
    await (await unread()).newDocument();
    expect(disk.work.size).toBe(0);
  });

  it('are given up only where the user says so: the file opens without them', async () => {
    aWithUnsavedWork();
    session(A, true);
    const { docOpen } = client;
    const read = jest.spyOn(client, 'docOpen');
    read.mockImplementation((doc, file) =>
      doc.startsWith('work') ? Promise.reject(unreadable) : docOpen(doc, file)
    );
    const d = await started();
    expect(useDocStore.getState().reopen).toMatchObject({
      reason: 'keptUnread',
      detail: 'The unsaved changes can’t be read',
    });
    expect(work(A)).toBe(withInput('A unsaved work'));
    await d.openWithoutKept();
    expect(shown()).toBe('A saved');
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: false, reopen: null });
    expect(work(A)).toBeUndefined();

    disk.work.set(nameOf(DOC_ID, B), withInput('B unsaved work'));
    await expect(userOpens(d, B, true)).rejects.toBeInstanceOf(KeptUnread);
    expect(work(B)).toBe(withInput('B unsaved work'));
    await userOpens(d, B, true, { withoutKept: true });
    expect(shown()).toBe('A saved');
    expect(work(B)).toBeUndefined();
    read.mockRestore();
  });
});

describe('unsaved changes of a newer format version are never replaced', () => {
  const newer = JSON.stringify({ ...JSON.parse(withInput('from later')), version: 99 });
  let said: jest.SpyInstance[];
  beforeEach(
    () =>
      (said = (['warn', 'error'] as const).map(kind =>
        jest.spyOn(console, kind).mockImplementation(() => undefined)
      ))
  );
  afterEach(() => said.forEach(spy => spy.mockRestore()));

  it('of a file: it isn’t opened, at a start neither', async () => {
    aWithUnsavedWork();
    disk.work.set(nameOf(DOC_ID, A), newer);
    session(C, false);
    const d = await started();
    const refused = await userOpens(d, A).catch((error: unknown) => error);
    expect(refused).toMatchObject({ isNewer: true });
    expect(docErrorText(refused)).toContain('newer version of BinEye');
    session(A, true);
    await d.retryReopen();
    expect(useDocStore.getState()).toMatchObject({
      reopen: { reason: 'keptNewer', hasWork: false },
      dirty: false,
    });
    await d.newDocument();
    expect(work(A)).toBe(newer);
  });

  it('of a document with no file: said at each start until a newer BinEye has them', async () => {
    disk.work.set(DOC_ID, newer);
    session(null, true);
    for (let start = 0; start < 2; start++) {
      const d = await started();
      expect(useDocStore.getState().reopen?.reason).toBe('keptNewer');
      await d.newDocument();
      expect(work('')).toBe(newer);
      bmPlace.takeLeft();
    }
  });
});

describe('a window started with a file', () => {
  const OTHER_ID = DOC_ID.replace('0', '1');
  /** As the tool starts with a file on the command line */
  const startedWith = async (path: string) => {
    jest.mocked(startFileWaits).mockReturnValueOnce(path);
    const d = new Documents();
    d.start();
    const failure = await userOpens(d, path, false, { atStartup: true }).then(
      () => null,
      (error: unknown) => docErrorText(error)
    );
    d.retire();
    return failure;
  };
  const record = () => hostStorage.getItem(BM_SESSION_KEY);
  /** The ops that reach for A, the session's document */
  const ofA = () =>
    ops.filter(({ op, docPath, path }) => op !== 'page' && [docPath, path].includes(A));

  beforeEach(() => {
    aWithUnsavedWork();
    disk.files.set(C, withInput('C saved').replace(DOC_ID, OTHER_ID));
  });

  it('opens it and leaves the last document alone, which another window may be opening', async () => {
    session(A, true);
    ops.length = 0;
    expect(await startedWith(C)).toBeNull();
    expect(shown()).toBe('C saved');
    expect(useDocStore.getState()).toMatchObject({ path: C, dirty: false, message: null });
    expect(ofA()).toEqual([]);
    expect(work(A)).toBe(withInput('A unsaved work'));
    expect(JSON.parse(record() ?? '')).toMatchObject({ docId: OTHER_ID, path: C });
  });

  it('shows the last document with its changes when it is that one', async () => {
    session(A, true);
    expect(await startedWith(A)).toBeNull();
    expect(shown()).toBe('A unsaved work');
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true });
  });

  it('shows the last document when the file can’t be opened, and says why', async () => {
    session(A, true);
    disk.files.set(C, 'not a document');
    expect(await startedWith(C)).not.toBeNull();
    expect(shown()).toBe('A unsaved work');
    expect(useDocStore.getState()).toMatchObject({ path: A, dirty: true });
    expect(JSON.parse(record() ?? '')).toMatchObject({ docId: DOC_ID, path: A });
  });

  it('writes no empty session while the file opens', async () => {
    const set = jest.spyOn(hostStorage, 'setItem');
    expect(await startedWith(C)).toBeNull();
    const written = set.mock.calls.flatMap(([key, value]) =>
      key === BM_SESSION_KEY ? [value] : []
    );
    set.mockRestore();
    expect(written.map(value => (JSON.parse(value) as { path: string }).path)).toEqual([C]);
  });

  it('keeps an untitled document’s unsaved work, and says so', async () => {
    disk.work.set(DOC_ID, withInput('untitled work'));
    session(null, true);
    expect(await startedWith(C)).toBeNull();
    expect(shown()).toBe('C saved');
    expect(useDocStore.getState().message?.waiting).toBe(DOC_ID);
    bmPlace.takeLeft();
    await started();
    expect(shown()).toBe('untitled work');
  });
});

describe('an untitled document with unsaved work, when a file takes its place unasked', () => {
  const untitled = async () => {
    aWithUnsavedWork();
    disk.work.set(DOC_ID, withInput('untitled work'));
    session(null, true);
    const d = await started();
    expect(shown()).toBe('untitled work');
    // Another document, not a copy of it
    disk.files.set(C, withInput('C saved').replace(DOC_ID, DOC_ID.replace('0', '1')));
    return d;
  };
  const nextStart = () => (bmPlace.takeLeft(), started());

  it('says that it’s kept, and a later start shows it', async () => {
    const d = await untitled();
    await userOpens(d, C, false, { atStartup: true });
    expect(shown()).toBe('C saved');
    expect(useDocStore.getState().message).toEqual({
      kind: 'info',
      text: 'Your unsaved sheet is kept: BinEye opens it again at a later start',
      waiting: DOC_ID,
    });
    const again = await nextStart();
    expect(shown()).toBe('untitled work');
    expect(useDocStore.getState()).toMatchObject({ path: null, dirty: true });
    // Until it's saved
    approve(B);
    await again.saveTo(B);
    await userOpens(again, C);
    expect(useDocStore.getState().message).toBeNull();
    await nextStart();
    expect(shown()).toBe('C saved');
  });

  it('opens when the user asks for it, once', async () => {
    const d = await untitled();
    await userOpens(d, C);
    await d.openWaiting(DOC_ID);
    expect(shown()).toBe('untitled work');
    expect(bmPlace.left().size).toBe(0);
    expect(useDocStore.getState()).toMatchObject({ path: null, dirty: true, message: null });
    await nextStart();
    expect(shown()).toBe('untitled work');
    await d.openWaiting(DOC_ID);
    expect(shown()).toBe('untitled work');
    expect(useDocStore.getState().message?.text).toBe(
      'This document is open in another BinEye window'
    );
  });

  it('waits while the last document has unsaved changes', async () => {
    const d = await untitled();
    await userOpens(d, C);
    const record = JSON.parse(hostStorage.getItem(BM_SESSION_KEY) ?? '{}') as object;
    hostStorage.setItem(BM_SESSION_KEY, JSON.stringify({ ...record, dirty: true, work: true }));
    const again = await nextStart();
    expect(shown()).toBe('C saved');
    await again.save();
    await nextStart();
    expect(shown()).toBe('untitled work');
  });

  it('is dropped when the user discards it', async () => {
    const d = await untitled();
    await d.newDocument();
    await nextStart();
    expect(shown()).toBeNull();
    expect(work('')).toBeUndefined();
  });

  it('is dropped when the user discards it after another window left it for a later start', async () => {
    const d = await untitled();
    bmPlace.leave(DOC_ID, hostStorage.getItem(BM_SESSION_KEY) ?? '');
    await d.newDocument();
    await userOpens(d, C);
    await nextStart();
    expect(shown()).toBe('C saved');
  });

  it('that couldn’t be read at the start is kept as well', async () => {
    const said = (['warn', 'error'] as const).map(kind =>
      jest.spyOn(console, kind).mockImplementation(() => undefined)
    );
    await untitled();
    const read = jest
      .spyOn(client, 'docOpen')
      .mockRejectedValueOnce(new BmError('document', 'reading', { reason: 'ioError' }));
    const d = await started();
    read.mockRestore();
    expect(useDocStore.getState().reopen?.reason).toBe('keptUnread');
    await userOpens(d, C);
    expect(useDocStore.getState().message?.kind).toBe('info');
    await nextStart();
    expect(shown()).toBe('untitled work');
    said.forEach(spy => spy.mockRestore());
  });

  it('whose working copy is damaged isn’t looked for again', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await untitled();
    disk.work.set(DOC_ID, '');
    const d = await started();
    expect(shown()).toBeNull();
    await userOpens(d, C);
    await nextStart();
    expect(shown()).toBe('C saved');
    warn.mockRestore();
  });
});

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
    const text = await userOpens(d, B, true).then(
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
    await expect(userOpens(d, B, false, { isFree: () => false })).rejects.toBeInstanceOf(
      PlaceTaken
    );
    expect(useDocStore.getState()).toMatchObject({ path: A, busy: null });
    expect(shown()).toBe('A saved');
    await userOpens(d, B, true);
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
    await userOpens(d, A, true);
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
