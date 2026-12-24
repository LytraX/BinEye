/**
 * Typed values lost: the reproduction, the save's guard and a document opened with
 * a node whose source is missing. The desktop host and the engine's client are played here: the
 * working copy's container records every manifest written to it.
 *
 * The user's loss, in short (report: "The steps"): a dev server's hot update ran BitsMixer's modules
 * again, so the page held two documents. The newer one's restore failed and showed an empty
 * sheet, which emptied the sources' store both shared; the older one, still subscribed, wrote its
 * own sheets (all of them, as they were) with no sources into the working copy, and the next start
 * opened that. Here the older document's write is played directly: its sheets in the stores, the
 * sources' store emptied under it.
 */
import { i18n } from '@i18n';
import { createManifest, parseManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';

void i18n;

/** Every manifest the engine was asked to write, by container */
const written: { doc: string; manifest: ManifestDoc }[] = [];

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
  docFile: jest.fn((_w: unknown, req: { op: string }) =>
    Promise.resolve(req.op === 'work' ? { ok: true, file: 'w1' } : { ok: true })
  ),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        docCreate: () => Promise.resolve(),
        docSave: (doc: string, spec: { manifest: string }) => {
          const parsed = parseManifest(spec.manifest);
          if (!parsed.success) throw new Error('unreadable manifest');
          written.push({ doc, manifest: parsed.manifest });
          return Promise.resolve({ written: spec.manifest.length, fileSize: 1, entries: [] });
        },
      }),
  },
}));
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  linkedRuntime: jest.fn(),
  relink: jest.fn(),
  resolveAll: jest.fn(() => Promise.resolve()),
  setTrusted: jest.fn(),
}));
jest.mock('./vscode-host', () => ({ request: jest.fn(), onAsk: jest.fn() }));
jest.mock('./web-storage', () => ({ getHandle: jest.fn() }));

import { claimPage } from './claim-page';
import { docErrorText } from './document-errors';
import { Documents } from './document';
import { LostValueError, lostValues, lostValueText } from './lost-values';

const DOC_ID = 'doc-0123456789abcdef0123456789abcdef';
const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');

/** Two sheets, a typed Input on each ("Hello" on the first, "World" on the second), the first shown */
function twoSheets(): void {
  useSourceStore.getState().reset();
  useSheetStore.getState().reset();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
        frames: [],
      },
    ],
    'sheet-1'
  );
  const type = (id: string, text: string) =>
    useSourceStore.getState().put(id, {
      ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: text },
      state: 'ready',
      value: { hex: hex(text) },
      size: text.length,
    });
  const a = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const srcA = useSheetStore.getState().nodes.find(n => n.id === a) as { source: string };
  type(srcA.source, 'Hello');
  useSheetsStore.getState().add();
  const b = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const srcB = useSheetStore.getState().nodes.find(n => n.id === b) as { source: string };
  type(srcB.source, 'World');
  useSheetsStore.getState().select('sheet-1');
}

/** A document of this page, as one a hot update left behind would be: its stores, no start */
function aDocument(): Documents {
  const d = new Documents();
  (d as unknown as { manifest: ManifestDoc }).manifest = createManifest(DOC_ID);
  return d;
}

/** Every node that names a source, and whether the manifest holds it */
function named(m: ManifestDoc): { sheet: string; source: string; held: boolean }[] {
  const held = new Set(m.sources.map(s => s.id));
  return m.sheets.flatMap(sh =>
    (sh.nodes as { source?: string | null }[])
      .filter(n => typeof n.source === 'string')
      .map(n => ({ sheet: sh.id, source: n.source as string, held: held.has(n.source as string) }))
  );
}

beforeEach(() => {
  written.length = 0;
  useDocStore.getState().set({ message: null });
  twoSheets();
});

describe('typed values lost: the reproduction', () => {
  it('a document whose sources were emptied under its sheets writes nothing, and says why', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const older = aDocument();
    // It writes its two typed values as it should
    older.changed();
    await older.flush();
    expect(written).toHaveLength(1);
    expect(named(written[0].manifest)).toEqual([
      { sheet: 'sheet-1', source: 'src-1', held: true },
      { sheet: 'sheet-2', source: 'src-2', held: true },
    ]);
    // The newer document's empty sheet empties the sources' store they share (its restore failed:
    // reopenFailed shows createManifest()); the older one's sheets are still its own
    useSourceStore.getState().replaceAll({});
    // Its write comes 300 ms after the change, as in the page; a failure is the toolbar's message
    older.changed();
    await new Promise(r => setTimeout(r, 400));
    await older.flush();
    // Not a second manifest with both sheets' Inputs naming src-1 and src-2 and no sources
    expect(written).toHaveLength(1);
    expect(useDocStore.getState().message?.text).toBe(
      'Input on sheet “Sheet 1” and 1 more have lost their values: changes aren’t kept until they have one, and the last file stays as it was'
    );
    expect(error).toHaveBeenCalledWith('bitsmixer: the document', expect.any(LostValueError));
    error.mockRestore();
  });

  it('a document that another one in the page replaced never writes again', async () => {
    const older = aDocument();
    const newer = aDocument();
    claimPage(older);
    claimPage(newer);
    expect(older.isRetired).toBe(true);
    expect(newer.isRetired).toBe(false);
    older.changed();
    await older.flush();
    expect(written).toHaveLength(0);
    await older.save();
    expect(written).toHaveLength(0);
    // The newer one writes
    newer.changed();
    await newer.flush();
    expect(written).toHaveLength(1);
  });
});

describe('the save’s guard', () => {
  it('Save is refused in words, naming the node and its sheet, and nothing is written', async () => {
    const d = aDocument();
    useSourceStore.getState().remove('src-2');
    let error: unknown = null;
    await d.save().catch(e => (error = e));
    expect(error).toBeInstanceOf(LostValueError);
    expect(docErrorText(error)).toBe(
      'Input on sheet “Sheet 2” has lost its value: not saved, so the last file stays as it was'
    );
    expect(written).toHaveLength(0);
  });

  it('finds every node of every sheet that names a source not held, File and List too', () => {
    const sheets = [
      {
        displayName: 'A',
        nodes: [
          { id: 'n1', kind: 'input', source: 'src-1', x: 0, y: 0 },
          { id: 'n2', kind: 'file', source: null, x: 0, y: 0 },
          { id: 'n3', kind: 'file', source: 'src-3', x: 0, y: 0 },
        ],
      },
      { displayName: 'B', nodes: [{ id: 'n1', kind: 'input.list', source: 'src-4', x: 0, y: 0 }] },
    ] as never;
    const lost = lostValues(sheets, new Set(['src-1']));
    expect(lost.map(l => `${l.sheet}:${l.node}:${l.kind}:${l.source}`)).toEqual([
      'A:n3:file:src-3',
      'B:n1:input.list:src-4',
    ]);
    expect(lostValueText(lost, 'save')).toBe(
      'File on sheet “A” and 1 more have lost their values: not saved, so the last file stays as it was'
    );
    expect(lostValueText(lost.slice(1), 'save')).toBe(
      'List on sheet “B” has lost its value: not saved, so the last file stays as it was'
    );
    // Those already missing when the document was opened are written as read
    expect(lostValues(sheets, new Set(['src-1']), new Set(['src-3', 'src-4']))).toEqual([]);
  });
});

describe('a document opened with a node whose source is missing', () => {
  it('opens, saves as it was read, and a new id never takes the missing one', async () => {
    const d = aDocument();
    // The user's file: sheet 2's Input names src-2, which the manifest doesn't hold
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
          {
            id: 'sheet-2',
            displayName: 'Sheet 2',
            zoom: 1,
            pan: { x: 0, y: 0 },
            nodes: [{ id: 'n1', type: 'input', x: 0, y: 0, source: 'src-2' }],
            edges: [],
          },
        ],
        sources: [
          {
            id: 'src-1',
            kind: 'data',
            kindVersion: 1,
            mode: 'inline',
            form: 'text',
            value: 'Hello',
          },
        ],
      })
    );
    if (!m.success) throw new Error(`fixture: ${JSON.stringify(m.error)}`);
    (d as unknown as { show(m: ManifestDoc): void }).show(m.manifest);
    expect(Object.keys(useSourceStore.getState().sources)).toEqual(['src-1']);
    d.changed();
    await d.flush();
    expect(written).toHaveLength(1);
    expect(named(written[0].manifest)).toEqual([
      { sheet: 'sheet-1', source: 'src-1', held: true },
      { sheet: 'sheet-2', source: 'src-2', held: false },
    ]);
    // A new source (a file loaded, an Input added) never takes src-2: it would become that Input's
    // value (sheet-1's Input would show the loaded file)
    expect(useSourceStore.getState().newId()).toBe('src-3');
  });
});
