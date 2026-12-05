import {
  Children,
  cloneElement,
  ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popover } from '@ui/popover/popover';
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
import { lastInputWasKey } from './input-modality';
import { firstItemIn, itemOf, moveTo } from './menu-keys';
import styles from './menu.module.scss';

/** The first enabled item; a menu with none takes the focus itself (Escape and Tab close it) */
function focusFirst(menu: HTMLElement) {
  (firstItemIn(menu) ?? menu).focus({ preventScroll: true });
}

export function ContextMenu({
  anchorEl,
  open,
  onClose,
  placement = 'bottom-start',
  children,
}: ContextMenuProps) {
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  /** What had the focus when the menu opened: it gets it back when the menu closes with it */
  const trigger = useRef<HTMLElement | null>(null);
  const fromKeys = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    const held = document.activeElement;
    trigger.current = held instanceof HTMLElement && held !== document.body ? held : null;
    // Opened from the keyboard: the first item takes the focus, now or once the menu is in the page
    fromKeys.current = lastInputWasKey();
    if (fromKeys.current && menuRef.current) {
      fromKeys.current = false;
      focusFirst(menuRef.current);
    }
  }, [open]);

  const attach = useCallback((el: HTMLDivElement | null) => {
    menuRef.current = el;
    if (!el || !fromKeys.current) return;
    fromKeys.current = false;
    focusFirst(el);
  }, []);

  /**
   * Closes the menu. When the focus was in it (Escape, Tab, an item activated from the keys), it
   * goes back to what opened the menu, unless the item's action put it somewhere itself
   */
  const close = useCallback(() => {
    const menu = menuRef.current;
    const back = trigger.current;
    if (menu && back && menu.contains(document.activeElement)) {
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if ((!now || now === document.body) && back.isConnected)
          back.focus({ preventScroll: true });
      });
    }
    onClose();
  }, [onClose]);

  // Escape closes the menu wherever the focus is (a menu opened by the pointer leaves it on the
  // trigger), and only the menu: caught before the page's own Escape (clearing a selection). A key
  // pressed in the menu is left to it, so a field in the menu can take Escape for itself
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // The menu owns the keys pressed in it: none reaches what opened it (through the portal) or
    // the page's own keys
    e.stopPropagation();
    if (e.defaultPrevented) return;
    const item = itemOf(e.target);
    const onItem = item !== null || e.target === e.currentTarget;
    // Escape closes from anywhere in the menu; Tab from its items (a field's Tab moves in it)
    if (e.key === 'Escape' || (e.key === 'Tab' && onItem)) {
      e.preventDefault();
      close();
      return;
    }
    if (!item) {
      // The menu itself has the focus: the arrows go to its first or last item
      if (e.target === e.currentTarget && (e.key === 'ArrowDown' || e.key === 'Home')) {
        e.preventDefault();
        firstItemIn(e.currentTarget)?.focus({ preventScroll: true });
      }
      return;
    }
    const to = moveTo(item, e.key);
    if (to) {
      e.preventDefault();
      to.focus({ preventScroll: true });
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target === item) {
      e.preventDefault();
      if (item.getAttribute('aria-haspopup') !== 'menu') item.click();
    }
  };

  const context: MenuContextType = {
    activeMenu: null,
    setActiveMenu: () => {
      // No-op
    },
    hoveredItem,
    setHoveredItem,
    closeAll: close,
  };

  if (!open || !anchorEl) return null;

  // Flatten MenuGroup children before processing
  const flattenedChildren = flattenMenuChildren(children);
  const hasShortcuts = hasShortcutsInChildren(flattenedChildren);
  // A tickable group reserves one column so its labels line up.
  const reserveTick = hasTickedInChildren(flattenedChildren);

  return (
    <Popover
      onDismiss={onClose}
      open={open}
      anchorEl={anchorEl}
      placement={placement}
      slotProps={{ root: { style: { zIndex: 1000 } } }}
    >
      <ClickAwayListener onClickAway={onClose}>
        <div
          ref={attach}
          role="menu"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className={`${styles.contextMenu} ${hasShortcuts ? styles.hasShortcuts : styles.noShortcuts}`}
          // A press inside a menu must never reach what is under it. The Popper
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
    </Popover>
  );
}
