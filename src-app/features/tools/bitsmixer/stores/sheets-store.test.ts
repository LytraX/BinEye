import { useSheetStore, onBeforeLoad } from './sheet-store';
import { useParamDrafts } from './param-drafts';
import { useSourceStore } from './source-store';
import { useCheckResults } from './check-results';
import { allSheets, onBeforeSwitch, unsetSourceEverywhere, useSheetsStore } from './sheets-store';
import { nextSheetName } from '@shared/tools/bitsmixer/edit/sheet-names';

const B64 = 'encode.base58.encode';

/** A linked file source, read by a new File node of the sheet shown */
function fileNode(name: string): { node: string; source: string } {
  const sources = useSourceStore.getState();
  const source = sources.newId();
  sources.put(source, {
    ref: {
      id: source,
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name,
      fingerprint: { size: 3 },
    },
    state: 'ready',
    value: { file: name },
    size: 3,
  });
  const node = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
  useSheetStore.getState().setSource(node, source);
  return { node, source };
}

function sheetOf(id: string) {
  return allSheets().find(s => s.id === id);
}

beforeEach(() => {
  useSourceStore.getState().reset();
  useParamDrafts.getState().reset();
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
});

describe('the document’s sheets', () => {
  it('adds "Sheet 2", "Sheet 3", ... and shows the new one; a name taken is skipped', () => {
    const s = useSheetsStore.getState();
    const two = s.add();
    const three = useSheetsStore.getState().add();
    expect(useSheetsStore.getState().tabs.map(t => t.displayName)).toEqual([
      'Sheet 1',
      'Sheet 2',
      'Sheet 3',
    ]);
    expect([two, three]).toEqual(['sheet-2', 'sheet-3']);
    expect(useSheetsStore.getState().activeId).toBe('sheet-3');
    // Two sheets: the next is "Sheet 3", taken, so "Sheet 4"
    useSheetsStore.getState().close('sheet-2');
    expect(nextSheetName(useSheetsStore.getState().tabs)).toBe('Sheet 4');
    // A renamed first sheet: the next is still counted from the sheets there are
    useSheetsStore.getState().rename('sheet-1', 'AES');
    useSheetsStore.getState().rename('sheet-3', 'Greek');
    expect(nextSheetName(useSheetsStore.getState().tabs)).toBe('Sheet 3');
  });

  it('keeps each sheet’s nodes, viewport, sizes and drafts across switches', () => {
    const sheet = useSheetStore.getState();
    const op = sheet.addNode({ kind: 'op', op: B64 }, { x: 10, y: 20 });
    const mon = sheet.addNode({ kind: 'monitor.hex' }, { x: 400, y: 20 });
    sheet.resizeNode(mon, 700, 500);
    sheet.setViewport({ x: -120, y: 45, zoom: 0.5 });
    useParamDrafts.getState().setDraft(op, 'alphabet', 'too short', 'abc');
    const firstNodes = useSheetStore.getState().nodes;

    useSheetsStore.getState().add();
    // The new sheet: empty, at its own viewport, without the first one's drafts
    expect(useSheetStore.getState().nodes).toEqual([]);
    expect(useSheetStore.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(useParamDrafts.getState().drafts).toEqual({});
    // Its own node n1, its own viewport and draft
    const other = useSheetStore.getState().addNode({ kind: 'op', op: B64 }, { x: 0, y: 0 });
    expect(other).toBe('n1');
    useSheetStore.getState().setViewport({ x: 7, y: 8, zoom: 2 });
    useParamDrafts.getState().setDraft(other, 'alphabet', 'not 58', 'xyz');

    useSheetsStore.getState().select('sheet-1');
    expect(useSheetStore.getState().nodes).toBe(firstNodes);
    expect(useSheetStore.getState().viewport).toEqual({ x: -120, y: 45, zoom: 0.5 });
    expect(useSheetStore.getState().nodes.find(n => n.id === mon)).toMatchObject({
      width: 700,
      height: 500,
    });
    expect(useSheetStore.getState().nextId).toBe(3);
    expect(useParamDrafts.getState().drafts).toEqual({ [op]: { alphabet: 'too short' } });
    expect(useParamDrafts.getState().texts).toEqual({ [op]: { alphabet: 'abc' } });

    useSheetsStore.getState().select('sheet-2');
    expect(useSheetStore.getState().viewport).toEqual({ x: 7, y: 8, zoom: 2 });
    expect(useParamDrafts.getState().texts).toEqual({ n1: { alphabet: 'xyz' } });
    // The document's view of both, the active one as it is now
    expect(sheetOf('sheet-1')?.viewport).toEqual({ x: -120, y: 45, zoom: 0.5 });
    expect(sheetOf('sheet-2')?.nodes.map(n => n.id)).toEqual(['n1']);
  });

  it('a node shows only the failed checks of its own sheet’s Check monitor with its id', () => {
    // Another sheet whose node n1 is an op
    useSheetsStore.getState().add();
    useSheetStore.getState().addNode({ kind: 'op', op: B64 }, { x: 0, y: 0 });
    useSheetsStore.getState().select('sheet-1');
    const check = useSheetStore.getState().addNode({ kind: 'monitor.check' }, { x: 0, y: 0 });
    expect(check).toBe('n1');
    const row = { id: 'r1', label: 'a = b as UTF-8', notChecked: false };
    useCheckResults.getState().setFailing(check, [row]);

    useSheetsStore.getState().select('sheet-2');
    expect(useCheckResults.getState().failing[check]).toBeUndefined();
  });

  it('a switch takes the canvas’s viewport and the waiting edits first, and counts a load', () => {
    const order: string[] = [];
    const offLoad = onBeforeLoad(() => {
      order.push('viewport');
      useSheetStore.getState().setViewport({ x: 3, y: 3, zoom: 1 });
    });
    const offSwitch = onBeforeSwitch(() => order.push('inputs'));
    const loads = useSheetStore.getState().loads;
    try {
      useSheetsStore.getState().add();
    } finally {
      offLoad();
      offSwitch();
    }
    expect(order.slice(0, 2)).toEqual(['inputs', 'viewport']);
    // The viewport committed on the way out is the first sheet's, not the new one's
    expect(sheetOf('sheet-1')?.viewport).toEqual({ x: 3, y: 3, zoom: 1 });
    expect(sheetOf('sheet-2')?.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(useSheetStore.getState().loads).toBe(loads + 1);
  });

  it('closing a sheet keeps a source another sheet reads, and drops one only it read', () => {
    const shared = fileNode('shared.bin');
    const own = fileNode('own.bin');
    useSheetsStore.getState().add();
    // The second sheet reads the shared source too
    const n = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
    useSheetStore.getState().setSource(n, shared.source);
    useSheetsStore.getState().select('sheet-1');

    useSheetsStore.getState().close('sheet-1');
    expect(useSheetsStore.getState().tabs.map(t => t.id)).toEqual(['sheet-2']);
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
    const sources = useSourceStore.getState().sources;
    expect(sources[shared.source]).toBeDefined();
    expect(sources[own.source]).toBeUndefined();
  });

  it('removing a node keeps its source while a hidden sheet reads it', () => {
    const shared = fileNode('shared.bin');
    useSheetsStore.getState().add();
    const n = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
    useSheetStore.getState().setSource(n, shared.source);
    useSheetStore.getState().removeNode(n);
    expect(useSourceStore.getState().sources[shared.source]).toBeDefined();
    // Read by no sheet now: it goes
    useSheetsStore.getState().select('sheet-1');
    useSheetStore.getState().removeNode(shared.node);
    expect(useSourceStore.getState().sources[shared.source]).toBeUndefined();
  });

  it('closes a hidden sheet without changing the one shown; the last sheet stays', () => {
    useSheetsStore.getState().add();
    useSheetsStore.getState().select('sheet-1');
    const loads = useSheetStore.getState().loads;
    useSheetsStore.getState().close('sheet-2');
    expect(useSheetStore.getState().loads).toBe(loads);
    expect(useSheetsStore.getState().activeId).toBe('sheet-1');
    useSheetsStore.getState().close('sheet-1');
    expect(useSheetsStore.getState().tabs.map(t => t.id)).toEqual(['sheet-1']);
  });

  it('closing the sheet shown shows the one before it, or after it when it was first', () => {
    useSheetsStore.getState().add();
    useSheetsStore.getState().add();
    useSheetsStore.getState().close('sheet-3');
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
    useSheetsStore.getState().select('sheet-1');
    useSheetsStore.getState().close('sheet-1');
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
  });

  it('Remove the link takes the file from every sheet’s File nodes, and the source goes', () => {
    const link = fileNode('link.bin');
    useSheetsStore.getState().add();
    const n = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
    useSheetStore.getState().setSource(n, link.source);
    unsetSourceEverywhere(link.source);
    expect(useSheetStore.getState().nodes[0]).toMatchObject({ source: null });
    expect(sheetOf('sheet-1')?.nodes[0]).toMatchObject({ source: null });
    expect(useSourceStore.getState().sources[link.source]).toBeUndefined();
  });

  it('loads a document’s sheets, the named one shown', () => {
    useSheetsStore.getState().loadAll(
      [
        {
          id: 'a',
          displayName: 'A',
          nodes: [],
          edges: [],
          viewport: { x: 1, y: 1, zoom: 1 },
          hideSpeedNotes: false,
          frames: [],
        },
        {
          id: 'b',
          displayName: 'B',
          nodes: [{ id: 'n4', x: 0, y: 0, kind: 'monitor.hex', width: 560, height: 320 }],
          edges: [],
          viewport: { x: 2, y: 2, zoom: 2 },
          hideSpeedNotes: true,
          frames: [],
        },
      ],
      'b'
    );
    expect(useSheetsStore.getState().activeId).toBe('b');
    expect(useSheetStore.getState().viewport).toEqual({ x: 2, y: 2, zoom: 2 });
    expect(useSheetStore.getState().nextId).toBe(5);
    expect(allSheets().map(s => s.id)).toEqual(['a', 'b']);
  });
});
