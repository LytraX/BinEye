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

/**
 * The side a port sits on and faces (task 160): a wire leaves and enters its port along that
 * side's normal. A port's side defaults to `left` or `right` by its x, so every node's own ports
 * stay left and right as they were; a junction node says its sides, and the wires follow them.
 */
export type PortSide = 'left' | 'right' | 'top' | 'bottom';

/** The four sides, in the order a quarter turn (clockwise) carries them: left → top → right → bottom */
export const PORT_SIDES: readonly PortSide[] = ['left', 'top', 'right', 'bottom'];

/** The side's outward normal: down from a bottom side, up into a top side */
export function sideNormal(side: PortSide): Point {
  switch (side) {
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
    case 'top':
      return { x: 0, y: -1 };
    case 'bottom':
      return { x: 0, y: 1 };
  }
}

/** The side a quarter turn (clockwise) carries this one to */
export function turnSide(side: PortSide): PortSide {
  return PORT_SIDES[(PORT_SIDES.indexOf(side) + 1) % 4];
}

/** The side a port with no declared side defaults to: left or right by its relative x */
export function defaultSide(relativeX: number): PortSide {
  return relativeX < 0.5 ? 'left' : 'right';
}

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
  /** An outline of the glyph's shape around it, centred on the anchor: a list of the glyph's type
   * (BitsMixer's `list<T>`, task 131; centred since task 131 fix 1) */
  stacked?: boolean;
  x: number; // 0-1 relative position, negative positions from opposite edge
  y: number; // 0-1 relative position, negative positions from opposite edge
  /**
   * The side this port faces; a wire's handle points along its normal. Absent: `left` or `right`
   * by the x above, as every port was before task 160.
   */
  side?: PortSide;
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
  /** The side the port faces (task 160): the handle points along its normal. `relativeX`'s left/right */
  side?: PortSide;
}
interface CurveOptions {
  maxControlDistance?: number;
  controlProportion?: number;
}

/**
 * The two control points of the cubic curve `getCurvedPath` draws. The handle length rule is
 * unchanged: `min(distance × proportion, maxControlDistance)` of the ends' horizontal distance.
 * The handle directions come from the ports' sides (task 160): each handle runs along its port's
 * side's normal. Without a side, a port is left or right by its `relativeX` — and the curve is
 * exactly the one the canvas drew before sides existed: both handles horizontal, at the ends' y.
 * An end with neither (a dragged wire's free end) follows the other end's side, as it did.
 */
function curveControls(from: CurveEnd, to: CurveEnd, options?: CurveOptions): [Point, Point] {
  const distance = Math.abs(to.x - from.x);
  const proportion = options?.controlProportion ?? 0.5;
  const maxCtrl = options?.maxControlDistance ?? 100;
  const controlDistance = Math.min(distance * proportion, maxCtrl);

  const fromSide =
    from.side ?? (from.relativeX !== undefined ? defaultSide(from.relativeX) : undefined);
  const toSide = to.side ?? (to.relativeX !== undefined ? defaultSide(to.relativeX) : undefined);

  // Start: along its side; with no side at all, to the right, as before
  const n1 = fromSide ? sideNormal(fromSide) : { x: 1, y: 0 };
  const c1 = { x: from.x + n1.x * controlDistance, y: from.y + n1.y * controlDistance };

  if (toSide) {
    const n2 = sideNormal(toSide);
    return [c1, { x: to.x + n2.x * controlDistance, y: to.y + n2.y * controlDistance }];
  }
  if (fromSide) {
    // A free end opposite the start's side: the mirror rule, on any axis
    return [c1, { x: to.x - n1.x * controlDistance, y: to.y - n1.y * controlDistance }];
  }
  // Both ends free (a preview from an unmeasured port): by the horizontal distance, as before
  const cx2 = distance === 0 || to.x >= from.x ? to.x - controlDistance : to.x + controlDistance;
  return [c1, { x: cx2, y: to.y }];
}

/**
 * Generate a curved path between two points for SVG: one cubic, its handles pointed by the ports'
 * sides. Left and right ends (every port that says no side) draw the canvas's original curve.
 */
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
