/** The lock's model (view-lock-model-test-utils.ts) against BitsMixer's sidebar */
import '@i18n';
import { holdsOverRandomEvents } from '@features/node-canvas/monitor-sidebar/view-lock-model-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { type DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { ReportTabs } from './report-tabs';
import {
  isSidebarMonitor,
  showInSidebar,
  sidebarTabs,
  startSidebarSync,
  windowTabs,
} from './sidebar';
import { sidebarWindow } from './sidebar-window';
import { hostPins, windowPins } from './pins-host';

jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
/** The device: the panel's pins and the window's, each under a key of its own */
jest.mock('./pins-host', () => {
  const device = new Map<string, readonly string[]>();
  const backend = (prefix: string) => ({
    scope: () => 'file',
    read: (_file: string, sheet: string) => Promise.resolve(device.get(prefix + sheet) ?? null),
    write: (_file: string, sheet: string, pins: readonly string[]) => {
      device.set(prefix + sheet, [...pins]);
      return Promise.resolve();
    },
  });
  return { device, hostPins: backend('panel '), windowPins: backend('window ') };
});
const { device } = jest.requireMock<{ device: Map<string, readonly string[]> }>('./pins-host');

const SHEETS = ['sheet-1', 'sheet-2'] as const;

/** Two sheets of five monitors, a Save to file and an operation each: their ids are the same */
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
    },
    start() {
      Object.assign(sidebarTabs, new ReportTabs(hostPins));
      Object.assign(windowTabs, new ReportTabs(windowPins));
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
  });
}, 60_000);
