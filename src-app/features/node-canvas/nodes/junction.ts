import { angleNormal, normalizeAngle, type ConnectionPointDefinition } from '../geometry/ports';

export const JUNCTION_IN = 'in';
export const JUNCTION_OUT = 'out';
export type JunctionPort = typeof JUNCTION_IN | typeof JUNCTION_OUT;

export interface JunctionDirections {
  angleIn: number;
  angleOut: number;
}

export const DEFAULT_JUNCTION_DIRECTIONS: JunctionDirections = { angleIn: 180, angleOut: 0 };
export const JUNCTION_SIZE = 32;
export const JUNCTION_MIN_SEPARATION = 45;

export function junctionPortDefs({
  angleIn,
  angleOut,
}: JunctionDirections): (ConnectionPointDefinition & { id: JunctionPort; angle: number })[] {
  return ([JUNCTION_IN, JUNCTION_OUT] as const).map(id => {
    const angle = id === JUNCTION_IN ? angleIn : angleOut;
    const normal = angleNormal(angle);
    return {
      id,
      type: id === JUNCTION_IN ? 'receiver' : 'transmitter',
      x: (1 + normal.x) / 2,
      y: (1 + normal.y) / 2,
      angle,
    };
  });
}

/** Keep the moving socket on its side of either stop, even across the zero-degree seam. */
export function snapJunctionAngle(angle: number, other: number, step: number): number {
  const snapped = Math.round(angle / step) * step;
  return normalizeAngle(
    Math.max(
      other + JUNCTION_MIN_SEPARATION,
      Math.min(other + 360 - JUNCTION_MIN_SEPARATION, snapped)
    )
  );
}
