import { Children, cloneElement, ReactElement, useEffect, useLayoutEffect, useRef } from 'react';
import cc from 'classcat';
import { LuCheck, LuChevronRight } from 'react-icons/lu';
import { shortcutManager } from '@services/shortcut-manager';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { MiddleCut } from '@ui/controls/middle-cut/middle-cut';
import { ownerWindowOf } from '@ui/owner-window';
import { formatShortcut, hasShortcutsInChildren, hasTickedInChildren } from './utils';
import { MenuItemProps, MenuSurfaceProps, MenuDividerProps } from './types';
import { MenuDivider } from './menu-divider';
import { MenuSurface } from './menu-surface';
import { firstItemIn, SUBMENU_PATH_SEPARATOR } from './menu-keys';
import { placeSubmenu } from './submenu-place';
import styles from './menu.module.scss';

export function MenuItem({
  label,
  symbol,
  icon,
  detail,
  line,
  quiet,
  hint,
  checked,
  reserveTick,
  onAction,
  shortcut,
  keys,
  disabled,
  data,
  show = true,
  children,
  context,
  isRoot,
  parentPath = [],
}: MenuItemProps) {
  const hasChildren = Children.count(children) > 0;
  const currentPath = [...parentPath, label];
  const pathKey = currentPath.join(SUBMENU_PATH_SEPARATOR);
  const parentKey = parentPath.length ? parentPath.join(SUBMENU_PATH_SEPARATOR) : null;
  const openPath = context?.hoveredItem ?? null;
  // The submenu is open while the open path is this item's or goes through it
  const localHovered =
    hasChildren &&
    openPath !== null &&
    (openPath === pathKey || openPath.startsWith(pathKey + SUBMENU_PATH_SEPARATOR));
  const itemRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  /** The submenu was opened from the keys: its first item takes the focus once it is shown */
  const focusSubmenu = useRef(false);
  // The tick column: this item's own tick, or any item of its group's tick
  const tickCol = checked !== undefined || reserveTick === true;

  useEffect(() => {
    if (shortcut && onAction) {
      shortcutManager.register(shortcut, onAction, 'menu');
      return () => shortcutManager.unregister(shortcut, 'menu');
    }
  }, [shortcut, onAction]);

  // A submenu shown is put inside the window before it is drawn (flipped, moved up, scrolling),
  // and again while it is open when the window resizes or its own size changes (a wider content)
  useLayoutEffect(() => {
    const menu = submenuRef.current;
    const item = itemRef.current;
    if (!localHovered || !menu || !item) return;
    const place = () => placeSubmenu(menu, item);
    place();
    const win = ownerWindowOf(menu);
    win.addEventListener('resize', place);
    const observer =
      typeof win.ResizeObserver === 'undefined' ? null : new win.ResizeObserver(place);
    observer?.observe(menu);
    return () => {
      win.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [localHovered]);

  useEffect(() => {
    if (!localHovered || !focusSubmenu.current || !submenuRef.current) return;
    focusSubmenu.current = false;
    firstItemIn(submenuRef.current)?.focus({ preventScroll: true });
  }, [localHovered]);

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
                ...(hasTickedInChildren(children) ? { reserveTick: true } : {}),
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

  const openSubmenu = (byKeys: boolean) => {
    if (context?.submenuByKeys) context.submenuByKeys.current = byKeys;
    context?.setHoveredItem(pathKey);
  };

  const closeSubmenu = () => context?.setHoveredItem(parentKey);

  const handleMouseEnter = () => {
    // The pointer is the latest input: the focus, when it is in the menu, follows it, so the
    // arrows go on from the item under the pointer
    const item = itemRef.current;
    const menu = item?.closest('[data-menu-root]');
    if (item && !disabled && menu?.contains(item.ownerDocument.activeElement)) {
      item.focus({ preventScroll: true });
    }
    // Opening this submenu closes a sibling's, whoever opened it
    if (hasChildren && !localHovered) openSubmenu(false);
  };

  // A submenu the pointer opened closes when the pointer leaves its item; one the keys opened
  // stays until the keys close it or a press lands elsewhere (the focus may be in it)
  const handleMouseLeave = () => {
    if (hasChildren && localHovered && !context?.submenuByKeys?.current) closeSubmenu();
  };

  // A submenu's keys: ArrowRight, Enter or Space on its item open it with the focus on its first
  // item; ArrowLeft or Escape in it close it, the focus back on its item (the menu stays open)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!hasChildren || disabled) return;
    const own = e.target === e.currentTarget;
    if (own && (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      if (localHovered && submenuRef.current) {
        if (context?.submenuByKeys) context.submenuByKeys.current = true;
        firstItemIn(submenuRef.current)?.focus({ preventScroll: true });
      } else {
        focusSubmenu.current = true;
        openSubmenu(true);
      }
    } else if (!own && localHovered && (e.key === 'ArrowLeft' || e.key === 'Escape')) {
      // Only the nearest open submenu closes: a deeper one's item stopped the key already
      e.preventDefault();
      e.stopPropagation();
      closeSubmenu();
      itemRef.current?.focus({ preventScroll: true });
    }
  };

  const shortcutText = shortcut ? formatShortcut(shortcut) : keys ? formatShortcut(keys) : null;
  const hasShortcuts = hasChildren ? hasShortcutsInChildren(children) : false;

  return (
    <div
      className={cc([
        styles.menuItem,
        symbol !== undefined && styles.withSymbol,
        icon !== undefined && styles.withIcon,
        detail !== undefined && styles.withDetail,
        line !== undefined && styles.withLine,
        quiet && styles.quiet,
        tickCol && styles.withTick,
        disabled && styles.disabled,
        hint && styles.withHint,
      ])}
      ref={itemRef}
      role={checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={checked !== undefined ? checked === true : undefined}
      aria-haspopup={hasChildren ? 'menu' : undefined}
      aria-expanded={hasChildren ? localHovered : undefined}
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      aria-description={hint}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      {...data}
    >
      {symbol !== undefined && <span className={styles.menuItemSymbol}>{symbol}</span>}
      {icon !== undefined && <span className={styles.menuItemIcon}>{icon}</span>}
      {/* The tick column: the tick is an SVG check — no text glyph a platform
          can draw as an emoji — and every item of a tickable group holds the column, so the
          labels line up ticked or not */}
      {tickCol && (
        <span className={styles.menuItemTick}>
          {checked === true ? <LuCheck size={13} /> : null}
        </span>
      )}
      {line === undefined ? (
        <span>{label}</span>
      ) : (
        <span className={styles.menuItemLines}>
          <span>{label}</span>
          <span className={styles.menuItemLine}>
            <MiddleCut text={line} />
          </span>
        </span>
      )}
      {detail !== undefined && <span className={styles.menuItemDetail}>{detail}</span>}
      {hint && (
        <HoverHint
          kind="both"
          stateHint={() => (disabled ? hint : null)}
          hint={() => hint}
          placement="top"
        />
      )}
      {/* Empty, it would still take the row's gap from the detail's end */}
      {(shortcutText || hasChildren) && (
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          {shortcutText && <span className={styles.menuItemShortcut}>{shortcutText}</span>}
          {hasChildren && <LuChevronRight className={styles.submenuArrow} size={13} />}
        </div>
      )}

      {hasChildren && localHovered && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={label}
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
              ...(hasTickedInChildren(children) ? { reserveTick: true } : {}),
            });
          })}
        </div>
      )}
    </div>
  );
}
