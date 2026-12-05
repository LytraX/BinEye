import type { ReactNode } from 'react';
import styles from './bm-node.module.scss';

export function MonitorSizeChip({ children }: { children: ReactNode }) {
  return <span className={styles.monitorSize}>{children}</span>;
}
