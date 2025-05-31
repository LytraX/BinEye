import { memo } from 'react';
import cc from 'classcat';
import styles from './header.module.scss';

interface HeaderProps {
  bits: number;
  index: number;
  blocksCount: number;
  focused: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}

function HeaderComponent({
  bits,
  index,
  blocksCount,
  focused,
  onMouseDown,
}: HeaderProps) {
  const isFirstBlock = index === 0;
  const isLastBlock = index === blocksCount - 1;
  const signed = false;

  return (
    <div
      key={index}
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
        <span className={styles.bits}>
          {bits} {signed ? 'S' : 'U'}
        </span>
        <span className={styles.word}>
          {index % 2 ? 'HI' : 'LO'}:{bits * 2}
        </span>
      </div>
    </div>
  );
}

export const Header = memo(HeaderComponent);
