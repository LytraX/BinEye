import type { PortType } from '../geometry/ports';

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
