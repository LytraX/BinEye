import styles from './animation-layout.module.scss';

export function AnimationLayout({ children }: { children: React.ReactNode }) {
  return <div className={styles.layout}>{children}</div>;
}
