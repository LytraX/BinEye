import { memo } from 'react';
import cc from 'classcat';
import { BlockType } from '@domain/types';
import { useBitsStore } from '@/bits/stores/bits-store';
import { MinimapBlockSignature } from './minimap-block-signature';
import styles from './minimap-block.module.scss';

interface MinimapBlockProps {
  type: BlockType;
  bits: number;
  index: number;
  blockCount: number;
  containerWidth: number;
}

function MinimapBlockComponent({
  type,
  bits,
  index,
  blockCount,
  containerWidth,
}: MinimapBlockProps) {
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const isFocused =
    focusedBlock[0] === type && focusedBlock[1] === bits && focusedBlock[2] === index;
  const blockWidth = containerWidth / blockCount;

  if (blockWidth < 20) {
    return null;
  }

  const isColor32 = type === 'color32';
  const showBits = !isColor32 && blockWidth > 46;
  const showType = isColor32 && blockWidth > 60;
  const showWord = blockWidth > 80;
  const smallSize = blockWidth < 96;
  let fontSize = 12;

  if (blockCount > 8) {
    fontSize = 8;
  }

  return (
    <div
      className={cc([
        styles.block,
        {
          [styles.small]: smallSize,
          [styles.focused]: isFocused,
        },
      ])}
    >
      <MinimapBlockSignature
        type={type}
        bits={bits}
        index={index}
        signed
        showBits={showBits}
        showType={showType}
        showWord={showWord}
        fontSize={fontSize}
        size={smallSize ? 'small' : 'normal'}
      />
    </div>
  );
}

export const MinimapBlock = memo(MinimapBlockComponent);
