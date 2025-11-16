import { CalculatorNode } from '@shared/tools/words/domain/blocks';
import { BaseNodeProps } from '../nodes/base/base-node';

export interface NodeProps
  extends Omit<
    BaseNodeProps,
    | 'x'
    | 'y'
    | 'children'
    | 'connectionDefinitions'
    | 'width'
    | 'height'
    | 'activePointId'
    | 'pan'
    | 'zoom'
  > {
  node: CalculatorNode;
  zIndex?: number;
  onMoreMenu?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}
