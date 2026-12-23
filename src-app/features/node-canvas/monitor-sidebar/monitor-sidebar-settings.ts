/** The monitor sidebar's settings: each tool keeps its own, in its settings store */
import { readBounded } from '../picker/ops-sidebar-settings';

/**
 * The sidebar's preferred width: its limits and its default, in CSS pixels. It's shown narrower,
 * down to the minimum, while the canvas needs the room (side-panel.tsx)
 */
export const SIDEBAR_WIDTH = { min: 280, max: 1200, default: 480 } as const;

export interface MonitorSidebarSettings {
  /** Its preferred width, `SIDEBAR_WIDTH.min` to `.max` */
  width: number;
  /** Open, or closed (the default): it takes no room then */
  open: boolean;
}

export function defaultMonitorSidebarSettings(): MonitorSidebarSettings {
  return { width: SIDEBAR_WIDTH.default, open: false };
}

/** The stored settings within their limits */
export function readMonitorSidebarSettings<S extends MonitorSidebarSettings>(value: S): S {
  return { ...value, width: readBounded(value.width, SIDEBAR_WIDTH) };
}
