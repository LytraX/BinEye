/** The sidebar's model (sidebar-model-test-utils.ts) against the calculator's */
import '@i18n';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { holdsOverRandomEvents } from '@features/node-canvas/monitor-sidebar/sidebar-model-test-utils';
import {
  applyHistory,
  flushHistory,
  getCalculatorNodes,
  openDocument,
  setActiveSheet,
  useCalculatorStore,
} from '@/words/stores';
import { panelPins, windowPins } from '@/words/stores/monitor-pins';
import { setMonitorsSetting } from '@/words/stores/words-settings';
import { calc, monitorSheets } from './monitor-sidebar-test-utils';
import {
  monitorKindOf,
  monitorTabs,
  newWindowTabs,
  startMonitorTabs,
  windowTabs,
} from './monitor-tabs';
import { sidebarWindow } from './sidebar-window';

const SHEETS = ['sheet-1', 'sheet-2'] as const;

it('holds over random events', async () => {
  const calculator = useCalculatorStore.getState;
  await holdsOverRandomEvents({
    tabs: { panel: monitorTabs, window: windowTabs },
    pins: { panel: panelPins, window: windowPins },
    sidebarWindow,
    sheets: SHEETS,
    load() {
      for (const pins of [panelPins, windowPins])
        for (const sheet of SHEETS) {
          void pins.write('words', sheet, []);
          pins.writePlaces?.('words', sheet, {});
        }
      setMonitorsSetting('windowPanes', []);
      const [{ nodes }] = monitorSheets(...SHEETS);
      openDocument({
        tool: 'words',
        version: 2,
        sheets: SHEETS.map(id => calc(id, nodes)),
      } as never);
      setActiveSheet(SHEETS[0]);
    },
    async openAnother(look) {
      const [{ nodes }] = monitorSheets(...SHEETS);
      const ids = nodes.map(node => (node as { id: string }).id);
      const others = nodes.map((node, i) => ({ ...node, id: ids[(i + 5) % ids.length] }));
      for (const drawn of [others, nodes]) {
        const sheets = SHEETS.map(id => calc(id, drawn));
        openDocument({ tool: 'words', version: 2, sheets } as never);
        look('open');
        for (let i = 0; i < 12; i++) await Promise.resolve();
        look('shown');
      }
      setActiveSheet(SHEETS[0]);
    },
    start() {
      Object.assign(monitorTabs, new SidebarTabs(panelPins));
      Object.assign(windowTabs, newWindowTabs());
      return startMonitorTabs();
    },
    sheet: () => calculator().sheetId,
    showSheet: setActiveSheet,
    nodes: () => getCalculatorNodes().map(node => node.id),
    monitors: () =>
      getCalculatorNodes()
        .filter(monitorKindOf)
        .map(node => node.id),
    select(id, add) {
      calculator().select(id, add);
      return calculator().selected;
    },
    clearSelection: () => calculator().clearSelection(),
    remove(id) {
      calculator().removeNode(id);
      flushHistory();
    },
    undo: () => void applyHistory('undo'),
  });
}, 60_000);
