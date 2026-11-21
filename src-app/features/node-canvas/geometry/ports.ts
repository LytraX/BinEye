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
  /** The handles' share of the straight distance between the ends (default 0.5) */
  controlProportion?: number;
  /** The handles' shortest length (default 40 px) */
  minControlDistance?: number;
  /** The handles' longest length (default 250 px) */
  maxControlDistance?: number;
}

/** The curve's defaults (task 120 fix 3): the handles from the whole distance, a floor, a cap */
export const CURVE = {
  proportion: 0.5,
  min: 40,
  max: 250,
  /** A backward wire's port handles: this share of its height (instead of half the distance) */
  backwardHeight: 0.7,
  /** A backward wire's handles at its middle: this share of the straight distance */
  middle: 0.4,
  /** How soon its middle's tangent flattens as it goes back (0: along the line between the ends) */
  flatten: 3,
};

/** A cubic's four points */
export type Cubic = [Point, Point, Point, Point];

/**
 * The cubics a wire draws, from `from` to `to`, in order. The handles at the ports are horizontal,
 * each leaving its port on the port's side (`relativeX` below 0.5: left; else right); `to` without
 * a side (the drag preview's pointer) takes the side facing `from`'s.
 *
 * - **Their length** (task 120 fix 3) is about half the straight distance between the ends,
 *   between a floor and a cap. Only the horizontal distance counted before, so a long steep wire
 *   left its port in a stub.
 * - **A forward wire** is one cubic.
 * - **A backward wire** (its input behind its output, against the ports' sides) must turn round at
 *   both ends. One cubic made thin pointed loops there, so it is an S of two cubics joined at the
 *   middle of the ends (no corner: the join's handles are opposite and equal). The tangent there
 *   flattens as the wire goes further back, so each half is a round C, and its handles there grow
 *   with the distance. Its port handles come from its height. The numbers are `CURVE`'s, tuned by
 *   looking (task 120 fix 3).
 */
export function curveSegments(from: CurveEnd, to: CurveEnd, options?: CurveOptions): Cubic[] {
  const { x: x1, y: y1, relativeX: fromRelX } = from;
  const { x: x2, y: y2, relativeX: toRelX } = to;
  const dx = x2 - x1;
  const dy = y2 - y1;

  // Each handle's direction: +1 right, -1 left
  const out = fromRelX !== undefined && fromRelX < 0.5 ? -1 : 1;
  let into: number;
  if (toRelX !== undefined) into = toRelX < 0.5 ? -1 : 1;
  else if (fromRelX !== undefined) into = -out;
  else into = dx < 0 ? 1 : -1;

  const proportion = options?.controlProportion ?? CURVE.proportion;
  const min = options?.minControlDistance ?? CURVE.min;
  const max = options?.maxControlDistance ?? CURVE.max;
  const distance = Math.hypot(dx, dy);
  const handle = Math.min(Math.max(distance * proportion, min), max);
  const p0 = { x: x1, y: y1 };
  const p3 = { x: x2, y: y2 };

  // How far the end lies behind the start, against the start's direction
  const back = -out * dx;
  if (back <= 0 || into !== -out) {
    return [[p0, { x: x1 + out * handle, y: y1 }, { x: x2 + into * handle, y: y2 }, p3]];
  }
  // Each turn needs room: the port handles come from the height (longer ones made long pointed
  // loops), between the floor and the cap; the middle's handles grow with how far back it goes
  const end = Math.min(Math.max(CURVE.backwardHeight * Math.abs(dy), min), max);
  // The join: the middle of the ends. Its tangent flattens as the wire goes further back
  // (vertical when it barely does, as a forward wire's middle; nearly horizontal far back), so
  // each half is a round C with the height to turn in, not a hook along the line between the ends
  const mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  const steep = Math.abs(dy) / (Math.abs(dy) + CURVE.flatten * back);
  const len = Math.hypot(dx, dy * steep) || 1;
  const k = distance * CURVE.middle;
  const tx = (dx / len) * k;
  const ty = ((dy * steep) / len) * k;
  return [
    [p0, { x: x1 + out * end, y: y1 }, { x: mid.x - tx, y: mid.y - ty }, mid],
    [mid, { x: mid.x + tx, y: mid.y + ty }, { x: x2 + into * end, y: y2 }, p3],
  ];
}

/**
 * Generate a curved path between two points for SVG: one `d` string of one or two cubics
 * @param from Starting point with absolute coordinates and optional relative position (0-1)
 * @param to Ending point with absolute coordinates and optional relative position (0-1)
 */
export function getCurvedPath(from: CurveEnd, to: CurveEnd, options?: CurveOptions): string {
  const segments = curveSegments(from, to, options);
  const [p0] = segments[0];
  return `M ${p0.x} ${p0.y} ${segments
    .map(([, a, b, c]) => `C ${a.x} ${a.y}, ${b.x} ${b.y}, ${c.x} ${c.y}`)
    .join(' ')}`;
}

/** A point of a cubic at `t` (0..1) */
export function cubicAt(points: Readonly<Cubic>, t: number): Point {
  const [a, b, c, d] = points;
  const u = 1 - t;
  const k0 = u * u * u;
  const k1 = 3 * u * u * t;
  const k2 = 3 * u * t * t;
  const k3 = t * t * t;
  return {
    x: k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x,
    y: k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y,
  };
}

/**
 * The middle of the curve `getCurvedPath` draws, where a wire's chip sits: one cubic's point at
 * t = 0.5, or an S's join
 */
export function getCurveMidpoint(
  from: CurveEnd,
  to: CurveEnd,
  options?: CurveOptions
): { x: number; y: number } {
  const segments = curveSegments(from, to, options);
  return segments.length === 1 ? cubicAt(segments[0], 0.5) : segments[1][0];
}
