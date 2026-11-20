/**
 * Looking around doesn't mark a BitsMixer document unsaved (task 120 fix 1): a pan, a zoom and a tab
 * switch are view changes; a node moved after them is a real one; and what a save writes (the
 * manifest from the stores, document.ts `current`) has the latest view.
 */
import { createManifest } from '@shared/format/bitsmixer';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { toManifest } from './manifest-glue';
import { isRealSheetChange, isRealTabsChange, sheetSnapshot } from './view-changes';

/** Follows the stores as document.ts does: counts the real changes */
function watch() {
  let real = 0;
  let sheet = sheetSnapshot(useSheetStore.getState());
  let tabs = useSheetsStore.getState().tabs;
  const offSheet = useSheetStore.subscribe(s => {
    const next = sheetSnapshot(s);
    if (isRealSheetChange(sheet, next)) real++;
    sheet = next;
  });
  const offTabs = useSheetsStore.subscribe(s => {
    if (isRealTabsChange(tabs, s.tabs)) real++;
    tabs = s.tabs;
  });
  return {
    real: () => real,
    off: () => {
      offSheet();
      offTabs();
    },
  };
}

beforeEach(() => {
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
      },
      {
        id: 'sheet-2',
        displayName: 'Sheet 2',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
      },
    ],
    'sheet-1'
  );
});

describe('view changes in a BitsMixer document', () => {
  it('a pan, a zoom and a tab switch leave it unmarked; a node moved after them marks it', () => {
    const node = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
    const w = watch();
    useSheetStore.getState().setViewport({ x: -120, y: 40, zoom: 1 });
    useSheetStore.getState().setViewport({ x: -120, y: 40, zoom: 1.5 });
    useSheetsStore.getState().select('sheet-2');
    useSheetStore.getState().setViewport({ x: 10, y: 10, zoom: 0.8 });
    useSheetsStore.getState().select('sheet-1');
    expect(w.real()).toBe(0);
    useSheetStore.getState().moveNode(node, 50, 60);
    expect(w.real()).toBe(1);
    w.off();
  });

  it('a sheet added, renamed or closed is a real change', () => {
    const w = watch();
    const id = useSheetsStore.getState().add();
    useSheetsStore.getState().rename(id, 'Third');
    useSheetsStore.getState().close(id);
    expect(w.real()).toBeGreaterThanOrEqual(3);
    w.off();
  });

  it('what a save writes has the latest view: each sheet’s pan and zoom, the sheet shown', () => {
    useSheetStore.getState().setViewport({ x: -120, y: 40, zoom: 1.5 });
    useSheetsStore.getState().select('sheet-2');
    useSheetStore.getState().setViewport({ x: 7, y: 8, zoom: 0.5 });
    const m = toManifest(
      createManifest('doc-1'),
      allSheets(),
      useSheetsStore.getState().activeId,
      []
    );
    expect(m.activeSheet).toBe('sheet-2');
    const [one, two] = m.sheets;
    expect([one.pan.x, one.pan.y, one.zoom]).toEqual([-120, 40, 1.5]);
    expect([two.pan.x, two.pan.y, two.zoom]).toEqual([7, 8, 0.5]);
  });

  it('the doc store: a view change offers Save; a save (dirty set false) clears it', () => {
    const doc = () => useDocStore.getState();
    doc().set({ dirty: false });
    doc().set({ viewChanged: true });
    expect([doc().dirty, doc().viewChanged]).toEqual([false, true]);
    doc().set({ dirty: true });
    expect(doc().viewChanged).toBe(true);
    doc().set({ dirty: false });
    expect(doc().viewChanged).toBe(false);
  });
});
