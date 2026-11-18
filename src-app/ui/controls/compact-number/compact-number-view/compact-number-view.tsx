import { memo, useCallback, useMemo, useState } from 'react';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { clipboardManager } from '@shared/services/clipboard-manager';
import { extractRGBAColorPartFromKey } from '@utils/color/extract';
import { composePartialRGBAColor } from '@utils/color/compose';
import { decodeFloat } from '@utils/float/decode';
import { FLOAT_FORMATS, FloatFormatName } from '@utils/float/formats';
import { floatTextOf } from '@utils/float/text';
import { exactHoverText, floatClassTag } from '@/words/features/bitnum/float-view';
import { HoverHint } from '@/words/ui/hint-tooltip';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import {
  compactNumberLabels,
  compactNumberState,
  compactNumberText,
  getWidthFromBits,
  getFontSize,
} from '../shared/utils';
import styles from '../shared/compact-number-input.module.scss';

export interface CompactNumberViewProps {
  type: BlockType;
  bits?: BitIntResolution;
  base: number;
  intValue: bigint;
  signed?: boolean;
  showBase?: boolean;
  showBits?: boolean;
  showSign?: boolean;
  showBitHover?: boolean;
  showAnalysis?: boolean;
  /** One chip in place of the width / base / sign chips (DIV's `REMAINDER` row) */
  caption?: string;
  /** Shown in place of the value, with nothing to copy (the `HA` / `FA` Carry row with no value) */
  placeholder?: string;
  /**
   * A float view's format (a float result's tag): the value reads in it and the chip names it
   * (`BF16`, `FLOAT 32`); without it a float reads in its width's default
   */
  floatFormat?: FloatFormatName;
  /**
   * The bits sheet's float marks on a float view in `floatFormat` (FLOAT_OPERATION.md, "The node
   * body"): the muted `≈` after a text that isn't exact, and the hover with the exact value and,
   * for a subnormal or a NaN, its class tag
   */
  floatHints?: boolean;
  showColor?: boolean;
  colorLabel?: string;
  colorPart?: ColorRGBAKey;
  colorValue?: Partial<RGBA>;
  noWrap?: boolean;
  maxNonAutoWidth?: number | string;
  onSignChange?: (signed: boolean) => void;
}

function CompactNumberViewComponent({
  type,
  bits: propBits,
  base,
  intValue,
  signed: propSigned,
  showBase = false,
  showBits = true,
  showSign = true,
  showBitHover = true,
  showAnalysis = true,
  caption,
  placeholder,
  floatFormat,
  floatHints = false,
  showColor = false,
  colorLabel,
  colorPart,
  colorValue,
  noWrap = false,
  maxNonAutoWidth,
  onSignChange,
}: CompactNumberViewProps) {
  // Calculate optimal state directly from intValue
  const optimalState = useMemo(
    () => compactNumberState({ type, base, intValue, bits: propBits, signed: propSigned }),
    [propBits, propSigned, type, base, intValue]
  );

  const bits = optimalState.bits;
  const signed = optimalState.signed;

  const [hoveredBit, setHoveredBit] = useState<number | null>(null);

  // Mask intValue to bit resolution for display
  const maskedIntValue = useMemo(() => {
    const mask = (1n << BigInt(bits)) - 1n;
    return intValue & mask;
  }, [intValue, bits]);

  // The float a view with the bits sheet's marks reads: decoded once per pattern and format, so a
  // re-render with the same value costs nothing (binary256's extremes take milliseconds to print)
  const hintFloat = useMemo(() => {
    const format = floatFormat === undefined ? undefined : FLOAT_FORMATS[floatFormat];
    if (!floatHints || type !== 'float' || format === undefined || format.bits !== bits)
      return null;
    const decoded = decodeFloat(maskedIntValue, format);
    const text = floatTextOf(decoded);
    return { decoded, text: text.text, exact: text.exact, tag: floatClassTag(decoded) };
  }, [floatHints, type, floatFormat, bits, maskedIntValue]);

  // Calculate display value
  const displayValue = useMemo(
    () => hintFloat?.text ?? compactNumberText({ type, base, intValue, bits, signed, floatFormat }),
    [hintFloat, type, base, intValue, bits, signed, floatFormat]
  );

  const labels = compactNumberLabels({
    type,
    base,
    bits,
    signed,
    showBits,
    showBase,
    showSign,
    floatFormat,
  });

  // The muted `≈` after a float shown rounded; the hover gives the exact value and the class tag
  const approx = hintFloat !== null && !hintFloat.exact;
  const hint = useCallback((): string | null => {
    if (hintFloat === null) return null;
    const { decoded, tag } = hintFloat;
    // A NaN's exact text is `NaN`: its hover is the tag alone
    if (decoded.class === 'nan') return tag || null;
    const exact = exactHoverText(decoded);
    return tag ? `${exact}\n${tag}` : exact;
  }, [hintFloat]);

  // Calculate width based on bits
  const width = useMemo(() => getWidthFromBits(bits), [bits]);

  const styleWidth = showAnalysis ? `${width}px` : (maxNonAutoWidth ?? 'auto');

  // Calculate optimal font size; the `≈` takes one more character
  const fontSize = getFontSize(placeholder ?? (approx ? `${displayValue}≈` : displayValue), width);

  const colorCssValue = useMemo(() => {
    if (!showColor || !colorPart) {
      return 'transparent';
    }

    const colorWordValue =
      bits === 8 ? Number(maskedIntValue) : extractRGBAColorPartFromKey(maskedIntValue, colorPart);

    return composePartialRGBAColor({ ...colorValue, [colorPart]: colorWordValue });
  }, [maskedIntValue, colorPart, colorValue, showColor, bits]);

  const handleSignClick = useCallback(() => {
    if (onSignChange) {
      onSignChange(!signed);
    }
  }, [onSignChange, signed]);

  const handleClipboardCopy = useCallback(() => {
    void clipboardManager.writeText(displayValue.toString());
  }, [displayValue]);

  return (
    <div
      className={styles.container}
      style={{
        width: styleWidth,
        maxWidth: styleWidth,
        minWidth: styleWidth,
      }}
    >
      <div
        className={cc([
          styles.view,
          styles.viewLocked,
          { [styles.viewNoWrap]: noWrap, [styles.viewHint]: hintFloat !== null },
        ])}
        style={{ fontSize: `${fontSize}rem`, cursor: 'default' }}
      >
        {approx && placeholder === undefined ? (
          // The `≈` stays on the last digit's line when a long value (binary256) wraps
          <>
            {displayValue.slice(0, -1)}
            <span className={styles.approxTail}>
              {displayValue.slice(-1)}
              <span className={styles.approx}>≈</span>
            </span>
          </>
        ) : (
          (placeholder ?? displayValue)
        )}
        {hintFloat !== null && placeholder === undefined && (
          <HoverHint hint={hint} disabled={!approx && !hintFloat.tag} />
        )}
      </div>
      {showAnalysis && (
        <div className={styles.analysis} style={{ opacity: 0.8 }}>
          <div className={styles.infoContainer}>
            <div className={styles.info}>
              {showBitHover && hoveredBit !== null ? (
                <span>BIT {hoveredBit + 1}</span>
              ) : caption !== undefined ? (
                <span>{caption}</span>
              ) : (
                <>
                  {labels.bits && <span>{labels.bits}</span>}
                  {labels.base && <span>{labels.base}</span>}
                  {labels.sign && <span onClick={handleSignClick}>{labels.sign}</span>}
                </>
              )}
            </div>
            {placeholder === undefined && (
              <div className={styles.copyButton} onClick={handleClipboardCopy}>
                <ClipboardIcon />
              </div>
            )}
          </div>
          {showBits && type === 'integer' && (
            <CompactBits
              bits={bits}
              intValue={maskedIntValue}
              onBitHover={showBitHover ? setHoveredBit : undefined}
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

export const CompactNumberView = memo(CompactNumberViewComponent);
