import { memo } from 'react';
import cc from 'classcat';
import { useBitsStore } from '../bits-store';
import { MinimapBlockSignature } from './minimap-block-signature';
import styles from './minimap-block.module.scss';

interface MinimapBlockProps {
  bits: number;
  index: number;
  blockCount: number;
  containerWidth: number;
}

function MinimapBlockComponent({
  bits,
  index,
  blockCount,
  containerWidth,
}: MinimapBlockProps) {
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const isFocused = focusedBlock[0] === bits && focusedBlock[1] === index;
  const blockWidth = containerWidth / blockCount;

  if (blockWidth < 20) {
    return null;
  }

  const showBits = blockWidth > 46;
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
        bits={bits}
        index={index}
        signed
        showBits={showBits}
        showWord={showWord}
        fontSize={fontSize}
        size="normal"
      />
    </div>
  );
}

export const MinimapBlock = memo(MinimapBlockComponent);
