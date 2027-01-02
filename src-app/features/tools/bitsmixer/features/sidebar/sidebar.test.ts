/**
 * The sidebar kept in step with the document: an identity gained by a save takes the session's
 * pins there; one gained by an open or a start, before the document's load, never writes the
 * sheet shown before over the file's own pins, which the load reads.
 */
import '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { type DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { resetHistory } from '@/bitsmixer/stores/history';
import type { PinsBackend } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { sidebarTabs, startSidebarSync, VARIABLES_TAB } from './sidebar';

/** The device's map, and the file the document has (null: Untitled) */
const device = new Map<string, string[]>();
let file: string | null = null;

jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { docId: 'doc-1' },
}));
jest.mock('./pins-host', () => ({
  hostPins: {
    scope: () => file,
    read: (scope: string, sheet: string) =>
      Promise.resolve(device.get(`${scope}\n${sheet}`) ?? null),
    write: (scope: string, sheet: string, pins: readonly string[]) => {
      if (pins.length) device.set(`${scope}\n${sheet}`, [...pins]);
      else device.delete(`${scope}\n${sheet}`);
      return Promise.resolve();
    },
  } satisfies PinsBackend,
  // The sidebar's window: not open here
  windowPins: {
    scope: () => null,
    read: () => Promise.resolve(null),
    write: () => Promise.resolve(),
  } satisfies PinsBackend,
}));

const viewport = { x: 0, y: 0, zoom: 1 };

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** An empty sheet shown */
function emptySheet(): void {
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        nodes: [],
        edges: [],
        viewport,
        hideSpeedNotes: false,
        frames: [],
      },
    ],
    'sheet-1'
  );
}

/** A sheet with two hex monitors, as a document holds it */
function sheetWithMonitors(): { sheet: DocSheet; ids: string[] } {
  emptySheet();
  const ids = [0, 400].map(y =>
    useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y })
  );
  const { nodes, edges } = useSheetStore.getState();
  return {
    sheet: {
      id: 'sheet-1',
      displayName: 'Sheet 1',
      nodes,
      edges,
      viewport,
      hideSpeedNotes: false,
      frames: [],
    },
    ids,
  };
}

let stop: () => void = () => undefined;

beforeEach(() => {
  device.clear();
  file = null;
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
  useDocStore.getState().set({ path: null, hasFile: false, busy: null });
  resetHistory();
});

afterEach(() => stop());

it('reads a file’s pins on a start, never writing the sheet shown before over them', async () => {
  const { sheet, ids } = sheetWithMonitors();
  // The app starts on an empty sheet
  emptySheet();
  device.set('file-b\nsheet-1', [ids[1]]);
  // The session's file comes back: its identity first, the sidebar shown while it opens, then
  // its load
  useDocStore.getState().set({ busy: 'opening' });
  file = 'file-b';
  useDocStore.getState().set({ path: 'b', hasFile: true });
  stop = startSidebarSync();
  await settle();
  useSheetsStore.getState().loadAll([sheet], 'sheet-1');
  useDocStore.getState().set({ busy: null });
  await settle();
  expect(device.get('file-b\nsheet-1')).toEqual([ids[1]]);
  expect(sidebarTabs.state.tabs.pinned).toEqual([ids[1]]);
});

it('takes the session’s pins to the new file on a Save As', async () => {
  const { ids } = sheetWithMonitors();
  stop = startSidebarSync();
  sidebarTabs.choose(ids[0]);
  sidebarTabs.pin(ids[0]);
  // Untitled: the pins are the session's
  expect(device.size).toBe(0);
  useDocStore.getState().set({ busy: 'saving' });
  file = 'file-c';
  useDocStore.getState().set({ path: 'c', hasFile: true });
  await settle();
  useDocStore.getState().set({ busy: null });
  await settle();
  expect(device.get('file-c\nsheet-1')).toEqual([ids[0]]);
  expect(sidebarTabs.state.tabs.pinned).toEqual([ids[0]]);
});

it('the variables stay in view on another sheet, and only there', async () => {
  const { sheet, ids } = sheetWithMonitors();
  const two = { ...sheet, id: 'sheet-2', displayName: 'Sheet 2' };
  useSheetsStore.getState().loadAll([sheet, two], 'sheet-1');
  stop = startSidebarSync();
  await settle();
  const show = async (id: string) => {
    useSheetsStore.getState().select(id);
    await settle();
    return sidebarTabs.state.tabs.active;
  };
  sidebarTabs.choose(VARIABLES_TAB);
  expect(await show('sheet-2')).toBe(VARIABLES_TAB);
  sidebarTabs.choose(ids[0]);
  // Left for a view: the other sheet shows what it showed
  sidebarTabs.close(VARIABLES_TAB);
  expect(await show('sheet-1')).toBe(VARIABLES_TAB);
  sidebarTabs.close(VARIABLES_TAB);
  expect(await show('sheet-2')).toBe(ids[0]);
});
