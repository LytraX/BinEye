import { useState } from 'react';
import cc from 'classcat';
import { loadMarked } from '@utils/load-marks';
import { startsOverPage } from './start-loader/start-status';
import styles from './animation-layout.module.scss';

export function AnimationLayout({ children }: { children: React.ReactNode }) {
  // The app's first page takes the place of the same page from the server: nothing fades in
  const [still] = useState(() => startsOverPage() && !loadMarked('react-commit'));
  return <div className={cc([styles.layout, still && styles.still])}>{children}</div>;
}
