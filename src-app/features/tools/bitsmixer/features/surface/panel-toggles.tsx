/**
 * The panels' toggles in the canvas toolbar (UI.md, "The monitor sidebar"): the operations panel's
 * and its search at the row's start, the monitor sidebar's at its far end. A collapsed panel takes
 * no width; the same button opens and closes it, its icon and hover text saying which. What's open
 * has its button filled, as the toolbar's toggles (Drag Lock) are while on.
 * - **Search** opens the operations panel with its search box focused (focused again when the
 *   panel is open already).
 * - **The sidebar's toggle** opened from the keys moves the focus into the panel (its active tab, or
 *   the empty panel's text); closed, the focus stays on the toggle.
 * - **The sidebar's window,** before its toggle, where the host has one: opened, or brought to the
 *   front. It's here whether the panel is open or closed, so a reader finds it without the panel.
 * The panels hear these asks through `usePanelAsks`: a count per ask, so the same ask twice is two.
 */
import { ButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuPanelRightClose, LuPanelRightOpen, LuPictureInPicture2 } from 'react-icons/lu';
import { create } from 'zustand';
import { OpsSidebarToggles } from '@features/node-canvas/picker/ops-sidebar-toggles';
import { ToolbarIcon } from '@features/node-canvas/ui/toolbar-icon';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { hasSidebarWindow, openSidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window';
import { useSidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window-state';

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

/**
 * The toolbar's last controls: the monitor sidebar in a window of its own, where the host has one,
 * and the sidebar's toggle. The group rounds the corners of its direct children only
 */
export function SidebarControls() {
  const { t } = useTranslation();
  const open = useBmSettings(s => s.sidebar.open);
  const inWindow = useSidebarWindow(s => s.win !== null);
  const toggle = (
    <ToolbarIcon
      size="sm"
      variant="outlined"
      color="primary"
      label={t(open ? 'tools.bitsmixer.sidebar.close' : 'tools.bitsmixer.sidebar.open')}
      shown={open}
      aria-expanded={open}
      data-keep-value-popover
      data-bm-sidebar-toggle={open ? 'close' : 'open'}
      onClick={e => {
        useBmSettings.getState().setSidebarSetting('open', !open);
        // A click from the keys (Enter or Space) has no pointer position: the focus goes in
        if (!open && e.detail === 0)
          usePanelAsks.setState(s => ({ sidebarFocus: s.sidebarFocus + 1 }));
      }}
    >
      {open ? <LuPanelRightClose /> : <LuPanelRightOpen />}
    </ToolbarIcon>
  );
  if (!hasSidebarWindow) return toggle;
  return (
    <ButtonGroup size="sm" variant="outlined" color="primary">
      <ToolbarIcon
        label={t(`tools.bitsmixer.sidebar.window.${inWindow ? 'showSidebar' : 'openSidebar'}`)}
        shown={inWindow}
        data-keep-value-popover
        data-bm-sidebar-window-button
        onClick={() => openSidebarWindow()}
      >
        <LuPictureInPicture2 />
      </ToolbarIcon>
      {toggle}
    </ButtonGroup>
  );
}
