/** The sidebar's model (sidebar-model-test-utils.ts) against BitsMixer's */
import '@i18n';
import { holdsOverRandomEvents } from '@features/node-canvas/monitor-sidebar/sidebar-model-test-utils';
import type { PinsBackend } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { type DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { usePanePlaces } from '@/bitsmixer/stores/pane-places';
import { ReportTabs } from './report-tabs';
import {
  isSidebarInput,
  isSidebarMonitor,
  newWindowTabs,
  showInSidebar,
  sidebarTabs,
  startSidebarSync,
  windowTabs,
} from './sidebar';
import { editInNode, editInSidebar, editInWindow } from './edit-input';
import { sidebarWindow } from './sidebar-window';
import { hostPins, windowPins } from './pins-host';

jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
/** The device: the panel's pins and the window's, each under a key of its own; the panes' real store */
jest.mock('./pins-host', () => {
  const { usePanePlaces: kept } = jest.requireActual<
    typeof import('@/bitsmixer/stores/pane-places')
  >('@/bitsmixer/stores/pane-places');
  const device = new Map<string, readonly string[]>();
  const backend = (prefix: string) => ({
    scope: () => 'file',
    read: (_file: string, sheet: string) => Promise.resolve(device.get(prefix + sheet) ?? null),
    write: (_file: string, sheet: string, pins: readonly string[]) => {
      device.set(prefix + sheet, [...pins]);
      return Promise.resolve();
    },
  });
  const windowPins: PinsBackend = {
    ...backend('window '),
    placesOf: (_file, sheet) => kept.getState().sheets[sheet]?.panes ?? {},
    writePlaces: (_file, sheet, places) => kept.getState().setPlaces(sheet, places),
  };
  return { device, hostPins: backend('panel '), windowPins };
});
const { device } = jest.requireMock<{ device: Map<string, readonly string[]> }>('./pins-host');

const SHEETS = ['sheet-1', 'sheet-2'] as const;

/** Two sheets of five monitors, a Save to file, an Input and a List each: their ids are the same */
function loadSheets(): void {
  const viewport = { x: 0, y: 0, zoom: 1 };
  const empty = (id: string): DocSheet => ({
    ...{ id, displayName: id, nodes: [], edges: [], viewport, hideSpeedNotes: false, frames: [] },
  });
  useSheetsStore.getState().loadAll([empty(SHEETS[0])], SHEETS[0]);
  const sheet = useSheetStore.getState();
  const at = { x: 0, y: 0 };
  for (const kind of ['report', 'hex', 'text', 'tree', 'check', 'save'] as const)
    sheet.addNode({ kind: `monitor.${kind}` }, at);
  sheet.addNode({ kind: 'input' }, at);
  sheet.addNode({ kind: 'input.list' }, at);
  const { nodes, edges } = useSheetStore.getState();
  useSheetsStore.getState().loadAll(
    SHEETS.map(id => ({ ...empty(id), nodes, edges })),
    SHEETS[0]
  );
  resetHistory();
}

const nodes = () => useSheetStore.getState().nodes;

it('holds over random events', async () => {
  await holdsOverRandomEvents({
    tabs: { panel: sidebarTabs, window: windowTabs },
    pins: { panel: hostPins, window: windowPins },
    sidebarWindow,
    sheets: SHEETS,
    load() {
      device.clear();
      useChainsStore.getState().reset();
      useSourceStore.getState().reset();
      useDocStore.getState().set({ path: 'a', hasFile: true, busy: null });
      loadSheets();
      useBmSettings.getState().setSidebarSetting('open', false);
      useBmSettings.getState().setSidebarSetting('windowPanes', []);
      usePanePlaces.setState({ sheets: {} });
    },
    start() {
      Object.assign(sidebarTabs, new ReportTabs(hostPins));
      Object.assign(windowTabs, newWindowTabs());
      return startSidebarSync();
    },
    sheet: () => useSheetsStore.getState().activeId,
    showSheet: id => useSheetsStore.getState().select(id),
    nodes: () => nodes().map(n => n.id),
    monitors: () =>
      nodes()
        .filter(isSidebarMonitor)
        .map(n => n.id),
    select(id, add) {
      useSheetStore.getState().select(id, add);
      return useSheetStore.getState().selected;
    },
    clearSelection: () => useSheetStore.getState().clearSelection(),
    remove(id) {
      useSheetStore.getState().removeNode(id);
      flushHistory();
    },
    undo: () => void applyHistory('undo'),
    showInSidebar: {
      show: showInSidebar,
      panelOpen: () => useBmSettings.getState().sidebar.open,
    },
    edits: {
      nodes: () =>
        nodes()
          .filter(isSidebarInput)
          .map(n => n.id),
      open: { panel: editInSidebar, window: editInWindow },
      here: editInNode,
    },
  });
}, 60_000);
