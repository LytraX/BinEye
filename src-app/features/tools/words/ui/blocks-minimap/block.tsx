import { memo } from 'react';
import cc from 'classcat';
import { BlockType } from '@shared/domain/blocks';
import { Label } from './label';
import styles from './block.module.scss';

interface BlockProps {
  type: BlockType;
  bits: number;
  index: number;
  /** Offset and length as ratios of the content */
  position: number;
  size: number;
  /** Length in px of the track */
  pxSize: number;
  blocksCount: number;
  isHorizontal: boolean;
  isFocused?: boolean;
  isSigned?: boolean;
}

function BlockComponent({
  type,
  bits,
  index,
  position,
  size,
  pxSize,
  blocksCount,
  isHorizontal,
  isFocused = false,
  isSigned = false,
}: BlockProps) {
  if (pxSize < 20) {
    return null;
  }

  const isColor32 = type === 'color32';
  // Each limit is the width of the longest label it lets in, so a label never outgrows its block
  const showIndex = isHorizontal;
  const showBits = isHorizontal && !isColor32 && pxSize > 52;
  const showType = !isHorizontal || (isColor32 && pxSize > 60);
  // A row of one block is the resolution's own word: it isn't half of a larger one
  const showWord = isHorizontal && pxSize > 90 && blocksCount > 1;
  const smallSize = !isHorizontal || pxSize < (isColor32 ? 135 : 108);
  let fontSize = 12;

  if (blocksCount > 8) {
    fontSize = 8;
  }

  return (
    <div
      style={
        {
          '--horizontal-size': isHorizontal ? `${size * 100}%` : '100%',
          '--horizontal-offset': isHorizontal ? `${position * 100}%` : 'unset',
          '--horizontal-border-width': isHorizontal ? '1px' : '0',
          '--vertical-size': isHorizontal ? '100%' : `${size * 100}%`,
          '--vertical-offset': isHorizontal ? 'unset' : `${position * 100}%`,
          '--vertical-border-width': isHorizontal ? '0' : '1px',
        } as React.CSSProperties
      }
      className={cc([
        styles.block,
        {
          [styles.small]: smallSize,
          [styles.focused]: isFocused,
        },
      ])}
    >
      <div>
        <Label
          type={type}
          bits={bits}
          index={index}
          signed={isSigned}
          showIndex={showIndex}
          showBits={showBits}
          showType={showType}
          showWord={showWord}
          fontSize={fontSize}
          size={smallSize ? 'small' : 'normal'}
        />
      </div>
    </div>
  );
}

export const Block = memo(BlockComponent);
