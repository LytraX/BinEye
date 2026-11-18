import type { PortType } from '../geometry/ports';

/** The connection being dragged: from a transmitter, or picked up off a receiver */
export interface ConnectionState {
  nodeId: string;
  pointId: string;
  type: PortType;
  // Track original connection when dragging from a receiver
  originalReceiverNodeId?: string;
  originalReceiverPointId?: string;
}
