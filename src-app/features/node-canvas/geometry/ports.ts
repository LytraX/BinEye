/**
 * Port geometry: what a node declares about each of its ports (where its dot sits, relative to the
 * node's body or anchored to an element inside it), and the curve a line draws between two dots.
 * The engine measures the positions (`engine/node-canvas-engine.ts`); validity (which ports may
 * connect) is each tool's own.
 */
import { normalizeAngle } from '@shared/format/common/junction';
import type { TranslationKey } from '@i18n';
import type { AnchorPositioning } from './anchor-positioning';

/** A point in world (or screen) coordinates */
export interface Point {
  x: number;
  y: number;
}

/** A transmitter sends (an output), a receiver takes one line (an input) */
export type PortType = 'transmitter' | 'receiver';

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

/** A port with a colour of its own (`nodeCanvas.connections.mapper`): a mapper's input */
export type PortSubtype = 'mapper';

/**
 * The shape of a port's dot: it says what the port carries, as each tool means it (BitsMixer:
 * `bytes` a square, `text` a hollow square: a ring in the port's colour with the node's ground
 * inside; Words: one bit a diamond, a Mapper's link a square); a circle by default
 */
export type PortGlyph = 'circle' | 'square' | 'hollowSquare' | 'framedSquare' | 'diamond';

export interface ConnectionPointDefinition extends AnchorPositioning {
  id: string;
  /** Retain the wire endpoint while another marker represents this socket. */
  hidden?: boolean;
  /** Show the hover description in the canvas instead of the browser title. */
  showHoverHint?: boolean;
  type: PortType;
  subType?: PortSubtype;
  /** The dot's shape (a circle when absent) */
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
  /** What's wrong while the kind's own rule has the port invalid (a divisor of zero): the tool's
   * hover says it first */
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

/**
 * A port's twin socket (a tool that turns twins on): a second dot for the same port, on the
 * node's top edge for an input and its bottom edge for an output. The engine measures it as a port
 * of its own under this id; a wire that uses it says so (`EdgeSockets`), its port stays the port.
 */
const TWIN_SUFFIX = '#twin';

/** The engine's id of a port's twin socket */
export function twinPortId(portId: string): string {
  return portId + TWIN_SUFFIX;
}

/** The port an engine port id belongs to, and whether it is the port's twin socket */
export function socketOfPortId(id: string): { port: string; twin: boolean } {
  return id.endsWith(TWIN_SUFFIX)
    ? { port: id.slice(0, -TWIN_SUFFIX.length), twin: true }
    : { port: id, twin: false };
}

/** A twin faces outwards: up for an input, down for an output */
export function twinAngle(type: PortType): number {
  return type === 'receiver' ? 270 : 90;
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
