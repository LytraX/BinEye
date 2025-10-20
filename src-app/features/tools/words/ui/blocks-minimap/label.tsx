import { memo } from 'react';
import { blockTypeCaption } from '@utils/string';
import { BlockType } from '@shared/tools/words/domain/blocks';
import styles from './label.module.scss';

interface LabelProps {
  type: BlockType;
  index: number;
  bits: number;
  signed: boolean;
  showIndex: boolean;
  showBits: boolean;
  showType: boolean;
  showWord: boolean;
  fontSize: number;
  size: 'small' | 'normal';
}

function LabelComponent({
  type,
  index,
  bits,
  signed,
  showIndex,
  showBits,
  showType,
  showWord,
  // fontSize,
  size,
}: LabelProps) {
  return (
    <>
      {showIndex && <span>{index + 1}</span>}
      {showBits && (
        <span>
          {bits} {signed ? 'S' : 'U'}
        </span>
      )}
      {showType && (
        <span className={styles.type}>
          {blockTypeCaption(type, bits, { short: size === 'small' })}
        </span>
      )}
      {showWord && (
        <span>
          {index % 2 ? 'HI' : 'LO'}:{bits * 2}
        </span>
      )}
    </>
  );
}

export const Label = memo(LabelComponent);
