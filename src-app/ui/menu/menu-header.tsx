import { MenuHeaderProps } from './types';
import styles from './menu.module.scss';

export function MenuHeader({ title }: MenuHeaderProps) {
  return <div className={styles.menuHeader}>{title}</div>;
}
