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
  /**
   * Where its own window was left: `[x, y, width, height]`, the whole window with its frame, in the
   * screens' pixels (the page's zoom aside); empty until it's been moved or resized
   */
  windowPlace: number[];
}

export function defaultMonitorSidebarSettings(): MonitorSidebarSettings {
  return { width: SIDEBAR_WIDTH.default, open: false, windowPlace: [] };
}

/** A desktop's coordinates and sizes are within this */
const PLACE_LIMIT = 1e6;

/** The stored place of the sidebar's window: four whole numbers with a size, or none */
function readPlace(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== 4) return [];
  const usable = value.every(
    n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= PLACE_LIMIT
  );
  const place = usable ? (value as number[]).map(Math.round) : [];
  return place[2] > 0 && place[3] > 0 ? place : [];
}

/** The stored settings within their limits */
export function readMonitorSidebarSettings<S extends MonitorSidebarSettings>(value: S): S {
  return {
    ...value,
    width: readBounded(value.width, SIDEBAR_WIDTH),
    windowPlace: readPlace(value.windowPlace),
  };
}
