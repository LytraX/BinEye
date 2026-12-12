/**
 * The operations sidebar's settings: their defaults, their limits, and the reading of stored ones.
 * Each tool keeps its own, in its settings store.
 */

/** A number's limits and its default */
export interface Bounds {
  min: number;
  max: number;
  default: number;
}

/** The sidebar's width: its limits and its default, in CSS pixels */
export const OPS_SIDEBAR_WIDTH = { min: 200, max: 420, default: 232 } as const;

export interface OpsSidebarSettings {
  /** Its width, `OPS_SIDEBAR_WIDTH.min` to `.max` */
  width: number;
  /** Open (`true`), or closed: it takes no room then */
  open: boolean;
  /** The keys of the groups folded: one not listed is open */
  folded: string[];
  /** The entries pinned, by their keys, in the order they were pinned: none by default */
  pinned: string[];
}

/** Changes one of the settings */
export type SetOpsSidebarSetting = <K extends keyof OpsSidebarSettings>(
  key: K,
  value: OpsSidebarSettings[K]
) => void;

export function defaultOpsSidebarSettings(): OpsSidebarSettings {
  return { width: OPS_SIDEBAR_WIDTH.default, open: true, folded: [], pinned: [] };
}

/** A number clamped to the limits, the default for anything else */
export function readBounded(value: unknown, limits: Bounds): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return limits.default;
  return Math.min(limits.max, Math.max(limits.min, Math.round(value)));
}

/** The stored folded groups, or pins: the strings of an array, once each; none for anything else */
export function readFolded(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((key): key is string => typeof key === 'string'))];
}

/** The stored settings within their limits */
export function readOpsSidebarSettings<S extends OpsSidebarSettings>(value: S): S {
  return {
    ...value,
    width: readBounded(value.width, OPS_SIDEBAR_WIDTH),
    folded: readFolded(value.folded),
    pinned: readFolded(value.pinned),
  };
}
