import React, { useMemo, useRef } from 'react';
import { useTranslation } from '@i18n';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import {
  endiannessRows,
  swapBytes,
} from '@shared/tools/words/node-types/converter-endianness/model';
import { modelOf } from '@shared/tools/words/node-types/models';
import type { KindNodeProps } from '../../node-types/types';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import { useNodeColors } from '../use-node-colors';
import styles from './converter-node.module.scss';

/** Wide enough for the title, "Endianness Converter", with the more and remove buttons */
const MIN_WIDTH = 240;

/**
 * Converters (docs/en/architecture/sheets/calculator/nodes/CONVERTER.md): one input on the left,
 * one output on the right. The Endianness Converter shows its input and output bytes in hex.
 */
const ConverterNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Converter) {
    throw new Error('ConverterNode can only render nodes of type "converter"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  const connectionDefinitions = useMemo(() => modelOf(node)?.ports(node) ?? [], [node]);

  // The node's value is its input; the output is the input's bytes reversed
  const rows = useMemo(() => {
    const output = swapBytes(value);
    return value && output
      ? { input: endiannessRows(value), output: endiannessRows(output) }
      : null;
  }, [value]);

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: MIN_WIDTH } as React.CSSProperties}
    >
      <NodeHeader
        titleRef={titleRef}
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {t(titleKey)}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
      >
        <div className={nodesStyles.container}>
          {rows ? (
            <div className={styles.rows}>
              <span className={styles.label}>{t('tools.words.nodes.endianness.input')}</span>
              <span className={styles.bytes}>{rows.input.join('\n')}</span>
              <span className={styles.label}>{t('tools.words.nodes.endianness.output')}</span>
              <span className={styles.bytes}>{rows.output.join('\n')}</span>
            </div>
          ) : (
            <div className={styles.empty}>{t('tools.words.nodes.monitorEmpty.noValue')}</div>
          )}
        </div>
      </NodeBody>
    </NodeShell>
  );
};

export const ConverterNode = React.memo(ConverterNodeComponent);
