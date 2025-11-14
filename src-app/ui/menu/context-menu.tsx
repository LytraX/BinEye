import { Children, cloneElement, ReactElement, useState } from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
import { MenuSurface } from './menu-surface';
import { hasShortcutsInChildren, flattenMenuChildren } from './utils';
import {
  ContextMenuProps,
  MenuContextType,
  MenuItemProps,
  MenuSurfaceProps,
  MenuDividerProps,
} from './types';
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

  // Flatten MenuGroup children before processing
  const flattenedChildren = flattenMenuChildren(children);
  const hasShortcuts = hasShortcutsInChildren(flattenedChildren);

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
          {Children.map(flattenedChildren, (child, index) => {
            const element = child as ReactElement;
            if (element.type === MenuDivider) {
              const props = element.props as MenuDividerProps;
              const show = props.show ?? true;
              if (!show) return null;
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
