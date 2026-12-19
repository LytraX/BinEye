import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import type { PortType } from '@features/node-canvas/geometry/ports';
import { type Edge, portKey, type PortRef, samePort } from '@shared/domain/edges';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import { sheetEdges } from '@/words/features/calculator/hooks/sheet-values';
import { droppedWire } from '@/words/features/calculator/helpers/wire-rules';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';

/** The shown sheet's edges, now (for handlers) */
export function currentEdges() {
  const { sheetId } = useCalculatorStore.getState();
  return sheetEdges(selectCalculatorSheet(useDocumentStore.getState(), sheetId));
}

/** The port of a sheet with the key `key`, on the side a wire from a `from` port goes to */
function portOfKey(nodes: CalculatorNode[], key: string, from: PortType): PortRef | null {
  for (const node of nodes) {
    for (const def of getNodeConnectionDefinitions(node)) {
      const ref = { node: node.id, port: def.id };
      if (portKey(ref) === key) return def.type === from ? null : ref;
    }
  }
  return null;
}

/** The port a dragged wire is over, and whether letting the wire go there would connect it */
export interface HoveredPort {
  nodeId: string;
  /** The port's key */
  key: string;
  takes: boolean;
}

/** `key` is the hovered port's; `null` over none, or over a port of the dragged one's own side */
export function hoveredPortOf(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  drag: ConnectionState | null,
  key: string | null
): HoveredPort | null {
  const target = drag && key !== null ? portOfKey(nodes, key, drag.type) : null;
  if (!drag || !target || key === null) return null;
  const dragged = { node: drag.nodeId, port: drag.pointId };
  const { originalReceiverNodeId: node, originalReceiverPointId: port } = drag;
  const pickedUp = node !== undefined && port !== undefined ? { node, port } : null;
  const wire =
    drag.type === 'receiver'
      ? droppedWire(nodes, edges, target, dragged, null)
      : droppedWire(nodes, edges, dragged, target, pickedUp);
  return { nodeId: target.node, key, takes: wire !== null };
}

/** The invalid ports of the hovered port's node while the wire is over it: that port is drawn by the
 * answer alone, not by what is wrong with the wire it has, which this one would replace */
export function withHoveredPort(
  invalid: ReadonlySet<string>,
  { key, takes }: HoveredPort
): ReadonlySet<string> {
  if (invalid.has(key) === !takes) return invalid;
  const ports = new Set(invalid);
  if (takes) ports.delete(key);
  else ports.add(key);
  return ports;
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
