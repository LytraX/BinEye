import { memo } from 'react';
import cc from 'classcat';
import { BlockType } from '@shared/tools/words/domain/blocks';
import { Label } from './label';
import styles from './block.module.scss';

interface BlockProps {
  style?: React.CSSProperties;
  type: BlockType;
  bits: number;
  index: number;
  size: number;
  blocksCount: number;
  isHorizontal: boolean;
  isFocused?: boolean;
  isSigned?: boolean;
}

function BlockComponent({
  style,
  type,
  bits,
  index,
  size,
  blocksCount,
  isHorizontal,
  isFocused = false,
  isSigned = false,
}: BlockProps) {
  if (size < 20) {
    return null;
  }

  const isColor32 = type === 'color32';
  const showIndex = isHorizontal;
  const showBits = isHorizontal && !isColor32 && size > 46;
  const showType = !isHorizontal || (isColor32 && size > 60);
  const showWord = isHorizontal && size > 80;
  const smallSize = !isHorizontal || size < 96;
  let fontSize = 12;

  if (blocksCount > 8) {
    fontSize = 8;
  }

  return (
    <div
      style={style}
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
