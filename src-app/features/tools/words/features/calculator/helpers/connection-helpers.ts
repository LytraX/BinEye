import type { TranslationKey } from '@i18n';
import { Point } from '@shared/tools/words/domain/sheet';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorConnectionPointType,
  CalculatorConnectionId,
  CalculatorConnectionPointSubtype,
} from '@shared/tools/words/domain/nodes';
import { AnchorPositioning } from '../types/anchor-positioning';
import { Edge, edgeTo, getNodeLoops, portKey, samePort, wouldCreateLoop } from '../graph/edges';
import type { PortValues } from '../hooks/use-node-values';
import { isKind, modelOf } from '../node-types/models';

export interface ConnectionPointDefinition extends AnchorPositioning {
  id: CalculatorConnectionId;
  type: CalculatorConnectionPointType;
  subType?: CalculatorConnectionPointSubtype;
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

/**
 * The ports of a node, from its kind (`ports` in node-types/). Port ids are strings like
 * 'output', 'input-a', 'input-b'.
 */
export function getNodeConnectionDefinitions(node: CalculatorNode): ConnectionPointDefinition[] {
  // A node of an unknown kind has no ports (its edges are kept, not drawn)
  return modelOf(node)?.ports(node) ?? [];
}

export function getDistance(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Generate a curved path between two points for SVG
 * @param from Starting point with absolute coordinates and optional relative position (0-1)
 * @param to Ending point with absolute coordinates and optional relative position (0-1)
 */
export function getCurvedPath(
  from: { x: number; y: number; relativeX?: number },
  to: { x: number; y: number; relativeX?: number },
  options?: { maxControlDistance?: number; controlProportion?: number }
): string {
  const { x: x1, y: y1, relativeX: fromRelX } = from;
  const { x: x2, y: y2, relativeX: toRelX } = to;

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

  const cy1 = y1;
  const cy2 = y2;

  return `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
}

/**
 * Check if a connection would be valid
 */
export function isConnectionValid(
  fromPoint: ConnectionPoint,
  toPoint: ConnectionPoint,
  nodes: CalculatorNode[],
  edges: readonly Edge[]
): boolean {
  // Must be transmitter to receiver
  if (fromPoint.type !== 'transmitter' || toPoint.type !== 'receiver') {
    return false;
  }

  // Cannot connect to self
  if (fromPoint.nodeId === toPoint.nodeId) {
    return false;
  }

  // Validate data types match if both are defined
  if (fromPoint.dataType && toPoint.dataType && fromPoint.dataType !== toPoint.dataType) {
    return false;
  }

  // Validate bit resolution matches if defined
  if (fromPoint.bitResolution && toPoint.bitResolution) {
    const fromNode = nodes.find(n => n.id === fromPoint.nodeId);
    if (isKind(fromNode, 'number')) {
      // For number nodes, check the actual bit resolution
      // For now, we'll use the defined bit resolution
      if (fromPoint.bitResolution !== toPoint.bitResolution) {
        return false;
      }
    }
  }

  const from = { node: fromPoint.nodeId, port: fromPoint.id };
  const to = { node: toPoint.nodeId, port: toPoint.id };

  // The transmitter must exist, and the same connection must not exist already
  if (!nodes.some(n => n.id === from.node)) return false;
  const existing = edgeTo(edges, to);
  if (existing && samePort(existing.from, from)) {
    return false;
  }

  // Would close a loop: the receiver already feeds the transmitter
  if (wouldCreateLoop(edges, from, to)) {
    return false;
  }

  return true;
}

export interface InvalidPortsContext {
  /** Port values per node (from computeNodeValues) */
  portValues: ReadonlyMap<string, PortValues>;
  /** Bit resolution per Number node (from computeNodeValues) */
  nodeBitResolutions: Map<string, BitIntResolution>;
  /** Sheets that Number Link nodes can reference, by sheet id */
  references: { has(sheetId: string): boolean };
}

/**
 * Keys (`portKey`) of every port whose connection can't carry a meaningful value. Computed
 * once per change; drives red dots and red lines (a line is red when its receiver port is in the set).
 *
 * A port is invalid when:
 * - its node's own rules say so (Color32 mapper sources, Integer Words outputs that don't exist for
 *   the input width, a Color RGBA input that isn't 32-bit, a Number Link whose sheet is missing);
 * - it receives a connection that is part of a loop;
 * - it receives from an invalid transmitter port.
 */
export function getInvalidPorts(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  context: InvalidPortsContext
): Set<string> {
  const invalid = new Set<string>();

  // The kinds' own rules
  for (const node of nodes) {
    for (const port of modelOf(node)?.invalidPorts?.(node, { nodes, edges, ...context }) ?? []) {
      invalid.add(portKey({ node: node.id, port }));
    }
  }

  const loops = getNodeLoops(edges);

  for (const { from, to } of edges) {
    const fromLoop = loops.get(from.node);
    const isLoopEdge = fromLoop !== undefined && fromLoop === loops.get(to.node);

    if (isLoopEdge || invalid.has(portKey(from))) {
      invalid.add(portKey(to));
    }
  }

  return invalid;
}
