export interface JunctionDirections {
  angleIn: number;
  angleOut: number;
}

export const DEFAULT_JUNCTION_DIRECTIONS: JunctionDirections = { angleIn: 180, angleOut: 0 };
export const JUNCTION_MIN_SEPARATION = 45;

/** Clockwise degrees from the right, normalized to [0). */
export function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}
