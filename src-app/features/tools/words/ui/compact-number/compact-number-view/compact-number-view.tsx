import { memo, useCallback, useMemo, useState } from 'react';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { clipboardManager } from '@shared/services/clipboard-manager';
import { extractRGBAColorPartFromKey } from '@utils/color/extract';
import { composePartialRGBAColor } from '@utils/color/compose';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { CompactBits } from '../shared/compact-bits';
import { CompactNumberColorView } from '../shared/compact-number-color-view';
import {
  determineOptimalSignAndResolution,
  pickFloatResolution,
  getWidthFromBits,
  getFontSize,
  getSignLabel,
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
  showColor = false,
  colorLabel,
  colorPart,
  colorValue,
  noWrap = false,
  maxNonAutoWidth,
  onSignChange,
}: CompactNumberViewProps) {
  // Calculate optimal state directly from intValue
  const optimalState = useMemo(() => {
    if (type === 'float') {
      return {
        bits: propBits ?? pickFloatResolution(intValue),
        signed: true,
      };
    } else {
      const optimal = determineOptimalSignAndResolution(intValue, propSigned, propBits);
      return {
        bits: propBits ?? optimal.resolution,
        signed: propSigned ?? optimal.signed,
      };
    }
  }, [propBits, propSigned, type, intValue]);

  const bits = optimalState.bits;
  const signed = optimalState.signed;

  const [hoveredBit, setHoveredBit] = useState<number | null>(null);

  const floatMode: FloatStandard = bits === 8 ? 'E4M3' : 'IEEE754';

  // Mask intValue to bit resolution for display
  const maskedIntValue = useMemo(() => {
    const mask = (1n << BigInt(bits)) - 1n;
    return intValue & mask;
  }, [intValue, bits]);

  // Calculate display value
  const displayValue = useMemo(() => {
    return type === 'float'
      ? printToFloat(intValue, bits, floatMode)
      : printToBase({
          value: maskedIntValue,
          base,
          signed,
          bits,
        });
  }, [type, intValue, bits, floatMode, maskedIntValue, base, signed]);

  // Calculate width based on bits
  const width = useMemo(() => getWidthFromBits(bits), [bits]);

  const styleWidth = showAnalysis ? `${width}px` : (maxNonAutoWidth ?? 'auto');

  // Calculate optimal font size
  const fontSize = getFontSize(displayValue, width);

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
        className={cc([styles.view, styles.viewLocked, { [styles.viewNoWrap]: noWrap }])}
        style={{ fontSize: `${fontSize}rem`, cursor: 'default' }}
      >
        {displayValue}
      </div>
      {showAnalysis && (
        <div className={styles.analysis} style={{ opacity: 0.8 }}>
          <div className={styles.infoContainer}>
            <div className={styles.info}>
              {showBitHover && hoveredBit !== null ? (
                <span>BIT {hoveredBit + 1}</span>
              ) : (
                <>
                  {showBits && <span>{bits} BIT</span>}
                  {showBase && <span>{type === 'integer' ? `BASE ${base}` : `FLOAT ${bits}`}</span>}
                  {showSign && type !== 'float' && (
                    <span onClick={handleSignClick}>{getSignLabel(signed)}</span>
                  )}
                </>
              )}
            </div>
            <div className={styles.copyButton} onClick={handleClipboardCopy}>
              <ClipboardIcon />
            </div>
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
