import React from 'react';
import { LuEllipsisVertical, LuX } from 'react-icons/lu';
import {
  NodeHeader as CanvasNodeHeader,
  NodeHeaderProps as CanvasNodeHeaderProps,
} from '@features/node-canvas/nodes/node-header';
import { useCalculatorNodeMoreMenu } from '@/words/stores/calculator-store';

export interface NodeHeaderProps extends Omit<CanvasNodeHeaderProps, 'actions'> {
  onMorePress?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
  onDeletePress?: (e: React.MouseEvent, nodeId: string) => void;
}

/**
 * The node canvas's header, told by the calculator store whether this node's More menu is open
 * (only the headers re-render when a menu opens or closes, not the nodes)
 */
export const NodeHeader: React.FC<NodeHeaderProps> = ({ onMorePress, onDeletePress, ...props }) => {
  const { node: moreMenuNode } = useCalculatorNodeMoreMenu();
  return (
    <CanvasNodeHeader
      {...props}
      actions={{
        left: onMorePress
          ? [
              {
                id: 'more',
                hint: 'More',
                icon: <LuEllipsisVertical />,
                pressed: moreMenuNode?.id === props.nodeId,
                onClick: e => onMorePress(e, props.nodeId),
              },
            ]
          : [],
        right: onDeletePress
          ? [
              {
                id: 'close',
                hint: 'Close',
                icon: <LuX />,
                onClick: e => onDeletePress(e, props.nodeId),
              },
            ]
          : [],
      }}
    />
  );
};
