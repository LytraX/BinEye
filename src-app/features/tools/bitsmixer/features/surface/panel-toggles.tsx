/**
 * The panels' toggles in the canvas toolbar (UI.md, "The monitor sidebar"): the operations panel's
 * and its search at the row's start, the monitor sidebar's at its far end. A collapsed panel takes
 * no width; the same button opens and closes it, its icon and hover text saying which. What's open
 * has its button filled, as the toolbar's toggles are while on.
 * - **Search** opens the operations panel with its search box focused (focused again when the
 *   panel is open already).
 * - **The sidebar's toggle** opened from the keys moves the focus into the panel (its active tab, or
 *   the empty panel's text); closed, the focus stays on the toggle.
 * - **The sidebar's window,** before its toggle (sidebar-window-controls.tsx).
 * The panels hear these asks through `usePanelAsks`: a count per ask, so the same ask twice is two.
 */
import { create } from 'zustand';
import { MonitorSidebarToggle } from '@features/node-canvas/monitor-sidebar/monitor-sidebar-toggle';
import { SidebarWindowControls } from '@features/node-canvas/monitor-sidebar/sidebar-window-controls';
import { OpsSidebarToggles } from '@features/node-canvas/picker/ops-sidebar-toggles';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { sidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window';

/** What the toolbar asked the panels for, each a count of the asks */
export const usePanelAsks = create<{ search: number; sidebarFocus: number }>(() => ({
  search: 0,
  sidebarFocus: 0,
}));

/** Opens the operations panel with its search box focused */
export function askPickerSearch(): void {
  useBmSettings.getState().setPickerSetting('open', true);
  usePanelAsks.setState(s => ({ search: s.search + 1 }));
}

/** The operations panel's toggle and its search, the toolbar's first controls */
export function PickerToggles() {
  const open = useBmSettings(s => s.picker.open);
  return (
    <OpsSidebarToggles
      open={open}
      onOpenChange={next => useBmSettings.getState().setPickerSetting('open', next)}
      onSearch={askPickerSearch}
    />
  );
}

/** The toolbar's last controls: the monitor sidebar in a window of its own, and its toggle */
export function SidebarControls() {
  const open = useBmSettings(s => s.sidebar.open);
  return (
    <SidebarWindowControls sidebarWindow={sidebarWindow} data-bm-sidebar-window-button>
      <MonitorSidebarToggle
        open={open}
        onOpenChange={next => useBmSettings.getState().setSidebarSetting('open', next)}
        onFocusAsk={() => usePanelAsks.setState(s => ({ sidebarFocus: s.sidebarFocus + 1 }))}
      />
    </SidebarWindowControls>
  );
}
