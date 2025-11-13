import { MenuSurfaceProps } from './types';
import styles from './menu.module.scss';

export function MenuSurface({ children, context }: MenuSurfaceProps) {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const closeMenu = () => {
    if (context) {
      context.closeAll();
    }
  };

  return (
    <div className={styles.menuSurface} onClick={handleClick}>
      {typeof children === 'function' ? children({ closeMenu }) : children}
    </div>
  );
}
