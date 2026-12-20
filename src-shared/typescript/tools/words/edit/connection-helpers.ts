import type { BitIntResolution } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type {
  ConnectionPoint,
  ConnectionPointDefinition,
  PortDescription,
} from '@shared/domain/ports';
import {
  Edge,
  edgeTo,
  getNodeLoops,
  portKey,
  type PortRef,
  samePort,
  wouldCreateLoop,
} from '@shared/domain/edges';
import type { PortValues } from '@shared/tools/words/node-values';
import { isKind, modelOf } from '@shared/tools/words/node-types/models';
import { JUNCTION_IN, JUNCTION_OUT } from '@shared/format/common/junction';
import {
  carriesFrom,
  carriesInto,
  sourceEdges,
} from '@shared/tools/words/node-types/reroute/wires';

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

  // A Reroute's sockets have no type of their own: what its wire starts at and what it feeds must
  // be the same thing, a number or a mapper's link
  const sends = carriesFrom(nodes, edges, from);
  const takes = carriesInto(nodes, edges, to);
  if (sends && takes && (sends === 'mapper') !== (takes === 'mapper')) {
    return false;
  }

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
 * - it receives from an invalid transmitter port, through any number of Reroutes: a Reroute passes
 *   the red on, so both its sockets have it.
 */
export function getInvalidPorts(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  context: InvalidPortsContext
): Set<string> {
  const invalid = new Set<string>();
  const wires = sourceEdges(nodes, edges);

  // The kinds' own rules, on each input's real source
  for (const node of nodes) {
    const own = modelOf(node)?.invalidPorts?.(node, { nodes, edges: wires, ...context }) ?? [];
    for (const port of own) {
      invalid.add(portKey({ node: node.id, port }));
    }
  }

  const sources = new Map(wires.map(({ from, to }) => [portKey(to), portKey(from)]));
  const reroutes = new Set(nodes.filter(node => isKind(node, 'reroute')).map(node => node.id));
  const loops = getNodeLoops(edges);
  const fromInvalid: PortRef[] = [];

  for (const { from, to } of edges) {
    const fromLoop = loops.get(from.node);
    const isLoopEdge = fromLoop !== undefined && fromLoop === loops.get(to.node);
    const source = sources.get(portKey(to));
    const isSourceInvalid = source !== undefined && invalid.has(source);

    if (isSourceInvalid && reroutes.has(to.node)) {
      fromInvalid.push({ node: to.node, port: JUNCTION_OUT });
    }
    if (isLoopEdge || isSourceInvalid) {
      invalid.add(portKey(to));
    }
  }
  for (const port of fromInvalid) invalid.add(portKey(port));

  return invalid;
}

/**
 * Why a port of `getInvalidPorts` is in it; `undefined` for a port that isn't. A source that is
 * invalid itself comes first, as it's the one to repair and what the port's own rule sees is made
 * of it, then the rule, then the loop.
 *
 * @param invalidPorts - `getInvalidPorts` of the same nodes, edges and context
 */
export function invalidPortReason(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  context: InvalidPortsContext,
  invalidPorts: ReadonlySet<string>,
  ref: PortRef
): PortDescription | undefined {
  const node = nodes.find(n => n.id === ref.node);
  if (!node || !invalidPorts.has(portKey(ref))) return undefined;

  const wires = sourceEdges(nodes, edges);
  // A Reroute sends on what is on its input, so both its sockets have the input's source
  const input = isKind(node, 'reroute') ? { node: node.id, port: JUNCTION_IN } : ref;
  const source = edgeTo(wires, input)?.from;
  if (source && invalidPorts.has(portKey(source))) {
    return { key: 'tools.words.nodes.invalid.source' };
  }

  const model = modelOf(node);
  const validity = { nodes, edges: wires, ...context };
  return model?.invalidPorts?.(node, validity).includes(ref.port)
    ? model.invalidReason?.(node, ref.port, validity)
    : { key: 'tools.words.nodes.invalid.loop' };
}
