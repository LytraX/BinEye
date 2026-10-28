import { PropsWithChildren } from 'react';
import cc from 'classcat';
import { DataAttributes } from '@utils/types';
import styles from './num-container.module.scss';

/**
 * A block's set-bit colour: passed to its bit grid, and set as a CSS variable on the block
 * (`--bitnum-selected-bit-color` in num-container.module.scss)
 */
export const SET_BIT_COLOR = '#f9e65c';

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
