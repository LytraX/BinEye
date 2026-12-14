import React from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsisVertical, LuX } from 'react-icons/lu';
import { CutHint } from '@ui/controls/hint-tooltip';
import { CopyIndicator } from '@ui/copy-feedback';
import {
  NodeHeader as CanvasNodeHeader,
  NodeHeaderProps as CanvasNodeHeaderProps,
} from '@features/node-canvas/nodes/node-header';
import { useCalculatorNodeMoreMenu } from '@/words/stores/calculator-store';
import { renameNode } from '@/words/stores/node-name';
import styles from './node-header.module.scss';

export interface NodeHeaderProps extends Omit<CanvasNodeHeaderProps, 'actions'> {
  onMorePress?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
  onDeletePress?: (e: React.MouseEvent, nodeId: string) => void;
  /** The title's own box, as wide as what it shows (`NodeBody`'s twins stand beside it) */
  titleRef?: React.Ref<HTMLSpanElement>;
}

/**
 * The node canvas's header, told by the calculator store whether this node's More menu is open
 * (only the headers re-render when a menu opens or closes, not the nodes). A double-click on it
 * names the node, where its kind has a name
 */
export const NodeHeader: React.FC<NodeHeaderProps> = ({
  onMorePress,
  onDeletePress,
  titleRef,
  children,
  ...props
}) => {
  const { t } = useTranslation();
  const { node: moreMenuNode } = useCalculatorNodeMoreMenu();
  return (
    <div
      onDoubleClick={e => {
        // Not one in a popover of the header: a portal's events come to its parent too
        if (e.currentTarget.contains(e.target as Node)) renameNode(props.nodeId);
      }}
    >
      <CanvasNodeHeader
        {...props}
        actions={{
          left: onMorePress
            ? [
                {
                  id: 'more',
                  hint: t('ui.more'),
                  icon: (
                    <CopyIndicator>
                      <LuEllipsisVertical />
                    </CopyIndicator>
                  ),
                  menuExpanded: moreMenuNode?.id === props.nodeId,
                  onClick: e => onMorePress(e, props.nodeId),
                },
              ]
            : [],
          right: onDeletePress
            ? [
                {
                  id: 'close',
                  hint: t('ui.close'),
                  icon: <LuX />,
                  onClick: e => onDeletePress(e, props.nodeId),
                },
              ]
            : [],
        }}
      >
        <span ref={titleRef} className={styles.title} data-node-canvas-title>
          {children}
          <CutHint />
        </span>
      </CanvasNodeHeader>
    </div>
  );
};
