import { memo, useCallback, useMemo, useState } from 'react';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { clipboardManager } from '@shared/services/clipboard-manager';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { CompactBits } from '../shared/compact-bits';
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

  // Calculate optimal font size
  const fontSize = getFontSize(displayValue, width);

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
        width: `${width}px`,
        maxWidth: `${width}px`,
        minWidth: `${width}px`,
      }}
    >
      <div
        className={cc([styles.view, styles.viewLocked])}
        style={{ fontSize: `${fontSize}rem`, cursor: 'default' }}
      >
        {displayValue}
      </div>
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
    </div>
  );
}

export const CompactNumberView = memo(CompactNumberViewComponent);
