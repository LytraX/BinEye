import { Children, cloneElement, ReactElement, useState } from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
import { MenuSurface } from './menu-surface';
import { hasShortcutsInChildren, hasTickedInChildren, flattenMenuChildren } from './utils';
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
  // A group where any item can be ticked reserves the tick column for all of them (task 160
  // fix 1): the labels line up whether ticked or not
  const reserveTick = hasTickedInChildren(flattenedChildren);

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
          // A press inside a menu must never reach what is under it (task 160 fix 1). The Popper
          // renders the menu through a *portal*, yet React still propagates its events through the
          // portal to the ancestors in the React tree — so the handler of the node that opened
          // the menu (select, drag, re-anchor) would fire before the item's action; the junction's
          // dot re-anchored its menu under every press, and no item could be clicked. The
          // click-away listener lives on the document and ignores presses inside its own child,
          // so stopping the press here keeps closing as it was
          onMouseDown={e => e.stopPropagation()}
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
              ...(reserveTick ? { reserveTick: true } : {}),
            });
          })}
        </div>
      </ClickAwayListener>
    </Popper>
  );
}
