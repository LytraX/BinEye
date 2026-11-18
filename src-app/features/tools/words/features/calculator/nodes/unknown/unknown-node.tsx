import React from 'react';
import { useTranslation } from '@i18n';
import { UnknownNode as CanvasUnknownNode } from '@features/node-canvas/nodes/unknown-node';
import { kindName } from '../../node-types/models';
import { NodeProps } from '../../types/nodes';

/**
 * A calculator node of a kind this version doesn't know: the document store keeps it as it was
 * read (D7); the node canvas's frame shows its kind name (`composer`, `monitor.graph`)
 */
const UnknownNodeComponent: React.FC<NodeProps> = props => {
  const { t } = useTranslation();
  return (
    <CanvasUnknownNode
      {...props}
      kindName={kindName(props.node)}
      text={t('tools.words.nodes.unknownKind')}
    />
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
