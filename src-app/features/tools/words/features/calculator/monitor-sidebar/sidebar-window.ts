/** The calculator's sidebar in a window of its own (node-canvas/README.md, "The sidebar's window") */
import { createSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { setMonitorsSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
import { monitorTabs, windowTabs } from './monitor-tabs';
import { useSidebarWindow } from './sidebar-window-state';

export const sidebarWindow = createSidebarWindow({
  tool: 'words',
  state: useSidebarWindow,
  name: 'bineye-words-sidebar',
  tabs: { panel: monitorTabs, window: windowTabs },
  place: {
    get: () => useWordsSettingsStore.getState().sheets.calculator.sidebar.windowPlace,
    set: place => setMonitorsSetting('windowPlace', place),
  },
});
