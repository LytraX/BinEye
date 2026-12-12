import React, { useMemo } from 'react';
import { themeColor } from '@shared/theme/theme';
import { BaseNode } from './base-node';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import { NodeHeader } from './node-header';
import { NodeShell } from './node-shell';
import type { NodeProps } from './types';
import nodesStyles from './nodes.module.scss';
import styles from './unknown-node.module.scss';

const NO_PORTS: [] = [];

export interface UnknownNodeProps extends NodeProps {
  /** The node's kind, as the document names it (`composer`, `monitor.graph`): the header */
  kindName: string;
  /** The body's text (translated) */
  text: string;
}

/**
 * Placeholder for a node whose kind (type or subtype) this version doesn't know. The tool keeps it
 * as it was read; here it is a plain frame with its kind name that can be moved and deleted. It
 * has no ports, so its connections are kept but not drawn.
 */
const UnknownNodeComponent: React.FC<UnknownNodeProps> = ({
  node,
  kindName,
  text,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  const { t } = useTranslation();
  const style = useMemo(
    () =>
      ({
        '--node-text-color': themeColor('nodeCanvas.nodes.text'),
        '--node-background-color': themeColor('nodeCanvas.nodes.background'),
        '--node-accent-color': themeColor('nodeCanvas.lines.normal'),
      }) as React.CSSProperties,
    []
  );

  return (
    <NodeShell node={node} zIndex={zIndex} onClick={onClick} style={style}>
      <NodeHeader
        nodeId={node.id}
        backgroundColor="var(--node-accent-color)"
        textColor="var(--node-text-color)"
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        actions={
          onDelete
            ? {
                right: [
                  {
                    id: 'close',
                    icon: <LuX />,
                    hint: t('ui.close'),
                    onClick: e => onDelete(e, node.id),
                  },
                ],
              }
            : undefined
        }
      >
        {kindName}
      </NodeHeader>
      <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={NO_PORTS}>
        <div className={nodesStyles.container}>
          <div className={styles.body}>{text}</div>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
