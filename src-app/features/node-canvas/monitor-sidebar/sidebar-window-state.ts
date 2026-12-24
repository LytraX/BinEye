/**
 * Whether a sidebar's own window is open (sidebar-window.ts opens and closes it), apart from what
 * draws it, so the tabs can ask without loading it. Each tool has its own.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { SidebarTabs } from './sidebar-store';

export interface SidebarWindowState {
  /** The window while it's open */
  win: Window | null;
  /**
   * Which load of the window's page is ready to be drawn into: 0 while one loads, a new number for
   * each
   */
  page: number;
}

export type SidebarWindowStore = UseBoundStore<StoreApi<SidebarWindowState>>;

export function createSidebarWindowState(): SidebarWindowStore {
  return create<SidebarWindowState>(() => ({ win: null, page: 0 }));
}

export function isWindowOpen(state: SidebarWindowStore): boolean {
  const { win } = state.getState();
  // One closed a moment ago is still held
  return win !== null && !win.closed;
}

/** Whether a window is this tool's */
export function isWindowOf(state: SidebarWindowStore): (win: Window) => boolean {
  return win => state.getState().win === win;
}

/**
 * Whose tabs a selection on the canvas goes to: each place's whose view isn't locked, the window's
 * first while it's open
 */
export function followingTabs<Mode extends string>(
  state: SidebarWindowStore,
  { panel, window }: { panel: SidebarTabs<Mode>; window: SidebarTabs<Mode> }
): SidebarTabs<Mode>[] {
  const places = isWindowOpen(state) ? [window, panel] : [panel];
  return places.filter(tabs => !tabs.state.tabs.locked);
}
