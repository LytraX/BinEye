import React, { useMemo } from 'react';
import { themeColor } from '@shared/theme/theme';
import { BaseNode } from '../base/base-node';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { NodeProps } from '../../types/nodes';
import styles from './unknown-node.module.scss';

const NO_PORTS: [] = [];

/**
 * Placeholder for a node whose type this version doesn't know. The document keeps it as it was
 * (D7, see document-adapter.ts); here it is a plain frame with its type name that can be moved
 * and deleted. It has no ports, so its connections are kept but not drawn.
 */
const UnknownNodeComponent: React.FC<NodeProps> = ({
  node,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  const style = useMemo(
    () =>
      ({
        '--calculator-node-text-color': themeColor('tools.words.sheets.calculator.nodes.text'),
        '--calculator-node-background-color': themeColor(
          'tools.words.sheets.calculator.nodes.background'
        ),
        '--calculator-node-accent-color': themeColor('tools.words.sheets.calculator.lines.normal'),
      }) as React.CSSProperties,
    []
  );
  const type = (node as { type: string }).type;

  return (
    <NodeShell node={node} zIndex={zIndex} onClick={onClick} style={style}>
      <NodeHeader
        nodeId={node.id}
        backgroundColor="var(--calculator-node-accent-color)"
        textColor="var(--calculator-node-text-color)"
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onDeletePress={onDelete}
      >
        {type}
      </NodeHeader>
      <BaseNode
        {...baseProps}
        nodeId={node.id}
        connectionDefinitions={NO_PORTS}
        activePointId={null}
      >
        <div className={nodesStyles.container}>
          <div className={styles.body}>Unknown node type</div>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
