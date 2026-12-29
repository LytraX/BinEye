import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * What stands before a node's title in its header: a mark's box, centred on the title's text, and
 * the small icon both tools' monitors have in it. The header hides its whole title's overflow, so
 * the mark keeps its size and the text after it is what a narrow node cuts.
 */
import type { HTMLAttributes, ReactNode } from 'react';
import styles from './header-mark.module.scss';

/** The box of a mark before the title, whatever is in it */
export function HeaderMark({ children }: { children: ReactNode }) {
  return <span className={styles.mark}>{children}</span>;
}

/** An icon for a `HeaderMark`, a little quieter than the title */
export function HeaderIcon({
  title,
  ...props
}: Omit<HTMLAttributes<HTMLSpanElement>, 'className'>) {
  return (
    <span aria-label={title} {...props} {...hintProps({ help: title })} className={styles.icon} />
  );
}
