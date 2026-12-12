/**
 * Whether the sidebar's own window is open (sidebar-window.ts opens and closes it), apart from what
 * draws it, so the tabs can ask without loading it.
 */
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

export function isSidebarWindowOpen(): boolean {
  const { win } = useSidebarWindow.getState();
  // One closed a moment ago is still held
  return win !== null && !win.closed;
}
