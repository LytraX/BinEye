import { PropsWithChildren } from 'react';
import cc from 'classcat';
import { DataAttributes } from '@utils/types';
import styles from './num-container.module.scss';

interface NumContainerProps extends DataAttributes {
  isFocused: boolean;
  minWidth: number;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Focus moved into the block (React focus events bubble, through portals too) */
  onFocus?: (e: React.FocusEvent<HTMLDivElement>) => void;
}

export function NumContainer({
  isFocused,
  minWidth,
  onMouseDown,
  onFocus,
  children,
  ...dataAttrs
}: PropsWithChildren<NumContainerProps>) {
  return (
    <div
      {...dataAttrs}
      className={cc([styles.container, { [styles.focused]: isFocused }])}
      style={{ minWidth }}
      onMouseDown={onMouseDown}
      onFocus={onFocus}
    >
      {children}
    </div>
  );
}
