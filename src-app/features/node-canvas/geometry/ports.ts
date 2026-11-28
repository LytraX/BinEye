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

/** Clockwise degrees from the right, normalized to [0). */
export function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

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
  /** Outline the glyph to show a list of its type. */
  stacked?: boolean;
  x: number; // 0-1 relative position, negative positions from opposite edge
  y: number; // 0-1 relative position, negative positions from opposite edge
  /** Outward wire direction in clockwise degrees from the right. Defaults by x. */
  angle?: number;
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
  angle?: number;
}
interface CurveOptions {
  maxControlDistance?: number;
  controlProportion?: number;
}

/** The cubic's handles follow the port normals and scale with horizontal distance. */
function curveControls(from: CurveEnd, to: CurveEnd, options?: CurveOptions): [Point, Point] {
  const distance = Math.abs(to.x - from.x);
  const proportion = options?.controlProportion ?? 0.5;
  const maxCtrl = options?.maxControlDistance ?? 100;
  const controlDistance = Math.min(distance * proportion, maxCtrl);

  const fromAngle =
    from.angle ?? (from.relativeX !== undefined ? defaultPortAngle(from.relativeX) : undefined);
  const toAngle =
    to.angle ?? (to.relativeX !== undefined ? defaultPortAngle(to.relativeX) : undefined);

  const n1 = angleNormal(fromAngle ?? 0);
  const c1 = { x: from.x + n1.x * controlDistance, y: from.y + n1.y * controlDistance };

  if (toAngle !== undefined) {
    const n2 = angleNormal(toAngle);
    return [c1, { x: to.x + n2.x * controlDistance, y: to.y + n2.y * controlDistance }];
  }
  if (fromAngle !== undefined) {
    // A free end mirrors the start's normal.
    return [c1, { x: to.x - n1.x * controlDistance, y: to.y - n1.y * controlDistance }];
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
