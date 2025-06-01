import { memo } from 'react';
import cc from 'classcat';
import { useBitsStore } from '../bits-store';
import styles from './bits.module.scss';

interface BitsProps {
  bits: number;
  index: number;
  intValue: bigint;
}

function BitsComponent({ bits, index, intValue }: BitsProps) {
  const toggleWordBit = useBitsStore(state => state.toggleWordBit);

  const handleMouseDown = (bitIndex: number) => () => {
    toggleWordBit(index, bits, bitIndex);
  };

  return (
    <div className={cc([styles.container, { [styles.vertical]: bits >= 100 }])}>
      {Array.from({ length: bits }, (_, bit) => (
        <div
          key={`bitnum${bits}-bits${index}-bit${bit}`}
          className={cc({
            [styles.verticalBit]: bits - bit >= 100,
            [styles.selected]: intValue & (1n << BigInt(bits - bit - 1)),
          })}
          onMouseDown={handleMouseDown(bits - bit - 1)}
        >
          <span>{bits - bit}</span>
        </div>
      ))}
    </div>
  );
}

export const Bits = memo(BitsComponent);
