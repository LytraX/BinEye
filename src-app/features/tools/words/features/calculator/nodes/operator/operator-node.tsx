import React, { useMemo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import type { OperationFlag } from '@shared/format/document';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import {
  flagAnchorId,
  getNodeDynamicInputCountDefinitions,
  operationFlagLabelKey,
  operationFlagMark,
  operationLabelKey,
  operationModel,
} from '../../node-types/operation/model';
import { isWrappingOperation, raisableFlags } from '../../node-types/operation/operations';
import { DynamicConnectionSpinner } from '../../ui/dynamic-connection-spinner';
import { BaseNode } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import styles from './operator-node.module.scss';
import type { KindNodeProps } from '../../node-types/types';

/**
 * An option row's checkbox: the text first and the box on the right, so every option lines up in
 * one right-aligned column beside the flag dots, clear of the A / B labels on the left
 */
const OPTION_SX = { flexDirection: 'row-reverse' } as const;

const OperatorNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  value,
  detail,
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
  const updateOperationFlags = useCalculatorStore(state => state.updateOperationFlags);
  const updateOperationWrap = useCalculatorStore(state => state.updateOperationWrap);

  const connectionDefinitions = useMemo(() => operationModel.ports(node), [node]);
  const inputDefinitions = useMemo(() => getNodeDynamicInputCountDefinitions(node), [node]);

  const operatorLabel = t(operationLabelKey(node.operation));
  // The options under the value (OPERATION.md, "The node body"): the Wrap switch on the six
  // wrapping operations, and one flag row per flag it can raise while Wrap is on
  const canWrap = isWrappingOperation(node.operation);
  const wrapOn = node.wrap === true;
  const flags = raisableFlags(node.operation);
  const storedFlags = node.flags ?? [];

  // Each flag row anchors its dot on the right edge at the row's height (F7), like the Number
  // node's Mapper label and the selector rows
  const anchorRefs = useMemo(() => {
    const refs = new Map<string, React.RefObject<HTMLElement | null>>();
    if (canWrap && wrapOn) {
      for (const flag of flags) refs.set(flagAnchorId(flag), React.createRef<HTMLSpanElement>());
    }
    return refs;
  }, [canWrap, wrapOn, flags]);

  const handleFlagToggle = (flag: OperationFlag, on: boolean) => {
    updateOperationFlags(
      node.id,
      on ? [...storedFlags, flag] : storedFlags.filter(f => f !== flag)
    );
  };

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
        onMorePress={baseProps.onMoreMenu}
        onDeletePress={onDelete}
      >
        {operatorLabel}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        connectionDefinitions={connectionDefinitions}
        anchorRefs={anchorRefs}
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
                  signed={value.signed}
                />
              </div>
            ) : (
              <div className={cc([styles.valueDisplay, styles.valueDisplayEmpty])}>?</div>
            )}
            {/* DIV: the remainder integer division dropped, so `2 / 84` reads `0` over a `2`
                REMAINDER row, in the Number Monitor's row style */}
            {value !== null && detail !== null && (
              <div className={styles.detail}>
                <CompactNumberView
                  type="integer"
                  base={10}
                  intValue={detail.value}
                  bits={detail.bits}
                  signed={detail.signed}
                  showBits={false}
                  caption={t('tools.words.nodes.operationRemainder')}
                />
              </div>
            )}
          </div>
          {/* Option rows under the value, normal node-control size; action controls, not
              exported (EXPORT.md, open question 1) */}
          {canWrap && (
            <div className={styles.optionRows} data-export="skip">
              <div className={styles.optionRow}>
                <Checkbox
                  checked={wrapOn}
                  onChange={e => updateOperationWrap(node.id, e.target.checked)}
                  label={t('tools.words.nodes.operationWrap')}
                  sx={OPTION_SX}
                  size="sm"
                />
              </div>
              {wrapOn &&
                flags.map(flag => (
                  // The row's text is the port's label, as Mapper is (F7): the dot rides the
                  // right edge at the row's height and carries only its tooltip
                  <div className={styles.optionRow} key={flag}>
                    <Checkbox
                      ref={anchorRefs.get(flagAnchorId(flag)) as React.Ref<HTMLSpanElement>}
                      checked={storedFlags.includes(flag)}
                      onChange={e => handleFlagToggle(flag, e.target.checked)}
                      label={`${t(operationFlagLabelKey(flag))} (${operationFlagMark(flag)})`}
                      sx={OPTION_SX}
                      size="sm"
                    />
                  </div>
                ))}
            </div>
          )}
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const OperatorNode = React.memo(OperatorNodeComponent);
