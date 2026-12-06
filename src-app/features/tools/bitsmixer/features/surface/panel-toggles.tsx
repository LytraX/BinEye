/**
 * The panels' toggles in the canvas toolbar (UI.md, "The monitor sidebar"): the operations panel's
 * and its search at the row's start, the monitor sidebar's at its far end. A collapsed panel takes
 * no width; the same button opens and closes it, its icon and hover text saying which.
 * - **Search** opens the operations panel with its search box focused (focused again when the
 *   panel is open already).
 * - **The sidebar's toggle** opened from the keys moves the focus into the panel (its active tab, or
 *   the empty panel's text); closed, the focus stays on the toggle.
 * The panels hear these asks through `usePanelAsks`: a count per ask, so the same ask twice is two.
 */
import React from 'react';
import { ButtonGroup, IconButton } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import {
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuPanelRightClose,
  LuPanelRightOpen,
  LuSearch,
} from 'react-icons/lu';
import { create } from 'zustand';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';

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

/** An icon button of the toolbar with its hover text (shown on hover and keyboard focus) */
function ToolbarIcon({
  label,
  children,
  ...rest
}: { label: string; children: React.ReactNode } & React.ComponentProps<typeof IconButton>) {
  return (
    <IconButton aria-label={label} sx={ICON} {...rest}>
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

/** The monitor sidebar's toggle, the toolbar's last control */
export function SidebarToggle() {
  const { t } = useTranslation();
  const open = useBmSettings(s => s.sidebar.open);
  const label = t(open ? 'tools.bitsmixer.sidebar.close' : 'tools.bitsmixer.sidebar.open');
  return (
    <ToolbarIcon
      size="sm"
      variant="outlined"
      color="primary"
      label={label}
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
}
