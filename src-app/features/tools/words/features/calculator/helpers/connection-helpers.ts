import type { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type {
  ConnectionPoint,
  ConnectionPointDefinition,
} from '@features/node-canvas/geometry/ports';
import { Edge, edgeTo, getNodeLoops, portKey, samePort, wouldCreateLoop } from '../graph/edges';
import type { PortValues } from '../hooks/use-node-values';
import { isKind, modelOf } from '../node-types/models';

// The geometric half moved to the node canvas library (task 110, step 2); these re-exports go in
// step 12. The validity half (Words' data types) stays here.
export {
  getCurvedPath,
  getDistance,
  type ConnectionPoint,
  type ConnectionPointDefinition,
  type PortDescription,
} from '@features/node-canvas/geometry/ports';

/**
 * The ports of a node, from its kind (`ports` in node-types/). Port ids are strings like
 * 'output', 'input-a', 'input-b'.
 */
export function getNodeConnectionDefinitions(node: CalculatorNode): ConnectionPointDefinition[] {
  // A node of an unknown kind has no ports (its edges are kept, not drawn)
  return modelOf(node)?.ports(node) ?? [];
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
