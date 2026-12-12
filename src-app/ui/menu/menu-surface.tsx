import { Box } from '@mui/joy';
import { MenuHeader } from './menu-header';
import { MenuSurfaceProps } from './types';
import styles from './menu.module.scss';

export function MenuSurface({
  children,
  context,
  title,
  show = true,
  flush = false,
  ...rest
}: MenuSurfaceProps) {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const closeMenu = () => {
    if (context) {
      context.closeAll();
    }
  };

  if (!show) return null;

  return (
    <div
      className={flush ? undefined : styles.menuSurface}
      data-menu-flush={flush || undefined}
      onClick={handleClick}
    >
      {title && <MenuHeader title={title} />}
      <Box {...rest}>{typeof children === 'function' ? children({ closeMenu }) : children}</Box>
    </div>
  );
}
