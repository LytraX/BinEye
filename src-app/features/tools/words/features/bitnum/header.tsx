import { memo } from 'react';
import cc from 'classcat';
import styles from './header.module.scss';

interface HeaderProps {
  bits: number;
  index: number;
  signed: boolean;
  blocksCount: number;
  focused: boolean;
  onSignPress: (e: React.MouseEvent<HTMLSpanElement>) => void;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}

function HeaderComponent({
  bits,
  index,
  signed,
  blocksCount,
  focused,
  onSignPress,
  onMouseDown,
}: HeaderProps) {
  const isFirstBlock = index === 0;
  const isLastBlock = index === blocksCount - 1;

  return (
    <div
      onMouseDown={onMouseDown}
      className={cc([
        styles.container,
        {
          [styles.firstBlock]: isFirstBlock,
          [styles.lastBlock]: isLastBlock,
          [styles.focused]: focused,
        },
      ])}
    >
      <div>
        <span className={styles.index}>{index + 1}</span>
        <span className={styles.bits} onMouseDown={onSignPress}>
          {bits} {signed ? 'S' : 'U'}
        </span>
        {/* Which half of the next larger word; the resolution's own word (one block) has none */}
        {blocksCount > 1 && (
          <span className={styles.word}>
            {index % 2 ? 'HI' : 'LO'}:{bits * 2}
          </span>
        )}
      </div>
    </div>
  );
}

export const Header = memo(HeaderComponent);
