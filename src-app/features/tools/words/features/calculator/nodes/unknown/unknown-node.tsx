import React from 'react';
import { useTranslation } from '@i18n';
import { UnknownNode as CanvasUnknownNode } from '@features/node-canvas/nodes/unknown-node';
import { useCalculatorNodeMoreMenu } from '@/words/stores/calculator-store';
import { nodeTitle } from '@shared/tools/words/node-titles';
import { NodeProps } from '../../types/nodes';
import { SELECTED, useSelected } from '../base/node-frame';

/**
 * A calculator node of a kind this version doesn't know: the document store keeps it as it was
 * read (D7); the node canvas's frame shows its name, or its kind's (`composer`, `monitor.graph`)
 */
const UnknownNodeComponent: React.FC<NodeProps> = ({ onMoreMenu, ...props }) => {
  const { t } = useTranslation();
  const { node: menuNode } = useCalculatorNodeMoreMenu();
  const selected = useSelected(props.node.id);
  return (
    <CanvasUnknownNode
      {...props}
      kindName={nodeTitle(props.node)}
      onMore={e => onMoreMenu?.(e, props.node.id)}
      moreOpen={menuNode?.id === props.node.id}
      selectedColor={selected ? SELECTED : undefined}
      text={t('tools.words.nodes.unknownKind')}
    />
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
