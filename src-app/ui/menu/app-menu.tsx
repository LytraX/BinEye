import { useState, Children, cloneElement, ReactElement } from 'react';
import { AppMenuProps, MenuContextType, MenuItemProps } from './types';
import { MenuItem } from './menu-item';
import { flattenMenuChildren } from './utils';
import styles from './menu.module.scss';

export function AppMenu({ children }: AppMenuProps) {
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);

  const context: MenuContextType = {
    activeMenu,
    setActiveMenu,
    hoveredItem,
    setHoveredItem,
    closeAll: () => {
      setActiveMenu(null);
      setHoveredItem(null);
    },
  };

  // Flatten MenuGroup children before filtering
  const flattenedChildren = flattenMenuChildren(children);
  const rootChildren = flattenedChildren.filter(
    child => (child as ReactElement).type === MenuItem
  ) as ReactElement<MenuItemProps>[];

  return (
    <>
      <div className={styles.appMenubar}>
        {activeMenu && <div className={styles.dropdownOverlay} onClick={context.closeAll} />}
        {rootChildren.map((child, index) =>
          cloneElement(child, { key: index, context, isRoot: true })
        )}
      </div>
    </>
  );
}
