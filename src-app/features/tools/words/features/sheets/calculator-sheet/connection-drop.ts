import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import type { ConnectionPoint } from '@features/node-canvas/geometry/ports';
import {
  disconnectReceiver,
  edgeTo,
  type Edge,
  type PortRef,
  samePort,
} from '@features/node-canvas/graph/edges';
import {
  getNodeConnectionDefinitions,
  isConnectionValid,
} from '@/words/features/calculator/helpers/connection-helpers';
import { sheetEdges } from '@/words/features/calculator/hooks/sheet-values';
import { isKind } from '@/words/features/calculator/node-types/models';
import { carriesInto, rerouteCarries } from '@/words/features/calculator/node-types/reroute/wires';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';

/** The shown sheet's edges, now (for handlers) */
export function currentEdges() {
  const { sheetId } = useCalculatorStore.getState();
  return sheetEdges(selectCalculatorSheet(useDocumentStore.getState(), sheetId));
}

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
 * on a Reroute that carries a mapper's link, goes by the Number's Mapper port, the only one a mapper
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
  const target = nodes.find(n => n.id === to.node);
  const carries = isKind(target, 'reroute')
    ? rerouteCarries(nodes, edges, target.id)
    : carriesInto(nodes, edges, to);
  if (carries !== 'mapper') return from;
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

/**
 * Connect when the receiver accepts the line, on the sockets it was drawn between; a line dragged
 * off a receiver and not connected elsewhere is disconnected. The wire a receiver has already,
 * dropped on its other socket or drawn again from another one, moves there.
 */
export function handleConnectionDrop({ from, to, pickedUp, sockets }: ConnectionDrop) {
  const { connectNodes, disconnectTransmitterConnection } = useCalculatorStore.getState();
  const sender = to && droppedWire(getCalculatorNodes(), currentEdges(), from, to, pickedUp);

  if (pickedUp && !(to && sender && samePort(pickedUp, to))) {
    disconnectTransmitterConnection(from.node, from.port, pickedUp.node, pickedUp.port);
  }
  if (to && sender) connectNodes(sender.node, sender.port, to.node, to.port, sockets);
}
