import React, { useMemo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import {
  getNodeDynamicInputCountDefinitions,
  operationLabelKey,
  operationModel,
} from '../../node-types/operation/model';
import { DynamicConnectionSpinner } from '../../ui/dynamic-connection-spinner';
import { BaseNode } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import styles from './operator-node.module.scss';
import type { KindNodeProps } from '../../node-types/types';

const OperatorNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Operation) {
    throw new Error('OperatorNode can only render nodes of type "operator"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  const updateNodeInputCount = useCalculatorStore(state => state.updateNodeInputCount);

  const connectionDefinitions = useMemo(() => operationModel.ports(node), [node]);
  const inputDefinitions = useMemo(() => getNodeDynamicInputCountDefinitions(node), [node]);

  const operatorLabel = t(operationLabelKey(node.operation));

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
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: 360 } as React.CSSProperties}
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

      <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={connectionDefinitions}>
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
    </NodeShell>
  );
};

export const OperatorNode = React.memo(OperatorNodeComponent);
