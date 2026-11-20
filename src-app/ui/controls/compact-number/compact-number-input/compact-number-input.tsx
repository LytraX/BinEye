import { memo, useCallback } from 'react';
import cc from 'classcat';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { EdgeCorner, EdgePill, EdgeStrip, edgeClasses } from '../../edge-frame/edge-frame';
import styles from '../shared/compact-number-input.module.scss';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import { compactNumberLabels } from '../shared/utils';
import { useCompactNumberInputHandler } from './use-compact-number-input-handler';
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
  } = useCompactNumberInputHandler(props);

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
      ref={containerRef}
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
