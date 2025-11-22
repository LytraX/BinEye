import React, { useMemo } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import {
  CalculatorNodeTypes,
  CalculatorNodeSelectorTypes,
} from '@shared/tools/words/domain/blocks';
import { IntegerWordsSelector } from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useSelectorNodeHandler } from './use-selector-node-handler';
import { useIntegerWordsSelectorHandler } from './use-integer-words-selector-handler';
import styles from './selector-node.module.scss';
import { SelectorNodeProps } from './types';

const SelectorNodeComponent: React.FC<SelectorNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Selector) {
    throw new Error('SelectorNode can only render nodes of type "selector"');
  }

  const { colors, title, connectionDefinitions, activePointId } = useSelectorNodeHandler({
    node,
    hoveredPointId: baseProps.hoveredPointId,
  });

  // Convert value to BitInt
  const bitIntValue = useMemo(() => {
    if (!value) return null;
    return new BitInt(value.value, value.bits);
  }, [value]);

  // Integer Words Selector Handler
  const { selectedWords, handleToggleWord } = useIntegerWordsSelectorHandler({
    node,
    value: bitIntValue,
  });

  // Calculate minWidth based on input resolution
  const minWidth = useMemo(() => {
    if (!bitIntValue) return 280;
    const resolution = bitIntValue.getResolution();
    return resolution >= 256 ? 380 : 280;
  }, [bitIntValue]);

  return (
    <div
      id={`calc-node-${node.id}`}
      onMouseDown={e => onClick && onClick(e, node.id)}
      className={nodesStyles.root}
      style={
        {
          ...colors.var.definitions,
          left: node.x,
          top: node.y,
          minWidth,
          zIndex: zIndex ?? 0,
        } as React.CSSProperties
      }
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onDeletePress={onDelete}
      >
        {title}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        x={node.x}
        y={node.y}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
      >
        <div className={nodesStyles.container}>
          {/* Render selector based on type */}
          {node.selectorType === CalculatorNodeSelectorTypes.IntegerWords && (
            <IntegerWordsSelector
              value={bitIntValue}
              selectedWords={selectedWords}
              onToggleWord={handleToggleWord}
              maxWidth={minWidth - 40}
            />
          )}
          {node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA && (
            <div className={styles.placeholder}>
              <span>Color RGBA Selector (Coming Soon)</span>
            </div>
          )}
          {node.selectorType === CalculatorNodeSelectorTypes.BitRange && (
            <div className={styles.placeholder}>
              <span>Bit Range Selector (Coming Soon)</span>
            </div>
          )}
        </div>
      </BaseNode>
    </div>
  );
};

export const SelectorNode = React.memo(SelectorNodeComponent);
