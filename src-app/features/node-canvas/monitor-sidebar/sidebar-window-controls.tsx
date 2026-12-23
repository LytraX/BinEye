/** What opens a sidebar's own window (sidebar-window.ts): the toolbar's button and the menus' item */
import type { ComponentProps, ReactNode } from 'react';
import { useStore } from 'zustand';
import { ButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuPictureInPicture2 } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { ToolbarIcon } from '../ui/toolbar-icon';
import { hasSidebarWindow, type SidebarWindow } from './sidebar-window';

/**
 * A sheet toolbar's last controls: the sidebar in a window of its own, where the host has one, and
 * the sidebar's toggle (`children`). The button is there whether the panel is open or closed, so a
 * reader finds it without the panel. Other props are the button's
 */
export function SidebarWindowControls({
  sidebarWindow,
  children,
  ...rest
}: {
  sidebarWindow: SidebarWindow;
  children: ReactNode;
} & Omit<ComponentProps<typeof ToolbarIcon>, 'label' | 'children'>) {
  const { t } = useTranslation();
  const inWindow = useStore(sidebarWindow.state, s => s.win !== null);
  if (!hasSidebarWindow) return children;
  // The group rounds the corners of its direct children only
  return (
    <ButtonGroup size="sm" variant="outlined" color="primary">
      <ToolbarIcon
        {...rest}
        label={t(`ui.monitorSidebar.window.${inWindow ? 'showSidebar' : 'openSidebar'}`)}
        shown={inWindow}
        data-keep-value-popover
        onClick={() => sidebarWindow.open()}
      >
        <LuPictureInPicture2 />
      </ToolbarIcon>
      {children}
    </ButtonGroup>
  );
}

/**
 * A monitor's item in its own menu and its tab's: the window opens on it, or the open one shows it.
 * A hook that gives the element, as a menu takes only its own items as children
 */
export function useSidebarWindowItem(
  sidebarWindow: SidebarWindow
): (id: string, close: () => void) => ReactNode {
  const { t } = useTranslation();
  const inWindow = useStore(sidebarWindow.state, s => s.win !== null);
  return function windowItem(id, close) {
    if (!hasSidebarWindow) return null;
    return (
      <ContextMenu.Item
        label={t(`ui.monitorSidebar.window.${inWindow ? 'show' : 'open'}`)}
        onAction={() => {
          // In the click itself: a browser opens a window only there
          sidebarWindow.open(id);
          close();
        }}
      />
    );
  };
}
