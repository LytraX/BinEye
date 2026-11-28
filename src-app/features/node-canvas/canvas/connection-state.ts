import type { PortType } from '../geometry/ports';

/** The connection being dragged: from an output, an empty input, or a picked-up source */
export interface ConnectionState {
  nodeId: string;
  pointId: string;
  type: PortType;
  // Track original connection when dragging from a receiver
  originalReceiverNodeId?: string;
  originalReceiverPointId?: string;
}
