/**
 * Port geometry: what a node declares about each of its ports (where its dot sits, relative to the
 * node's body or anchored to an element inside it). The curve a line draws between two dots is
 * `@shared/domain/wire-curve.ts`. The engine measures the positions
 * (`engine/node-canvas-engine.ts`); validity (which ports may connect) is each tool's own.
 */
import type { Point } from '@shared/domain/geometry';
import type { TranslationKey } from '@i18n';
import type { AnchorPositioning } from './anchor-positioning';

/** A transmitter sends (an output), a receiver takes one line (an input) */
export type PortType = 'transmitter' | 'receiver';

/** A port with a colour of its own (`nodeCanvas.connections.mapper`): a mapper's input */
export type PortSubtype = 'mapper';

/**
 * The shape of a port's dot: it says what the port carries, as each tool means it (BitsMixer:
 * `bytes` a square, `text` a hollow square: a ring in the port's colour with the node's ground
 * inside; Words: one bit a diamond, a Mapper's link a square); a circle by default
 */
export type PortGlyph =
  | 'circle'
  | 'square'
  | 'hollowSquare'
  | 'framedSquare'
  | 'halfSquare'
  | 'diamond';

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

export function getDistance(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}
