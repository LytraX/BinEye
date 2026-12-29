import { memo, useCallback, useMemo, useState } from 'react';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { extractRGBAColorPartFromKey } from '@utils/color/extract';
import { composePartialRGBAColor } from '@utils/color/compose';
import { decodeFloat } from '@shared/utils/float/decode';
import { FLOAT_FORMATS, FloatFormatName } from '@shared/utils/float/formats';
import { floatTextOf } from '@shared/utils/float/text';
import { exactHoverText, floatClassTag } from '../shared/float-text';
import { HoverHint } from '../../hint-tooltip';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import { CompactNumberCopy } from '../shared/compact-number-copy';
import {
  compactNumberLabels,
  compactNumberState,
  compactNumberText,
} from '@shared/utils/compact-number';
import { getWidthFromBits, getFontSize } from '../shared/number-font';
import { EdgePill, EdgeStrip, edgeClasses } from '../../edge-frame/edge-frame';
import styles from '../shared/compact-number-input.module.scss';

export interface CompactNumberViewProps {
  type: BlockType;
  bits?: BitIntResolution;
  base: number;
  intValue: bigint;
  signed?: boolean;
  showBase?: boolean;
  showBits?: boolean;
  /** The dots of the bits, under the chips. Shown with them unless this says no */
  showBitDots?: boolean;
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
  /**
   * The row's width, in CSS px, in place of the one its bits have. The text keeps its size, and gets
   * smaller only where the row is narrower
   */
  rowWidth?: number;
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
  showBitDots = true,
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
  rowWidth,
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
  const ownWidth = getWidthFromBits(bits);
  const width = rowWidth ?? ownWidth;

  const styleWidth = showAnalysis ? `${width}px` : (maxNonAutoWidth ?? 'auto');

  // Calculate optimal font size; the `≈` takes one more character
  const fontSize = getFontSize(
    placeholder ?? (approx ? `${displayValue}≈` : displayValue),
    Math.min(width, ownWidth)
  );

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

  return (
    <div
      className={cc([styles.container, edgeClasses.cornerOnHover])}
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
          <HoverHint kind="state" hint={hint} disabled={!approx && !hintFloat.tag} />
        )}
      </div>
      {showAnalysis && (
        <EdgeStrip>
          <EdgePill
            corner={
              placeholder === undefined && <CompactNumberCopy text={displayValue.toString()} />
            }
          >
            {showBitHover && hoveredBit !== null ? (
              <span>BIT {hoveredBit + 1}</span>
            ) : caption !== undefined ? (
              <span>{caption}</span>
            ) : (
              <>
                {labels.bits && <span>{labels.bits}</span>}
                {labels.base && <span>{labels.base}</span>}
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
          {showBits && showBitDots && type === 'integer' && (
            <CompactBits
              bits={bits}
              intValue={maskedIntValue}
              onBitHover={showBitHover ? setHoveredBit : undefined}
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

export const CompactNumberView = memo(CompactNumberViewComponent);
