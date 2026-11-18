import React from 'react';
import {
  NodeHeader as CanvasNodeHeader,
  NodeHeaderProps as CanvasNodeHeaderProps,
} from '@features/node-canvas/nodes/node-header';
import { useCalculatorNodeMoreMenu } from '@/words/stores/calculator-store';

export type NodeHeaderProps = Omit<CanvasNodeHeaderProps, 'moreMenuOpen'>;

/**
 * The node canvas's header, told by the calculator store whether this node's More menu is open
 * (only the headers re-render when a menu opens or closes, not the nodes)
 */
export const NodeHeader: React.FC<NodeHeaderProps> = props => {
  const { node: moreMenuNode } = useCalculatorNodeMoreMenu();
  return <CanvasNodeHeader {...props} moreMenuOpen={moreMenuNode?.id === props.nodeId} />;
};
