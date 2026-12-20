import type { PortType } from '@shared/domain/ports';
import { samePort, type Edge } from '@shared/domain/edges';

/** The connection being dragged: from an output, an empty input, or a picked-up source */
export interface ConnectionState {
  nodeId: string;
  pointId: string;
  type: PortType;
  /** The drag starts at the port's twin socket */
  twin?: true;
  // Track original connection when dragging from a receiver
  originalReceiverNodeId?: string;
  originalReceiverPointId?: string;
  /** The picked-up wire was on its receiver's twin socket */
  originalReceiverTwin?: true;
}

/** Whether `edge` is the one being dragged off its receiver */
export function isPickedUp({ from, to }: Edge, drag: ConnectionState | null): boolean {
  if (!drag) return false;
  const { originalReceiverNodeId: node, originalReceiverPointId: port } = drag;
  return (
    node !== undefined &&
    port !== undefined &&
    samePort(to, { node, port }) &&
    samePort(from, { node: drag.nodeId, port: drag.pointId })
  );
}
