import { memo } from 'react';
import cc from 'classcat';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import styles from '../shared/compact-number-input.module.scss';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import { getSignLabel } from '../shared/utils';
import { useCompactNumberInputHandler } from './use-compact-number-input-handler';
import { type CompactNumberInputProps } from './types';

function CompactNumberInputComponent({
  containerRef,
  noWrap = false,
  colorLabel,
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

  return (
    <div
      ref={containerRef}
      className={styles.container}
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
          ])}
          style={{ fontSize: `${fontSize}rem` }}
        >
          {displayValue}
        </div>
      )}
      {showAnalysis && (
        <div className={styles.analysis} style={{ opacity: isEditing ? 0.6 : 0.8 }}>
          <div className={styles.infoContainer}>
            <div className={styles.info}>
              {hoveredBit !== null ? (
                <span>BIT {hoveredBit + 1}</span>
              ) : (
                <>
                  <span>{bits} BIT</span>
                  {type !== 'float' && <span>{getSignLabel(signed)}</span>}
                </>
              )}
            </div>
            <div className={styles.copyButton} onClick={handleClipboardCopy}>
              <ClipboardIcon />
            </div>
          </div>
          {type === 'integer' && (
            <CompactBits
              bits={displayBits}
              intValue={maskedIntValue}
              onBitToggle={locked ? undefined : handleBitToggle}
              onBitHover={setHoveredBit}
            />
          )}
        </div>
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
