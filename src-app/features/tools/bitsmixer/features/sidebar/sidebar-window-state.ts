/**
 * Whether the sidebar's own window is open (sidebar-window.ts opens and closes it), apart from what
 * draws it, so the tabs can ask without loading it.
 */
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';

export interface SidebarWindowState {
  /** The window while it's open */
  win: Window | null;
  /**
   * Which load of the window's page is ready to be drawn into: 0 while one loads, a new number for
   * each
   */
  page: number;
}

export const useSidebarWindow = create<SidebarWindowState>(() => ({ win: null, page: 0 }));

/** The words a monitor's menus use for the window: it opens, or the open one shows the monitor */
export function useInWindowLabel(): string {
  const { t } = useTranslation();
  const open = useSidebarWindow(s => s.win !== null);
  return t(`tools.bitsmixer.sidebar.window.${open ? 'show' : 'open'}`);
}

export function isSidebarWindowOpen(): boolean {
  const { win } = useSidebarWindow.getState();
  // One closed a moment ago is still held
  return win !== null && !win.closed;
}
