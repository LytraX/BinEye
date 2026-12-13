import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import type { ConnectionPoint } from '@features/node-canvas/geometry/ports';
import { edgeTo, type PortRef, samePort } from '@features/node-canvas/graph/edges';
import {
  getNodeConnectionDefinitions,
  isConnectionValid,
} from '@/words/features/calculator/helpers/connection-helpers';
import { sheetEdges } from '@/words/features/calculator/hooks/sheet-values';
import { isKind } from '@/words/features/calculator/node-types/models';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';

/** The shown sheet's edges, now (for handlers) */
function currentEdges() {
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
 * The transmitter a wire from `from` connects by: a Number's value dropped on a mapper's input
 * goes by the Number's Mapper port, the only one a mapper takes.
 */
function transmitterFor(nodes: CalculatorNode[], from: PortRef, to: PortRef): PortRef {
  if (getConnectionPoint(nodes, to.node, to.port)?.dataType !== 'mapper') return from;
  const node = nodes.find(n => n.id === from.node);
  if (!isKind(node, 'number')) return from;
  const mapper = getNodeConnectionDefinitions(node).find(def => def.dataType === 'mapper');
  return mapper ? { node: from.node, port: mapper.id } : from;
}

/**
 * Connect when the receiver accepts the line, on the sockets it was drawn between; a line dragged
 * off a receiver and not connected elsewhere is disconnected. The wire a receiver has already,
 * dropped on its other socket or drawn again from another one, moves there.
 */
export function handleConnectionDrop({ from: drawnFrom, to, pickedUp, sockets }: ConnectionDrop) {
  const { connectNodes, disconnectTransmitterConnection } = useCalculatorStore.getState();
  const nodes = getCalculatorNodes();
  const edges = currentEdges();
  const from = to ? transmitterFor(nodes, drawnFrom, to) : drawnFrom;

  const feeding = to && edgeTo(edges, to)?.from;
  if (to && feeding && samePort(feeding, from)) {
    if (pickedUp && !samePort(pickedUp, to)) {
      disconnectTransmitterConnection(drawnFrom.node, drawnFrom.port, pickedUp.node, pickedUp.port);
    }
    connectNodes(from.node, from.port, to.node, to.port, sockets);
    return;
  }

  let connectionMade = false;
  if (to) {
    const fromPoint = getConnectionPoint(nodes, from.node, from.port);
    const toPoint = getConnectionPoint(nodes, to.node, to.port);

    if (fromPoint && toPoint && isConnectionValid(fromPoint, toPoint, nodes, edges)) {
      if (pickedUp) {
        disconnectTransmitterConnection(
          drawnFrom.node,
          drawnFrom.port,
          pickedUp.node,
          pickedUp.port
        );
      }
      connectNodes(fromPoint.nodeId, fromPoint.id, to.node, to.port, sockets);
      connectionMade = true;
    }
  }

  // Dragged off a receiver and dropped elsewhere: disconnect
  if (pickedUp && !connectionMade) {
    disconnectTransmitterConnection(drawnFrom.node, drawnFrom.port, pickedUp.node, pickedUp.port);
  }
}
