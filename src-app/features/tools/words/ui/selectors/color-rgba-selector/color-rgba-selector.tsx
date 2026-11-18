import React, { useMemo } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { ColorRGBAKeys } from '@shared/domain/colors';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import styles from './color-rgba-selector.module.scss';

interface ColorRGBASelectorProps {
  value: BitInt | null;
  rRef: React.Ref<HTMLDivElement | null>;
  gRef: React.Ref<HTMLDivElement | null>;
  bRef: React.Ref<HTMLDivElement | null>;
  aRef: React.Ref<HTMLDivElement | null>;
  /** The side the rows' dots are on: `right` for the selector's outputs, `left` for the composer's inputs */
  dotsSide?: 'left' | 'right';
}

function ColorRGBASelectorComponent({
  value,
  rRef,
  gRef,
  bRef,
  aRef,
  dotsSide = 'right',
}: ColorRGBASelectorProps) {
  // Extract RGBA values from BitInt
  // If no input, default to 0 for all channels
  // If input < 32-bit, treat as 32-bit (pad with zeros)
  // If input > 32-bit, take only first 32 bits
  const rgba = useMemo(() => {
    if (!value) {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    // Get color from first 32 bits (index 0)
    // BitInt.getColor32RGBA automatically handles different bit widths
    return value.getColor32RGBA(0);
  }, [value]);

  return (
    <div className={styles.container}>
      <div className={`${styles.channelsWrapper} ${dotsSide === 'left' ? styles.dotsLeft : ''}`}>
        <CompactNumberInput
          containerRef={rRef}
          type="integer"
          base={10}
          intValue={BigInt(rgba.r)}
          bits={8}
          signed={false}
          locked={true}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          showColor
          colorLabel="R"
          colorPart={ColorRGBAKeys.R}
          colorValue={{ a: 255 }}
        />
        <CompactNumberInput
          containerRef={gRef}
          type="integer"
          base={10}
          intValue={BigInt(rgba.g)}
          bits={8}
          signed={false}
          locked={true}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          showColor
          colorLabel="G"
          colorPart={ColorRGBAKeys.G}
          colorValue={{ a: 255 }}
        />
        <CompactNumberInput
          containerRef={bRef}
          type="integer"
          base={10}
          intValue={BigInt(rgba.b)}
          bits={8}
          signed={false}
          locked={true}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          showColor
          colorLabel="B"
          colorPart={ColorRGBAKeys.B}
          colorValue={{ a: 255 }}
        />
        <CompactNumberInput
          containerRef={aRef}
          type="integer"
          base={10}
          intValue={BigInt(rgba.a)}
          bits={8}
          signed={false}
          locked={true}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          showColor
          colorLabel="A"
          colorPart={ColorRGBAKeys.A}
          colorValue={{ r: rgba.r, g: rgba.g, b: rgba.b }}
        />
      </div>
    </div>
  );
}

export const ColorRGBASelector = React.memo(ColorRGBASelectorComponent);
