import { memo } from 'react';
import cc from 'classcat';
import { ColorRGBAPart } from '@shared/tools/words/domain/blocks';
import styles from '../bitnum/header.module.scss';

interface HeaderProps {
  index: number;
  isFirstBlock: boolean;
  isLastBlock: boolean;
  focused: boolean;
  part: ColorRGBAPart;
  color: string;
  isAlpha: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}

function HeaderComponent({
  index,
  isFirstBlock,
  isLastBlock,
  focused,
  part,
  color,
  isAlpha,
  onMouseDown,
}: HeaderProps) {
  return (
    <div
      onMouseDown={onMouseDown}
      className={cc([
        styles.container,
        styles.containerColor,
        {
          [styles.firstBlock]: isFirstBlock,
          [styles.lastBlock]: isLastBlock,
          [styles.focused]: focused,
        },
      ])}
    >
      <div>
        <span className={styles.index}>{index + 1}</span>
        <span className={styles.colorText}>{part.charAt(0)}</span>
        <div
          className={cc([
            styles.color,
            {
              [styles.colorAlpha]: isAlpha,
            },
          ])}
        >
          <span style={{ backgroundColor: color }}>&nbsp;</span>
        </div>
      </div>
    </div>
  );
}

export const Header = memo(HeaderComponent);
