import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgePill, EdgeStrip, edgeClasses } from '../../edge-frame/edge-frame';
import { isFieldReplacement } from '../../field-replacement';
import { isCut } from '../../hint-tooltip/cut-hint';
import styles from '../shared/compact-number-input.module.scss';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import { CompactNumberCopy } from '../shared/compact-number-copy';
import { compactNumberLabels } from '@shared/utils/compact-number';
import { useCompactNumberInputHandler } from './use-compact-number-input-handler';
import { useSpinWheel } from './compact-spin';
import { type CompactNumberInputProps } from './types';
import { type TextProblemKind } from '@shared/utils/integer/read-integer';

/**
 * The pill's word for why a typed text isn't read (a size's; a prefix's, by its
 * base): short, as the pill is the field's width
 */
function problemShort(problem: TextProblemKind, base?: number) {
  switch (problem) {
    case 'notWhole':
      return 'controls.numberField.sizeNotWholeShort' as const;
    case 'notSize':
      return 'controls.numberField.sizeNotSizeShort' as const;
    case 'prefixDigits':
      return base === 2
        ? ('controls.numberField.prefixDigitsShort2' as const)
        : base === 8
          ? ('controls.numberField.prefixDigitsShort8' as const)
          : ('controls.numberField.prefixDigitsShort16' as const);
    case 'prefixEmpty':
      return 'controls.numberField.prefixEmptyShort' as const;
    case 'prefixUnit':
      return 'controls.numberField.prefixUnitShort' as const;
  }
}

function CompactNumberInputComponent({
  containerRef,
  noWrap = false,
  colorLabel,
  showBits = true,
  widthChip,
  edgeAction,
  keepPillOnBitHover = false,
  showBase = false,
  showSign = true,
  onSignChange,
  onBaseChange,
  invalid = false,
  clippedAction,
  ...props
}: CompactNumberInputProps) {
  const { t } = useTranslation();
  const {
    type,
    bits,
    signed,
    locked,
    value,
    isEditing,
    isValid,
    styleWidth,
    fontSize,
    hoveredBit,
    setHoveredBit,
    inputRef,
    viewRef,
    displayValue,
    displayBits,
    showAnalysis,
    showColor,
    maskedIntValue,
    colorCssValue,
    colorPart,
    handleViewClick,
    handleChange,
    handleKeyDown,
    handleBlur,
    cancelEdit,
    handleBitToggle,
    stepBy,
    sizeChip,
  } = useCompactNumberInputHandler({ ...props, onBaseChange });

  useLayoutEffect(() => {
    if (keepPillOnBitHover) setHoveredBit(null);
  }, [keepPillOnBitHover, setHoveredBit]);

  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!clippedAction || !view || isEditing) return;
    const measure = () => setCut(isCut(view));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, [clippedAction, displayValue, fontSize, isEditing, viewRef]);

  // Spin (off without `spin`): the wheel while typed (the keys are the handler's);
  // nothing drawn
  const { spin } = props;
  const spinOn = !!spin && !locked && type === 'integer';
  const ownRef = useRef<HTMLDivElement | null>(null);
  const setContainer = useCallback(
    (el: HTMLDivElement | null) => {
      ownRef.current = el;
      if (typeof containerRef === 'function') containerRef(el);
      else if (containerRef)
        (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [containerRef]
  );
  useSpinWheel(ownRef, spinOn, (dir, big) =>
    stepBy(dir * (big ? (spin?.bigStep ?? 8) : (spin?.step ?? 1)))
  );

  const labels = compactNumberLabels({
    type,
    base: props.base,
    bits,
    signed,
    showBits,
    showBase,
    showSign,
  });

  const handleSignClick = useCallback(() => {
    onSignChange?.(!signed);
  }, [onSignChange, signed]);

  const handleBaseClick = useCallback(() => {
    // Decimal and hex; a base a prefix set (2, 8) goes back to decimal
    onBaseChange?.(props.base === 10 ? 16 : 10);
  }, [onBaseChange, props.base]);

  return (
    <div
      ref={setContainer}
      className={cc([styles.container, edgeClasses.cornerOnHover])}
      style={{
        width: styleWidth,
        maxWidth: styleWidth,
        minWidth: styleWidth,
      }}
    >
      {isEditing ? (
        <textarea
          ref={inputRef}
          data-while-editing
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={e => (isFieldReplacement(e.currentTarget) ? cancelEdit() : handleBlur())}
          className={cc([
            styles.input,
            { [styles.inputNoWrap]: noWrap },
            { [styles.scrollInput]: !!clippedAction },
            { [styles.inputError]: !isValid },
          ])}
          style={{ fontSize: `${fontSize}rem` }}
          rows={1}
          wrap={clippedAction ? 'off' : undefined}
        />
      ) : (
        <div
          ref={viewRef}
          data-node-control={locked ? undefined : ''}
          onClick={locked ? undefined : handleViewClick}
          className={cc([
            styles.view,
            { [styles.viewNoWrap]: noWrap },
            { [styles.viewLocked]: locked },
            { [styles.viewInvalid]: invalid },
          ])}
          style={{ fontSize: `${fontSize}rem` }}
        >
          {displayValue}
        </div>
      )}
      {!isEditing && cut && clippedAction?.()}
      {showAnalysis && (
        <EdgeStrip
          editing={isEditing}
          // A press on the action isn't a drag of the node
          onMouseDown={edgeAction ? e => e.stopPropagation() : undefined}
        >
          <EdgePill
            className={sizeChip || edgeAction ? styles.pillOneLine : undefined}
            corner={<CompactNumberCopy text={displayValue.toString()} />}
          >
            {edgeAction}
            {hoveredBit !== null && !keepPillOnBitHover ? (
              <span>BIT {hoveredBit + 1}</span>
            ) : (
              <>
                {/* A size (`sizeUnits`): the value in its largest exact IEC unit, or
                      why the text being typed isn't a size */}
                {sizeChip &&
                  ('hint' in sizeChip ? (
                    <span className={styles.sizeChip} data-size-hint={sizeChip.hint}>
                      {sizeChip.hint}
                    </span>
                  ) : (
                    <span
                      className={cc([styles.sizeChip, styles.sizeChipRefused])}
                      data-size-problem={sizeChip.problem}
                    >
                      {t(problemShort(sizeChip.problem, sizeChip.base))}
                    </span>
                  ))}
                {/* `{bits} BIT`, not `labels.bits`: two text nodes, as an export scene has
                      always measured this chip */}
                {widthChip ?? (showBits && <span>{bits} BIT</span>)}
                {labels.base &&
                  (onBaseChange ? (
                    <span className={styles.chipToggle} data-node-control onClick={handleBaseClick}>
                      {labels.base}
                    </span>
                  ) : (
                    <span>{labels.base}</span>
                  ))}
                {labels.sign && (
                  <span
                    data-node-control={onSignChange ? '' : undefined}
                    onClick={onSignChange && handleSignClick}
                  >
                    {labels.sign}
                  </span>
                )}
              </>
            )}
          </EdgePill>
          {showBits && type === 'integer' && (
            <CompactBits
              bits={displayBits}
              intValue={maskedIntValue}
              onBitToggle={locked ? undefined : handleBitToggle}
              onBitHover={keepPillOnBitHover ? undefined : setHoveredBit}
            />
          )}
        </EdgeStrip>
      )}
      {showColor && (
        <CompactNumberColorView
          colorLabel={colorLabel}
          colorPart={colorPart}
          colorCssValue={colorCssValue}
          copyText={displayValue.toString()}
        />
      )}
    </div>
  );
}

export const CompactNumberInput = memo(CompactNumberInputComponent);
