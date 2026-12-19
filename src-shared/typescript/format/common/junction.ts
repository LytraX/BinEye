export interface JunctionDirections {
  angleIn: number;
  angleOut: number;
}

export const DEFAULT_JUNCTION_DIRECTIONS: JunctionDirections = { angleIn: 180, angleOut: 0 };
export const JUNCTION_MIN_SEPARATION = 45;
export const JUNCTION_IN = 'in';
export const JUNCTION_OUT = 'out';
export type JunctionPort = typeof JUNCTION_IN | typeof JUNCTION_OUT;
/** A junction's dot, as the canvas draws it: its width and its height */
export const JUNCTION_SIZE = 32;

/** Clockwise degrees from the right, normalized to [0). */
export function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

/**
 * A junction's directions as a document gives them: an absent one is the default, and when the two
 * sockets would overlap the input keeps its direction and the output is put beside it.
 */
export function readJunctionDirections(stored: Partial<JunctionDirections>): JunctionDirections {
  const angleIn = normalizeAngle(stored.angleIn ?? DEFAULT_JUNCTION_DIRECTIONS.angleIn);
  const angleOut = normalizeAngle(stored.angleOut ?? DEFAULT_JUNCTION_DIRECTIONS.angleOut);
  const gap = normalizeAngle(angleOut - angleIn);
  if (gap < JUNCTION_MIN_SEPARATION) {
    return { angleIn, angleOut: normalizeAngle(angleIn + JUNCTION_MIN_SEPARATION) };
  }
  if (gap > 360 - JUNCTION_MIN_SEPARATION) {
    return { angleIn, angleOut: normalizeAngle(angleIn - JUNCTION_MIN_SEPARATION) };
  }
  return { angleIn, angleOut };
}
