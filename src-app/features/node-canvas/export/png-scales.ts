/** The PNG export's scales, for every tool's Export menu and settings */
export const PNG_SCALES = [1, 2, 3, 4] as const;
export const DEFAULT_PNG_SCALE = 2;

/** A stored scale, or the default when it isn't one of them */
export function pngScaleOf(value: unknown): number {
  return PNG_SCALES.find(scale => scale === value) ?? DEFAULT_PNG_SCALE;
}
