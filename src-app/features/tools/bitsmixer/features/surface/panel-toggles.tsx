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
import React from 'react';
import { ButtonGroup, IconButton } from '@mui/joy';
import type { Theme } from '@mui/joy/styles';
import { useTranslation } from 'react-i18next';
import {
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuPanelRightClose,
  LuPanelRightOpen,
  LuPictureInPicture2,
  LuSearch,
} from 'react-icons/lu';
import { create } from 'zustand';
import { HoverHint } from '@ui/controls/hint-tooltip';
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

/** The toggles' width: narrow, so the row fits the canvas's 240 px at its narrowest */
const ICON = { position: 'relative', minWidth: 28, width: 28 } as const;

/** Joy's look of a pressed outlined button, what its toggle group gives one that's on */
const on = (theme: Theme) => ({
  ...ICON,
  '&, &:hover': theme.variants.outlinedActive?.primary,
});

/**
 * An icon button of the toolbar with its hover text (shown on hover and keyboard focus), filled
 * while what it opens is open
 */
function ToolbarIcon({
  label,
  shown = false,
  children,
  ...rest
}: {
  label: string;
  shown?: boolean;
  children: React.ReactNode;
} & React.ComponentProps<typeof IconButton>) {
  return (
    <IconButton
      aria-label={label}
      sx={shown ? on : ICON}
      data-bm-shown={shown || undefined}
      {...rest}
    >
      {children}
      <HoverHint hint={() => label} />
    </IconButton>
  );
}

/** The operations panel's toggle and its search, the toolbar's first controls */
export function PickerToggles() {
  const { t } = useTranslation();
  const open = useBmSettings(s => s.picker.open);
  const label = t(open ? 'tools.bitsmixer.picker.close' : 'tools.bitsmixer.picker.open');
  return (
    <ButtonGroup size="sm" variant="outlined" color="primary" data-bm-picker-toggles>
      <ToolbarIcon
        label={label}
        shown={open}
        aria-expanded={open}
        data-keep-value-popover
        data-bm-picker-toggle={open ? 'close' : 'open'}
        onClick={() => useBmSettings.getState().setPickerSetting('open', !open)}
      >
        {open ? <LuPanelLeftClose /> : <LuPanelLeftOpen />}
      </ToolbarIcon>
      <ToolbarIcon
        label={t('tools.bitsmixer.picker.search')}
        data-bm-picker-search-button
        onClick={askPickerSearch}
      >
        <LuSearch />
      </ToolbarIcon>
    </ButtonGroup>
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
