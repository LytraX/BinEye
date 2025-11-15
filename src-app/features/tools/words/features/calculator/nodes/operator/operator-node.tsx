import React, { useMemo } from 'react';
import cc from 'classcat';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  BitOperations,
  BitIntResolution,
} from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import {
  getNodeConnectionDefinitions,
  getNodeDynamicInputCountDefinitions,
} from '../../helpers/connection-helpers';
import { DynamicConnectionSpinner } from '../../ui/dynamic-connection-spinner';
import { BaseNode, BaseNodeProps } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import styles from './operator-node.module.scss';

export interface OperatorNodeProps
  extends Omit<
    BaseNodeProps,
    | 'x'
    | 'y'
    | 'children'
    | 'connectionDefinitions'
    | 'width'
    | 'height'
    | 'activePointId'
    | 'pan'
    | 'zoom'
  > {
  node: CalculatorNode;
  value: { value: bigint; bits: BitIntResolution } | null;
  zIndex?: number;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}

const operatorLabels: Record<string, string> = {
  [BitOperations.BitwiseAnd]: 'AND',
  [BitOperations.BitwiseOr]: 'OR',
  [BitOperations.BitwiseXor]: 'XOR',
  [BitOperations.BitwiseNot]: 'NOT',
  [BitOperations.ShiftLeft]: '<<',
  [BitOperations.ShiftRight]: '>>',
  [BitOperations.ShiftRightUnsigned]: '>>>',
};

const OperatorNodeComponent: React.FC<OperatorNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Operation) {
    throw new Error('OperatorNode can only render nodes of type "operator"');
  }

  const colors = useNodeColors(node);
  const updateNodeInputCount = useCalculatorStore(state => state.updateNodeInputCount);

  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const inputDefinitions = useMemo(() => getNodeDynamicInputCountDefinitions(node), [node]);

  // Get the active point ID from connection state
  // hoveredPointId is in format "nodeId::pointId", so we need to extract just the pointId
  const activePointId = baseProps.hoveredPointId
    ? (() => {
        const parts = baseProps.hoveredPointId.split('::');
        if (parts.length === 2 && parts[0] === node.id) {
          const pointId = parts[1];
          return node.connections && node.connections[pointId] ? pointId : null;
        }

        return null;
      })()
    : null;

  const operatorLabel = operatorLabels[node.operation] || node.operation;

  const handleInputCountAdjust = (adjustment: 1 | -1) => () => {
    if (!inputDefinitions.supportsDynamicInputs) return;

    const currentCount = node.inputCount ?? inputDefinitions.minInputs;
    const newCount = currentCount + adjustment;

    // Clamp between minInputs and maxInputs
    if (newCount >= inputDefinitions.minInputs && newCount <= inputDefinitions.maxInputs) {
      updateNodeInputCount(node.id, newCount);
    }
  };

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
          minWidth: 360,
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
        {operatorLabel}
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
          {inputDefinitions.supportsDynamicInputs && (
            <DynamicConnectionSpinner
              onDecrease={handleInputCountAdjust(-1)}
              onIncrease={handleInputCountAdjust(1)}
            />
          )}
          <div className={styles.valueContainer}>
            {/* Value Display */}
            {value !== null ? (
              <div className={styles.valueDisplay}>
                <CompactNumberView
                  type="integer"
                  base={10}
                  intValue={value.value}
                  bits={value.bits}
                />
              </div>
            ) : (
              <div className={cc([styles.valueDisplay, styles.valueDisplayEmpty])}>?</div>
            )}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const OperatorNode = React.memo(OperatorNodeComponent);
