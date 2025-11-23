import { CalculatorNodeId } from '@shared/tools/words/domain/nodes';

export interface DragState {
  nodeId: CalculatorNodeId;
  offsetX: number;
  offsetY: number;
  initialConnectionPointOffsets?: Map<string, { x: number; y: number }>;
}
