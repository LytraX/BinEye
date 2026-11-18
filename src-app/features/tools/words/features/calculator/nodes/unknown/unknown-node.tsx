import React, { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { themeColor } from '@shared/theme/theme';
import { BaseNode } from '../base/base-node';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import { kindName } from '../../node-types/models';
import { NodeProps } from '../../types/nodes';
import styles from './unknown-node.module.scss';

const NO_PORTS: [] = [];

/**
 * Placeholder for a node whose kind (type or subtype) this version doesn't know. The document
 * store keeps it as it was read (D7); here it is a plain frame with its kind name (`composer`,
 * `monitor.graph`) that can be moved and deleted. It has no ports, so its connections are kept
 * but not drawn.
 */
const UnknownNodeComponent: React.FC<NodeProps> = ({
  node,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  const { t } = useTranslation();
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
        {kindName(node)}
      </NodeHeader>
      <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={NO_PORTS}>
        <div className={nodesStyles.container}>
          <div className={styles.body}>{t('tools.words.nodes.unknownKind')}</div>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
