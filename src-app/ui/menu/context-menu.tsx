import { Children, cloneElement, ReactElement, useState } from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
import { MenuSurface } from './menu-surface';
import { hasShortcutsInChildren } from './utils';
import { ContextMenuProps, MenuContextType, MenuItemProps, MenuSurfaceProps } from './types';
import { MenuDivider } from './menu-divider';
import styles from './menu.module.scss';

export function ContextMenu({
  anchorEl,
  open,
  onClose,
  placement = 'bottom-start',
  children,
}: ContextMenuProps) {
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);

  const context: MenuContextType = {
    activeMenu: null,
    setActiveMenu: () => {
      // No-op
    },
    hoveredItem,
    setHoveredItem,
    closeAll: onClose,
  };

  if (!open || !anchorEl) return null;

  const hasShortcuts = hasShortcutsInChildren(children);

  return (
    <Popper
      open={open}
      anchorEl={anchorEl}
      placement={placement}
      slotProps={{ root: { style: { zIndex: 1000 } } }}
    >
      <ClickAwayListener onClickAway={onClose}>
        <div
          className={`${styles.contextMenu} ${hasShortcuts ? styles.hasShortcuts : styles.noShortcuts}`}
        >
          {Children.map(children, (child, index) => {
            const element = child as ReactElement;
            if (element.type === MenuDivider) {
              return <div key={index} className={styles.menuDivider} />;
            }
            if (element.type === MenuSurface) {
              return cloneElement(element as ReactElement<MenuSurfaceProps>, {
                key: index,
                context,
              });
            }
            return cloneElement(element as ReactElement<MenuItemProps>, {
              key: index,
              context,
              isRoot: false,
              parentPath: [],
            });
          })}
        </div>
      </ClickAwayListener>
    </Popper>
  );
}
