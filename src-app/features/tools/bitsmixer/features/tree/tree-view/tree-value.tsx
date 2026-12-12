/**
 * The value's place in a row of the Tree view, the same for every format.
 */
import React from 'react';
import cc from 'classcat';
import { CutHint } from '@ui/controls/hint-tooltip';
import styles from '../tree-view.module.scss';

/**
 * A row's value: it takes the room the key leaves, and gives it up first when the row is too
 * narrow, down to a readable minimum (`.value`'s width, or its own text when shorter); then the key
 * shrinks. Its text ends with "…" when cut, the whole of it on hover and on keyboard focus
 */
export function TreeValue({
  className,
  focused,
  note,
  date,
  kind,
  children,
}: {
  className: string | undefined;
  focused: boolean;
  note?: string;
  date?: number;
  kind?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={styles.value}
      data-bm-tree-value
      data-bm-tree-date={date}
      data-bm-tree-kind={kind}
    >
      <span className={cc([styles.valueText, className])}>
        {children}
        <CutHint focused={focused} note={note} />
      </span>
    </span>
  );
}
