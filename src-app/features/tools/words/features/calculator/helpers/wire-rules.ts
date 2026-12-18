/**
 * Whether a wire may go from one port of a calculator sheet to another, as the canvas lets it drop:
 * plain functions of the nodes and the wires, which the canvas and the MCP server's edits ask
 */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionPoint } from '@features/node-canvas/geometry/ports';
import {
  disconnectReceiver,
  edgeTo,
  type Edge,
  type PortRef,
  samePort,
} from '@shared/domain/edges';
import {
  getNodeConnectionDefinitions,
  isConnectionValid,
} from '@/words/features/calculator/helpers/connection-helpers';
import { isKind } from '@/words/features/calculator/node-types/models';
import { carriesInto } from '@/words/features/calculator/node-types/reroute/wires';

function getConnectionPoint(
  nodes: CalculatorNode[],
  nodeId: string,
  pointId: string
): ConnectionPoint | null {
  const node = nodes.find(n => n.id === nodeId);
  const def = node && getNodeConnectionDefinitions(node).find(d => d.id === pointId);
  return def ? { ...def, nodeId, absoluteX: 0, absoluteY: 0 } : null;
}

/**
 * The transmitter a wire from `from` connects by: a Number's value dropped on a mapper's input, or
 * on a Reroute that feeds one, goes by the Number's Mapper port, the only one a mapper
 * takes.
 */
function transmitterFor(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  from: PortRef,
  to: PortRef
): PortRef {
  const node = nodes.find(n => n.id === from.node);
  if (!isKind(node, 'number')) return from;
  if (carriesInto(nodes, edges, to) !== 'mapper') return from;
  const mapper = getNodeConnectionDefinitions(node).find(def => def.dataType === 'mapper');
  return mapper ? { node: from.node, port: mapper.id } : from;
}

/**
 * What letting a wire from `from` go on `to` connects: the port it leaves, or `null` when `to`
 * refuses it. The drop and the look of a port while a wire is over it both ask here.
 * `pickedUp` is the receiver the wire was dragged off, which loses it.
 */
export function droppedWire(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  from: PortRef,
  to: PortRef,
  pickedUp: PortRef | null
): PortRef | null {
  const left = pickedUp ? disconnectReceiver(edges, pickedUp) : edges;
  const sender = transmitterFor(nodes, left, from, to);
  // The wire it has already: only its sockets change
  const feeding = edgeTo(edges, to)?.from;
  if (feeding && samePort(feeding, sender)) return sender;

  const fromPoint = getConnectionPoint(nodes, sender.node, sender.port);
  const toPoint = getConnectionPoint(nodes, to.node, to.port);
  return fromPoint && toPoint && isConnectionValid(fromPoint, toPoint, nodes, left) ? sender : null;
}
