import React, { useMemo } from 'react';
import { themeColor } from '@shared/theme/theme';
import { BaseNode } from './base-node';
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
