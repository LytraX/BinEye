import type { ReactNode } from 'react';
import styles from './bm-node.module.scss';

export function MonitorSizeChip({
  children,
  data,
}: {
  children: ReactNode;
  /** Data attributes (the e2e checks' way in) */
  data?: Record<`data-${string}`, string | boolean>;
}) {
  return (
    <span className={styles.monitorSize} {...data}>
      {children}
    </span>
  );
}
