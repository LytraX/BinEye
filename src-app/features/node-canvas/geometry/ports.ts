/**
 * Port geometry: what a node declares about each of its ports (where its dot sits, relative to the
 * node's body or anchored to an element inside it), and the curve a line draws between two dots.
 * The engine measures the positions (`engine/node-canvas-engine.ts`); validity (which ports may
 * connect) is each tool's own.
 */
import type { TranslationKey } from '@i18n';
import type { AnchorPositioning } from './anchor-positioning';

/** A point in world (or screen) coordinates */
export interface Point {
  x: number;
  y: number;
}

/** A transmitter sends (an output), a receiver takes one line (an input) */
export type PortType = 'transmitter' | 'receiver';

/** A port drawn as a diamond: a mapper's port */
export type PortSubtype = 'mapper';

/**
 * The shape of a port's dot, when a tool's ports say their value's type by it (BitsMixer:
 * bitsmixer-nodes.md 4.1, `bytes` a square, `text` a hollow square: a ring in the port's colour
 * with the node's ground inside); a circle by default
 */
export type PortGlyph = 'circle' | 'square' | 'hollowSquare' | 'framedSquare' | 'diamond';

export interface ConnectionPointDefinition extends AnchorPositioning {
  id: string;
  type: PortType;
  subType?: PortSubtype;
  /** The dot's shape (a circle when absent; a mapper's is a diamond) */
  glyph?: PortGlyph;
  /** Drawn as an outline: a port that may be wired and isn't (BitsMixer's parameter ports) */
  hollow?: boolean;
  /** An outline of the glyph's shape around it, centred on the anchor: a list of the glyph's type
   * (BitsMixer's `list<T>`, task 131; centred since task 131 fix 1) */
  stacked?: boolean;
  x: number; // 0-1 relative position, negative positions from opposite edge
  y: number; // 0-1 relative position, negative positions from opposite edge
  dataType?: string;
  bitResolution?: number; // Expected bit resolution (8, 16, 32, 64) for validation
  label?: string; // 'a', 'b', 'c', etc. for inputs/outputs
  /** The port's long name, shown as the dot's tooltip */
  description?: PortDescription;
  /** The dot's tooltip while the port is invalid (a divisor of zero); `description` otherwise */
  invalidDescription?: PortDescription;
}

/** A port's long name: an i18n key and its interpolation values (models don't translate) */
export interface PortDescription {
  key: TranslationKey;
  values?: Record<string, string | number>;
}

export interface ConnectionPoint extends ConnectionPointDefinition {
  nodeId: string;
  absoluteX: number;
  absoluteY: number;
}

export function getDistance(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

interface CurveEnd {
  x: number;
  y: number;
  relativeX?: number;
}
interface CurveOptions {
  maxControlDistance?: number;
  controlProportion?: number;
}

/** The two control points' x of the cubic curve `getCurvedPath` draws (their y are the ends') */
function curveControls(from: CurveEnd, to: CurveEnd, options?: CurveOptions): [number, number] {
  const { x: x1, relativeX: fromRelX } = from;
  const { x: x2, relativeX: toRelX } = to;

  const dx = x2 - x1;
  const distance = Math.abs(dx);
  const proportion = options?.controlProportion ?? 0.5;
  const maxCtrl = options?.maxControlDistance ?? 100;
  const controlDistance = Math.min(distance * proportion, maxCtrl);

  // Determine control point directions based on relative position (0-1)
  // If relativeX is close to 0, point is on LEFT, extend control to LEFT
  // If relativeX is close to 1, point is on RIGHT, extend control to RIGHT
  // Default behavior (no relativeX): assume left-to-right (transmitter on left, receiver on right)

  let cx1: number;
  let cx2: number;

  if (fromRelX !== undefined) {
    // Use position-based anchoring for start point
    cx1 = fromRelX < 0.5 ? x1 - controlDistance : x1 + controlDistance;
  } else {
    // Default: extend to the right
    cx1 = x1 + controlDistance;
  }

  if (toRelX !== undefined) {
    // Use position-based anchoring for end point
    cx2 = toRelX < 0.5 ? x2 - controlDistance : x2 + controlDistance;
  } else {
    // When toRelX is undefined (e.g., mouse position), extend in opposite direction of start point
    // This creates a natural curve without bias toward any specific connection direction
    if (fromRelX !== undefined) {
      // Mirror the start point's direction for natural curve
      cx2 = fromRelX < 0.5 ? x2 + controlDistance : x2 - controlDistance;
    } else {
      // Both undefined - use horizontal position to determine direction
      cx2 = dx < 0 ? x2 + controlDistance : x2 - controlDistance;
    }
  }
  return [cx1, cx2];
}

/**
 * Generate a curved path between two points for SVG
 * @param from Starting point with absolute coordinates and optional relative position (0-1)
 * @param to Ending point with absolute coordinates and optional relative position (0-1)
 */
export function getCurvedPath(from: CurveEnd, to: CurveEnd, options?: CurveOptions): string {
  const [cx1, cx2] = curveControls(from, to, options);
  return `M ${from.x} ${from.y} C ${cx1} ${from.y}, ${cx2} ${to.y}, ${to.x} ${to.y}`;
}

/** The middle of the curve `getCurvedPath` draws (the cubic at t = 0.5): where a wire's chip sits */
export function getCurveMidpoint(
  from: CurveEnd,
  to: CurveEnd,
  options?: CurveOptions
): { x: number; y: number } {
  const [cx1, cx2] = curveControls(from, to, options);
  return { x: (from.x + 3 * cx1 + 3 * cx2 + to.x) / 8, y: (from.y + to.y) / 2 };
}
