import React, { useMemo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { Option, Select } from '@mui/joy';
import ButtonGroup from '@mui/joy/ButtonGroup';
import Checkbox from '@mui/joy/Checkbox';
import IconButton from '@mui/joy/IconButton';
import Tooltip from '@mui/joy/Tooltip';
import { CgMathMinus, CgMathPlus } from 'react-icons/cg';
import {
  FLOAT_ROUNDINGS,
  type OperationFlag,
  type Resolution,
  type StoredFloatFormat,
  type StoredFloatRounding,
} from '@shared/format/document';
import type { TranslationKey } from '@i18n';
import { FLOAT_FORMATS } from '@utils/float/formats';
import { BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import {
  carryAnchorId,
  clampedInputCount,
  detailRowMode,
  flagAnchorId,
  FloatFormatControlState,
  getNodeDynamicInputCountDefinitions,
  hasCarryRow,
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
import { hasRoundingRow, isFloatOperation } from '../../node-types/operation/float-operations';
import { FLOAT_FORMAT_ORDER } from '../../node-types/operation/float-format';
import { DynamicConnectionSpinner } from '../../ui/dynamic-connection-spinner';
import { BaseNode } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import composerStyles from '../composer/composer-node.module.scss';
import { GateIcon, gateIconKind } from './gate-icon';
import { useAmountControl } from './use-amount-control';
import { useTargetWidthControl } from './use-target-width-control';
import { useFloatControls } from './use-float-controls';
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

/** The `MUX` starts growing at this many dots: 6 data inputs plus SEL (GATES.md, "Multiplexer") */
const MUX_TALL_DOTS = 7;

/**
 * The value container's min-height while the growing MUX is shown: the usual 100 px value
 * display plus the growth that keeps its 7 dots at the 14.6 px pitch a 6-input gate has on the
 * 146 px body. The body of that node is 121.7 px tall and 7 dots need 146 px of it: the
 * container grows 24.4 px, about 25 px on the node (measured in the browser)
 */
const MUX_TALL_VALUE_MIN_HEIGHT = 124.4;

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

/** The format control's Auto entry; a stored format is one of the core's names */
const AUTO_FORMAT = 'auto';

type FormatChoice = StoredFloatFormat | typeof AUTO_FORMAT;

/**
 * A float operation's format picker (FLOAT_OPERATION.md, "Format and width"): the target-width
 * picker's Joy `Select`, at its size and in its borderless look. `Auto` first, reading
 * `Auto · binary32` once A resolves it, then the eight formats with their widths in the quiet
 * column; a format that doesn't fit A's width is muted but stays selectable (the user may be
 * about to rewire A), and picking it makes the node invalid, never a conversion.
 */
const FloatFormatSelect: React.FC<{
  control: FloatFormatControlState;
  onFormat: (format: StoredFloatFormat | null) => void;
}> = ({ control, onFormat }) => {
  const { t } = useTranslation();
  // `ITOF` on an integer whose width has no format says so here; its A stays calm
  const autoText =
    control.auto !== null
      ? t('tools.words.nodes.floatFormatAutoResolved', {
          format: FLOAT_FORMATS[control.auto].label,
        })
      : control.autoNoneBits !== null
        ? t('tools.words.nodes.floatFormatAutoNone', { bits: control.autoNoneBits })
        : t('tools.words.nodes.floatFormatAuto');

  return (
    <Select<FormatChoice>
      size="sm"
      className={composerStyles.select}
      value={control.stored ?? AUTO_FORMAT}
      aria-label={t('tools.words.nodes.floatFormat')}
      renderValue={option =>
        option === null
          ? null
          : option.value === AUTO_FORMAT
            ? autoText
            : FLOAT_FORMATS[option.value].label
      }
      onChange={(_event, choice) =>
        choice !== null && onFormat(choice === AUTO_FORMAT ? null : choice)
      }
    >
      <Option value={AUTO_FORMAT}>{autoText}</Option>
      {FLOAT_FORMAT_ORDER.map(name => {
        const format = FLOAT_FORMATS[name];
        const fits = control.aBits === null || control.aBits === format.bits;
        return (
          <Option key={name} value={name}>
            <span className={cc([!fits && styles.formatMuted])}>{format.label}</span>
            <span className={styles.optionNote}>
              {t('tools.words.nodes.floatFormatOption', { bits: format.bits })}
            </span>
          </Option>
        );
      })}
    </Select>
  );
};

/**
 * `FCVT`'s target format picker, "To" (FLOAT_OPERATION.md, "Conversions"): the format picker's
 * `Select` without Auto, the eight formats with their widths in the quiet column. A node without
 * `targetFormat` shows unset, as the target-width picker does, and nothing is guessed
 */
const TargetFormatSelect: React.FC<{
  target: StoredFloatFormat | null;
  onTargetFormat: (targetFormat: StoredFloatFormat) => void;
}> = ({ target, onTargetFormat }) => {
  const { t } = useTranslation();

  return (
    <Select<StoredFloatFormat>
      size="sm"
      className={composerStyles.select}
      value={target}
      placeholder={t('tools.words.nodes.floatTargetFormatUnset')}
      aria-label={t('tools.words.nodes.floatTargetFormat')}
      renderValue={option => (option === null ? null : FLOAT_FORMATS[option.value].label)}
      onChange={(_event, format) => format !== null && onTargetFormat(format)}
    >
      {FLOAT_FORMAT_ORDER.map(name => {
        const format = FLOAT_FORMATS[name];
        return (
          <Option key={name} value={name}>
            {format.label}
            <span className={styles.optionNote}>
              {t('tools.words.nodes.floatFormatOption', { bits: format.bits })}
            </span>
          </Option>
        );
      })}
    </Select>
  );
};

/** The rounding modes' row texts (FLOAT_OPERATION.md, "Rounding") */
const ROUNDING_KEYS: Record<StoredFloatRounding, TranslationKey> = {
  'nearest-even': 'tools.words.nodes.floatRoundingMode.nearestEven',
  'toward-zero': 'tools.words.nodes.floatRoundingMode.towardZero',
  up: 'tools.words.nodes.floatRoundingMode.up',
  down: 'tools.words.nodes.floatRoundingMode.down',
};

/** A rounding float operation's rounding picker: the format picker's `Select`, four modes */
const RoundingSelect: React.FC<{
  rounding: StoredFloatRounding;
  onRounding: (rounding: StoredFloatRounding) => void;
}> = ({ rounding, onRounding }) => {
  const { t } = useTranslation();

  return (
    <Select<StoredFloatRounding>
      size="sm"
      className={composerStyles.select}
      value={rounding}
      aria-label={t('tools.words.nodes.floatRounding')}
      renderValue={option => (option === null ? null : t(ROUNDING_KEYS[option.value]))}
      onChange={(_event, mode) => mode !== null && onRounding(mode)}
    >
      {FLOAT_ROUNDINGS.map(mode => (
        <Option key={mode} value={mode}>
          {t(ROUNDING_KEYS[mode])}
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

  // A float node's red dots say why from the values that arrive ("A 16-bit value; binary32 is
  // 32 bits"), so their tooltips join the model's ports here
  const float = isFloatOperation(node.operation);
  const {
    formatControl,
    invalidDescriptions: floatInvalid,
    setFormat,
    setRounding,
    setTargetFormat,
    setUnsigned,
  } = useFloatControls(node);
  const connectionDefinitions = useMemo(() => {
    const definitions = operationModel.ports(node);
    if (floatInvalid.size === 0) return definitions;
    return definitions.map(definition => {
      const invalidDescription = floatInvalid.get(definition.id);
      return invalidDescription ? { ...definition, invalidDescription } : definition;
    });
  }, [node, floatInvalid]);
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
  // A float operation's rows (FLOAT_OPERATION.md, "The node body"): Format on every one, `To` on
  // the conversions with a target (FCVT's format, FTOI's width), `Unsigned result` on FTOI,
  // Rounding on the eight that round; their flag rows are always offered, as a shift's Carry is
  const roundingRow = hasRoundingRow(node.operation);
  const targetFormatRow = node.operation === BitOperations.FloatConvert;
  const unsignedRow = node.operation === BitOperations.FloatToInt;

  // Each flag row anchors its dot on the right edge at the row's height (F7), like the Number
  // node's Mapper label and the selector rows. The composites' Carry row uses the same mechanism
  // for its `carry-out` dot (GATES.md, "What a composite is in the model")
  const carryRow = hasCarryRow(node.operation);
  // The row to show, and what it shows (model.ts, `detailRowMode`): HA / FA keep the Carry row
  // always, reading `?` with no value so the carry dot never moves; DIV's REMAINDER row only
  // appears with a value (GATES.md, "Half adder", decided 2026-11-05)
  const detailMode = detailRowMode(node.operation, detail);
  const anchorRefs = useMemo(() => {
    const refs = new Map<string, React.RefObject<HTMLElement | null>>();
    if (flagRows) {
      for (const flag of flags) refs.set(flagAnchorId(flag), React.createRef<HTMLSpanElement>());
    }
    if (carryRow) refs.set(carryAnchorId(), React.createRef<HTMLDivElement>());
    return refs;
  }, [flagRows, flags, carryRow]);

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

  // The value container's minimum height grows with the dot count on one node only: the MUX at
  // 6 data inputs (7 dots). Seven dots over the usual body would sit 12.2 px apart; the taller
  // container keeps the 14.6 px pitch a 6-input gate has on the 146 px body, so the node grows
  // about 25 px (GATES.md, "Multiplexer"). At 2 to 5 data inputs the pitch is already 14.5 px
  // or more and the MUX is 360 x 146 like every other operation.
  const muxTall =
    node.operation === BitOperations.Mux && clampedInputCount(node) + 1 >= MUX_TALL_DOTS;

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
          <div
            className={styles.valueContainer}
            style={muxTall ? { minHeight: MUX_TALL_VALUE_MIN_HEIGHT } : undefined}
          >
            {/* Value Display */}
            {value !== null && value.float !== undefined ? (
              // A float result: the bits sheet's text rule, its muted `≈` and hover, and the
              // format's chip (`FLOAT 32`, `BF16`) with no sign chip, as the FLOAT rows have
              <div className={styles.valueDisplay}>
                <CompactNumberView
                  type="float"
                  base={10}
                  intValue={value.value}
                  bits={value.bits}
                  floatFormat={value.float}
                  floatHints
                  showBits={false}
                  showBase
                  showSign={false}
                />
              </div>
            ) : value !== null ? (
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
                REMAINDER row, in the Number Monitor's row style. HA / FA: the same row reads the
                per-bit Carry, and its `carry-out` dot is anchored to it as a flag dot rides its
                option row (GATES.md, "What a composite is in the model"). On HA / FA the row is
                always drawn - with no value it reads `?` (decided 2026-11-05), so the carry dot
                never moves and the node never grows */}
            {detailMode !== 'none' && (
              <div
                className={styles.detail}
                ref={
                  carryRow
                    ? (anchorRefs.get(carryAnchorId()) as React.Ref<HTMLDivElement>)
                    : undefined
                }
              >
                {/* With no value the same view reads `?`, so the row's height and the dot on
                    it are stable across the three states */}
                <CompactNumberView
                  type="integer"
                  base={10}
                  intValue={detail?.value ?? 0n}
                  bits={detail?.bits}
                  signed={detail?.signed}
                  showBits={false}
                  placeholder={detail === null ? '?' : undefined}
                  caption={t(
                    carryRow
                      ? 'tools.words.nodes.operationCarry'
                      : 'tools.words.nodes.operationRemainder'
                  )}
                />
              </div>
            )}
          </div>
          {/* Option rows under the value, normal node-control size. They are settings that
              decide the value, so they export as drawn, controls included (EXPORT.md, open
              question 1) */}
          {(canWrap ||
            flagRows ||
            amountControl !== null ||
            targetControl !== null ||
            formatControl !== null) && (
            <div className={styles.optionRows}>
              {formatControl !== null && (
                // The format joins the option column as the target width does: the word, then
                // the picker, right-aligned
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>{t('tools.words.nodes.floatFormat')}</span>
                  <FloatFormatSelect control={formatControl} onFormat={setFormat} />
                </div>
              )}
              {targetFormatRow && (
                // FCVT's target format, the same row as the target width's, under Format
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>
                    {t('tools.words.nodes.floatTargetFormat')}
                  </span>
                  <TargetFormatSelect
                    target={node.targetFormat ?? null}
                    onTargetFormat={setTargetFormat}
                  />
                </div>
              )}
              {targetControl !== null && (
                // The target width joins the option column like the amount: the word, then the
                // picker, right-aligned. FTOI's integer width is the same row, under Format
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>
                    {t('tools.words.nodes.operationTargetBits')}
                  </span>
                  <TargetWidthSelect control={targetControl} onTargetBits={setTargetBits} />
                </div>
              )}
              {unsignedRow && (
                // FTOI's sign: a check box row, as the Wrap switch is (question 3)
                <div className={styles.optionRow}>
                  <Checkbox
                    checked={node.unsigned === true}
                    onChange={e => setUnsigned(e.target.checked)}
                    label={t('tools.words.nodes.floatUnsigned')}
                    sx={OPTION_SX}
                    size="sm"
                  />
                </div>
              )}
              {float && roundingRow && (
                <div className={styles.amountRow}>
                  <span className={styles.amountLabel}>{t('tools.words.nodes.floatRounding')}</span>
                  <RoundingSelect
                    rounding={node.rounding ?? 'nearest-even'}
                    onRounding={setRounding}
                  />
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
                      label={`${t(operationFlagLabelKey(flag))} (${operationFlagMark(flag, node.operation)})`}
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
