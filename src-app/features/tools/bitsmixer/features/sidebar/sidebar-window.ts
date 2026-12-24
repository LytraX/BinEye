/** BitsMixer's sidebar in a window of its own (node-canvas/README.md, "The sidebar's window") */
import { createSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { saveNoticeWindowClosed } from '@/bitsmixer/features/save/save-notice-store';
import { sidebarTabs, windowTabs } from './sidebar';
import { useSidebarWindow } from './sidebar-window-state';

export const sidebarWindow = createSidebarWindow({
  tool: 'bitsmixer',
  state: useSidebarWindow,
  name: 'bineye-sidebar',
  tabs: { panel: sidebarTabs, window: windowTabs },
  place: {
    get: () => useBmSettings.getState().sidebar.windowPlace,
    set: place => useBmSettings.getState().setSidebarSetting('windowPlace', place),
  },
  onClosed: saveNoticeWindowClosed,
});
