import { Children, cloneElement, ReactElement, useEffect, useState } from 'react';
import { shortcutManager } from '@services/shortcut-manager';
import { formatShortcut, hasShortcutsInChildren } from './utils';
import { MenuItemProps, MenuSurfaceProps, MenuDividerProps } from './types';
import { MenuDivider } from './menu-divider';
import { MenuSurface } from './menu-surface';
import styles from './menu.module.scss';

export function MenuItem({
  label,
  symbol,
  detail,
  onAction,
  shortcut,
  keys,
  disabled,
  show = true,
  children,
  context,
  isRoot,
  parentPath = [],
}: MenuItemProps) {
  const hasChildren = Children.count(children) > 0;
  const currentPath = [...parentPath, label];
  const [localHovered, setLocalHovered] = useState<boolean>(false);

  useEffect(() => {
    if (shortcut && onAction) {
      shortcutManager.register(shortcut, onAction, 'menu');
      return () => shortcutManager.unregister(shortcut, 'menu');
    }
  }, [shortcut, onAction]);

  if (!show) return null;

  if (isRoot && context) {
    const isActive = context.activeMenu === label;

    const handleClick = () => {
      if (context.activeMenu === label) {
        context.closeAll();
      } else {
        context.setActiveMenu(label);
        context.setHoveredItem(null);
      }
    };

    const handleMouseEnter = () => {
      if (context.activeMenu !== null) {
        context.setActiveMenu(label);
        context.setHoveredItem(null);
      }
    };

    const hasShortcuts = hasShortcutsInChildren(children);

    return (
      <div className={styles.menuButtonWrapper}>
        <button
          className={`${styles.menuButton} ${isActive ? styles.active : ''}`}
          onClick={handleClick}
          onMouseEnter={handleMouseEnter}
        >
          {label}
        </button>

        {isActive && hasChildren && (
          <div
            className={`${styles.dropdown} ${hasShortcuts ? styles.hasShortcuts : styles.noShortcuts}`}
          >
            {Children.map(children, (child, index) => {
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
                parentPath: currentPath,
              });
            })}
          </div>
        )}
      </div>
    );
  }

  const handleClick = () => {
    if (!disabled && onAction && context) {
      onAction();
      context.closeAll();
    }
  };

  const handleMouseEnter = () => {
    if (hasChildren) {
      setLocalHovered(true);
    }
  };

  const handleMouseLeave = () => {
    if (hasChildren) {
      setLocalHovered(false);
    }
  };

  const shortcutText = shortcut ? formatShortcut(shortcut) : keys ? formatShortcut(keys) : null;
  const hasShortcuts = hasChildren ? hasShortcutsInChildren(children) : false;

  return (
    <div
      className={`${styles.menuItem} ${symbol !== undefined ? styles.withSymbol : ''} ${
        detail !== undefined ? styles.withDetail : ''
      } ${disabled ? styles.disabled : ''}`}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {symbol !== undefined && <span className={styles.menuItemSymbol}>{symbol}</span>}
      <span>{label}</span>
      {detail !== undefined && <span className={styles.menuItemDetail}>{detail}</span>}
      <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
        {shortcutText && <span className={styles.menuItemShortcut}>{shortcutText}</span>}
        {hasChildren && <span className={styles.submenuArrow}>▶</span>}
      </div>

      {hasChildren && localHovered && (
        <div
          className={`${styles.submenu} ${hasShortcuts ? styles.hasShortcuts : styles.noShortcuts}`}
        >
          {Children.map(children, (child, index) => {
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
              parentPath: currentPath,
            });
          })}
        </div>
      )}
    </div>
  );
}
