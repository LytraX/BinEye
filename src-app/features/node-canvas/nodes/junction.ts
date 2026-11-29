import { angleNormal, normalizeAngle, type ConnectionPointDefinition } from '../geometry/ports';

export const JUNCTION_IN = 'in';
export const JUNCTION_OUT = 'out';
export const JUNCTION_SIZE = 32;
export type JunctionPort = typeof JUNCTION_IN | typeof JUNCTION_OUT;

export {
  DEFAULT_JUNCTION_DIRECTIONS,
  JUNCTION_MIN_SEPARATION,
  type JunctionDirections,
} from '@shared/format/common/junction';
import { JUNCTION_MIN_SEPARATION, type JunctionDirections } from '@shared/format/common/junction';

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
