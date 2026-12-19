/**
 * The curve a node canvas draws for a wire between two ports, and whether it passes through a
 * rectangle: what the canvas draws by, and what tells an agent that a wire passes behind a node
 */
import { normalizeAngle } from '@shared/format/common/junction';
import type { Point } from './geometry';
import type { Rect } from './placement';

export function angleNormal(angle: number): Point {
  switch (normalizeAngle(angle)) {
    case 0:
      return { x: 1, y: 0 };
    case 90:
      return { x: 0, y: 1 };
    case 180:
      return { x: -1, y: 0 };
    case 270:
      return { x: 0, y: -1 };
    default: {
      const radians = (angle * Math.PI) / 180;
      return { x: Math.cos(radians), y: Math.sin(radians) };
    }
  }
}

export function defaultPortAngle(relativeX: number): number {
  return relativeX < 0.5 ? 180 : 0;
}

/** A twin faces outwards: up for an input, down for an output */
export function twinAngle(type: 'transmitter' | 'receiver'): number {
  return type === 'receiver' ? 270 : 90;
}

export interface CurveEnd {
  x: number;
  y: number;
  relativeX?: number;
  angle?: number;
  /**
   * A twin socket's end: its handle's length follows the vertical distance between the ends, as
   * a side port's follows the horizontal one
   */
  twin?: boolean;
}
interface CurveOptions {
  maxControlDistance?: number;
  controlProportion?: number;
}

/**
 * The cubic's handles follow the port normals. Each handle's length is a share of the distance
 * along its end's axis, capped: the horizontal distance for a side port or a free end, the vertical
 * one for a twin socket.
 */
function curveControls(from: CurveEnd, to: CurveEnd, options?: CurveOptions): [Point, Point] {
  const distance = Math.abs(to.x - from.x);
  const proportion = options?.controlProportion ?? 0.5;
  const maxCtrl = options?.maxControlDistance ?? 100;
  const controlDistance = Math.min(distance * proportion, maxCtrl);
  const verticalDistance = () => Math.min(Math.abs(to.y - from.y) * proportion, maxCtrl);
  const fromDistance = from.twin ? verticalDistance() : controlDistance;
  const toDistance = to.twin ? verticalDistance() : controlDistance;

  const fromAngle =
    from.angle ?? (from.relativeX !== undefined ? defaultPortAngle(from.relativeX) : undefined);
  const toAngle =
    to.angle ?? (to.relativeX !== undefined ? defaultPortAngle(to.relativeX) : undefined);

  const n1 = angleNormal(fromAngle ?? 0);
  const c1 = { x: from.x + n1.x * fromDistance, y: from.y + n1.y * fromDistance };

  if (toAngle !== undefined) {
    const n2 = angleNormal(toAngle);
    return [c1, { x: to.x + n2.x * toDistance, y: to.y + n2.y * toDistance }];
  }
  if (fromAngle !== undefined) {
    // A free end mirrors the start's normal.
    return [c1, { x: to.x - n1.x * fromDistance, y: to.y - n1.y * fromDistance }];
  }
  // Two free ends face along the horizontal span.
  const cx2 = distance === 0 || to.x >= from.x ? to.x - controlDistance : to.x + controlDistance;
  return [c1, { x: cx2, y: to.y }];
}

/** Draw one cubic between the ports. */
export function getCurvedPath(from: CurveEnd, to: CurveEnd, options?: CurveOptions): string {
  const [c1, c2] = curveControls(from, to, options);
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
}

/** The middle of the curve `getCurvedPath` draws (the cubic at t = 0.5): where a wire's chip sits */
export function getCurveMidpoint(
  from: CurveEnd,
  to: CurveEnd,
  options?: CurveOptions
): { x: number; y: number } {
  const [c1, c2] = curveControls(from, to, options);
  return {
    x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8,
    y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8,
  };
}

/** A cubic: its start, its two handles and its end */
export type Curve = readonly [Point, Point, Point, Point];

/** The curve `getCurvedPath` draws, as its points */
export function curveBetween(from: CurveEnd, to: CurveEnd, options?: CurveOptions): Curve {
  const [c1, c2] = curveControls(from, to, options);
  return [{ x: from.x, y: from.y }, c1, c2, { x: to.x, y: to.y }];
}

/** Past this the halves of a curve are too short to enter a rectangle they only touch */
const SHORT = 1;

/** Whether any part of a curve is inside a rectangle */
export function curveCrosses([a, b, c, d]: Curve, rect: Rect): boolean {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const inside = ({ x, y }: Point) => x > rect.x && x < right && y > rect.y && y < bottom;
  if (inside(a) || inside(d)) return true;
  // A cubic stays within its four points
  const xs = [a.x, b.x, c.x, d.x];
  const ys = [a.y, b.y, c.y, d.y];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (x1 <= rect.x || x0 >= right || y1 <= rect.y || y0 >= bottom) return false;
  if (x1 - x0 < SHORT && y1 - y0 < SHORT) return false;
  const middle = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const [ab, bc, cd] = [middle(a, b), middle(b, c), middle(c, d)];
  const [abc, bcd] = [middle(ab, bc), middle(bc, cd)];
  const half = middle(abc, bcd);
  return curveCrosses([a, ab, abc, half], rect) || curveCrosses([half, bcd, cd, d], rect);
}
