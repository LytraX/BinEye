import { angleNormal } from '@shared/domain/wire-curve';
import type { ConnectionPointDefinition } from '../geometry/ports';
import { normalizeAngle } from '@shared/format/common/junction';

import {
  JUNCTION_IN,
  JUNCTION_MIN_SEPARATION,
  JUNCTION_OUT,
  type JunctionDirections,
  type JunctionPort,
} from '@shared/format/common/junction';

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
