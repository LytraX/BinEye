import {
  CalculatorConnectionId,
  CalculatorConnectionPointType,
  CalculatorNodeId,
} from '@shared/tools/words/domain/blocks';

export interface ConnectionState {
  nodeId: CalculatorNodeId;
  pointId: CalculatorConnectionId;
  type: CalculatorConnectionPointType;
  // Track original connection when dragging from a receiver
  originalReceiverNodeId?: string;
  originalReceiverPointId?: string;
}
