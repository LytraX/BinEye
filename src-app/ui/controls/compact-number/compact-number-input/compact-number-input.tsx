import { memo, useCallback, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { EdgeCorner, EdgePill, EdgeStrip, edgeClasses } from '../../edge-frame/edge-frame';
import styles from '../shared/compact-number-input.module.scss';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import { compactNumberLabels } from '../shared/utils';
import { useCompactNumberInputHandler } from './use-compact-number-input-handler';
import { useSpinWheel } from './compact-spin';
import { type CompactNumberInputProps } from './types';

function CompactNumberInputComponent({
  containerRef,
  noWrap = false,
  colorLabel,
  showBits = true,
  showBase = false,
  showSign = true,
  onSignChange,
  onBaseChange,
  invalid = false,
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
    handleBitToggle,
    handleClipboardCopy,
    stepBy,
    sizeChip,
  } = useCompactNumberInputHandler(props);

  // Spin (task 123 fix 3; off without `spin`): the wheel while typed (the keys are the handler's);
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
    onBaseChange?.(props.base === 16 ? 10 : 16);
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
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={cc([
            styles.input,
            { [styles.inputNoWrap]: noWrap },
            { [styles.inputError]: !isValid },
          ])}
          style={{ fontSize: `${fontSize}rem` }}
          rows={1}
        />
      ) : (
        <div
          ref={viewRef}
          onClick={handleViewClick}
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
      {showAnalysis && (
        <EdgeStrip editing={isEditing}>
          <EdgePill
            className={sizeChip ? styles.pillSizes : undefined}
            corner={
              <EdgeCorner onClick={handleClipboardCopy}>
                <ClipboardIcon />
              </EdgeCorner>
            }
          >
            {hoveredBit !== null ? (
              <span>BIT {hoveredBit + 1}</span>
            ) : (
              <>
                {/* A size (task 144, `sizeUnits`): the value in its largest exact IEC unit, or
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
                      {t(
                        sizeChip.problem === 'notWhole'
                          ? 'controls.numberField.sizeNotWholeShort'
                          : 'controls.numberField.sizeNotSizeShort'
                      )}
                    </span>
                  ))}
                {/* `{bits} BIT`, not `labels.bits`: two text nodes, as an export scene has
                      always measured this chip */}
                {showBits && <span>{bits} BIT</span>}
                {labels.base &&
                  (onBaseChange ? (
                    <span className={styles.chipToggle} onClick={handleBaseClick}>
                      {labels.base}
                    </span>
                  ) : (
                    <span>{labels.base}</span>
                  ))}
                {labels.sign && <span onClick={handleSignClick}>{labels.sign}</span>}
              </>
            )}
          </EdgePill>
          {showBits && type === 'integer' && (
            <CompactBits
              bits={displayBits}
              intValue={maskedIntValue}
              onBitToggle={locked ? undefined : handleBitToggle}
              onBitHover={setHoveredBit}
            />
          )}
        </EdgeStrip>
      )}
      {showColor && (
        <CompactNumberColorView
          colorLabel={colorLabel}
          colorPart={colorPart}
          colorCssValue={colorCssValue}
          onClipboardCopy={handleClipboardCopy}
        />
      )}
    </div>
  );
}

export const CompactNumberInput = memo(CompactNumberInputComponent);
