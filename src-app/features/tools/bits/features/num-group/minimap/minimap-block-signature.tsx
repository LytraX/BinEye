import { memo } from 'react';
import { blockTypeCaption } from '@utils/string';
import { BlockType } from '@domain/types';
import styles from './minimap-block-signature.module.scss';

interface MinimapBlockSignatureProps {
  type: BlockType;
  index: number;
  bits: number;
  signed: boolean;
  showBits: boolean;
  showType: boolean;
  showWord: boolean;
  fontSize: number;
  size: 'small' | 'normal';
}

function MinimapBlockSignatureComponent({
  type,
  index,
  bits,
  signed,
  showBits,
  showType,
  showWord,
  // fontSize,
  size,
}: MinimapBlockSignatureProps) {
  return (
    <>
      <span>{index + 1}</span>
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

export const MinimapBlockSignature = memo(MinimapBlockSignatureComponent);
