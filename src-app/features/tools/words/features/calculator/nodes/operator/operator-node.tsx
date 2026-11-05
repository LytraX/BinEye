import React, { useMemo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { Option, Select } from '@mui/joy';
import ButtonGroup from '@mui/joy/ButtonGroup';
import Checkbox from '@mui/joy/Checkbox';
import IconButton from '@mui/joy/IconButton';
import Tooltip from '@mui/joy/Tooltip';
import { CgMathMinus, CgMathPlus } from 'react-icons/cg';
import type { OperationFlag, Resolution } from '@shared/format/document';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import {
  flagAnchorId,
  getNodeDynamicInputCountDefinitions,
  TargetWidthControlState,
  operationFlagLabelKey,
  operationFlagMark,
  operationLabelKey,
  operationModel,
} from '../../node-types/operation/model';
import {
  AmountControlState,
  isWrappingOperation,
  raisableFlags,
  TARGET_WIDTHS,
} from '../../node-types/operation/operations';
import { DynamicConnectionSpinner } from '../../ui/dynamic-connection-spinner';
import { BaseNode } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import composerStyles from '../composer/composer-node.module.scss';
import { GateIcon, gateIconKind } from './gate-icon';
import { useAmountControl } from './use-amount-control';
import { useTargetWidthControl } from './use-target-width-control';
import styles from './operator-node.module.scss';
import type { KindNodeProps } from '../../node-types/types';

/**
 * An option row's checkbox: the text first and the box on the right, so every option lines up in
 * one right-aligned column beside the flag dots, clear of the A / B labels on the left
 */
const OPTION_SX = { flexDirection: 'row-reverse' } as const;

/** The stepper's buttons: the app's own control colors, sized to the option row beside them */
const SX_BUTTON = {
  // Height matches the option-row checkbox (measured on the live canvas: control 16, row 18-20)
  '--IconButton-size': '20px',
  minWidth: '20px',
  padding: 0,
} as const;

/** The stepper as one control: a single outline around the buttons and the number */
const SX_STEPPER = {
  '--ButtonGroup-separatorColor': 'transparent',
  border: '1px solid var(--joy-palette-divider)',
  borderRadius: 'sm',
} as const;

/**
 * The amount stepper (OPERATION.md, "Amounts"): always there on the six amount operations,
 * disabled while the amount port decides. It shows the amount actually used, clamped, with the
 * given one in its tooltip; only the buttons fade when disabled - the number is the value in
 * service and keeps full contrast. From the unset state either button writes 0, the smallest
 * amount, rather than guessing 1.
 */
const AmountStepper: React.FC<{
  control: AmountControlState;
  onAmount: (amount: number) => void;
}> = ({ control, onAmount }) => {
  const { t } = useTranslation();

  const adjust = (delta: 1 | -1) => () => {
    if (control.shown === null) {
      onAmount(0);
      return;
    }
    const next = Math.min(Math.max(control.shown + delta, 0), control.max);
    if (next !== control.shown) onAmount(next);
  };

  const clampedTip =
    control.clampedFrom === null
      ? undefined
      : t('tools.words.nodes.operationAmountClamped', { amount: control.clampedFrom });

  // The number is the amount in use: announced when the port takes over. The Clamped from N
  // tooltip hangs on it, not on the group, so it stays readable while the buttons are disabled
  const number = (
    <span
      className={cc([styles.amountNumber, control.shown === null && styles.amountUnset])}
      aria-live="polite"
    >
      {control.shown ?? '\u2013'}
    </span>
  );

  return (
    <ButtonGroup variant="plain" size="sm" sx={SX_STEPPER}>
      <IconButton
        size="sm"
        disabled={control.disabled}
        onClick={adjust(-1)}
        sx={SX_BUTTON}
        aria-label={t('tools.words.nodes.operationAmountDecrease')}
      >
        <CgMathMinus />
      </IconButton>
      {clampedTip === undefined ? (
        number
      ) : (
        <Tooltip title={clampedTip} placement="top">
          {number}
        </Tooltip>
      )}
      <IconButton
        size="sm"
        disabled={control.disabled}
        onClick={adjust(1)}
        sx={SX_BUTTON}
        aria-label={t('tools.words.nodes.operationAmountIncrease')}
      >
        <CgMathPlus />
      </IconButton>
    </ButtonGroup>
  );
};

/**
 * The target-width picker (OPERATION.md, "Width and sign"): the Joy `Select` the Integer Words
 * composer uses, at its size and in its borderless look, offering the stored widths 8 to 1024
 * with A's own width marked. A missing or invalid target shows unset, and nothing is guessed.
 */
const TargetWidthSelect: React.FC<{
  control: TargetWidthControlState;
  onTargetBits: (targetBits: Resolution) => void;
}> = ({ control, onTargetBits }) => {
  const { t } = useTranslation();
  const bitsText = (bits: number) => t('tools.words.nodes.operationTargetBitsOption', { bits });

  return (
    <Select<Resolution>
      size="sm"
      className={composerStyles.select}
      value={control.target}
      placeholder={t('tools.words.nodes.operationTargetBitsUnset')}
      aria-label={t('tools.words.nodes.operationTargetBits')}
      // The chosen width alone; the list marks A's own width
      renderValue={option => (option === null ? null : bitsText(option.value))}
      onChange={(_event, targetBits) => targetBits !== null && onTargetBits(targetBits)}
    >
      {TARGET_WIDTHS.map(bits => (
        <Option key={bits} value={bits}>
          {bitsText(bits)}
          {bits === control.aBits && (
            <span className={styles.targetOfA}>
              {t('tools.words.nodes.operationTargetBitsOfA')}
            </span>
          )}
        </Option>
      ))}
    </Select>
  );
};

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
  const iconKind = gateIconKind(node.operation);
  // The options under the value (OPERATION.md, "The node body"): the amount stepper on the six
  // amount operations, the Wrap switch on the six wrapping ones, and one flag row per flag.
  // Arithmetic and negate flags belong to Wrap and show only while it is on (F8); shifts and
  // rotates always work at A's width, so their Carry row is always offered (T3)
  const canWrap = isWrappingOperation(node.operation);
  const wrapOn = node.wrap === true;
  const flags = raisableFlags(node.operation);
  const storedFlags = node.flags ?? [];
  const flagRows = canWrap ? wrapOn : flags.length > 0;
  const { control: amountControl, setAmount } = useAmountControl(node);
  const { control: targetControl, setTargetBits } = useTargetWidthControl(node);

  // Each flag row anchors its dot on the right edge at the row's height (F7), like the Number
  // node's Mapper label and the selector rows
  const anchorRefs = useMemo(() => {
    const refs = new Map<string, React.RefObject<HTMLElement | null>>();
    if (flagRows) {
      for (const flag of flags) refs.set(flagAnchorId(flag), React.createRef<HTMLSpanElement>());
    }
    return refs;
  }, [flagRows, flags]);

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
          {/* Option rows under the value, normal node-control size. They are settings that
              decide the value, so they export as drawn, controls included (EXPORT.md, open
              question 1) */}
          {(canWrap || flagRows || amountControl !== null || targetControl !== null) && (
            <div className={styles.optionRows}>
              {targetControl !== null && (
                // The target width joins the option column like the amount: the word, then the
                // picker, right-aligned
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>
                    {t('tools.words.nodes.operationTargetBits')}
                  </span>
                  <TargetWidthSelect control={targetControl} onTargetBits={setTargetBits} />
                </div>
              )}
              {amountControl !== null && (
                // The amount row joins the option column (the T2 rule): right-aligned like the
                // flag rows, the word first and the stepper last
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>
                    {t('tools.words.nodes.operationAmount')}
                  </span>
                  <span className={styles.amountRange}>0 .. {amountControl.max}</span>
                  <AmountStepper control={amountControl} onAmount={setAmount} />
                </div>
              )}
              {canWrap && (
                <div className={styles.optionRow}>
                  <Checkbox
                    checked={wrapOn}
                    onChange={e => updateOperationWrap(node.id, e.target.checked)}
                    label={t('tools.words.nodes.operationWrap')}
                    sx={OPTION_SX}
                    size="sm"
                  />
                </div>
              )}
              {flagRows &&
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
          {/* The gate or shift symbol (GATES.md, "Gate icons"): the container's last child,
              absolutely positioned against BaseNode's container like the spinner, so it takes no
              space and nothing moves */}
          {iconKind !== null && (
            <span className={styles.cornerIcon} aria-hidden="true">
              <GateIcon kind={iconKind} size="corner" />
            </span>
          )}
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const OperatorNode = React.memo(OperatorNodeComponent);
