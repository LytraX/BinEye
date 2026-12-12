/** The row over a sheet that holds its view controls (`ViewControls`, collapsible) */
import type { HTMLAttributes } from 'react';
import cc from 'classcat';
import styles from './view-bar.module.scss';

export function ViewBar({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cc([styles.viewBar, className])} {...rest} />;
}
