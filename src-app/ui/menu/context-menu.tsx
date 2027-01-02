import {
  Children,
  cloneElement,
  ReactElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import type { PopperProps } from '@mui/base/Popper';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { DOCUMENT_UNDO } from '@ui/controls/document-undo';
import { MenuLayer } from '@ui/layers';
import { Popover } from '@ui/popover/popover';
import { isElement, isHTMLElement, isNode, useOwnerWindow } from '@ui/owner-window';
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
import { firstItemIn, itemOf, moveTo, stopsIn, tabbablesIn } from './menu-keys';
import { useMenuTrigger } from './use-menu-trigger';
import styles from './menu.module.scss';

/**
 * The first enabled item; a menu with none takes the focus itself (Escape closes it, Tab enters
 * its content). A menu whose content took the focus already (a field or button of its own that
 * focuses itself) keeps it there
 */
function focusFirst(menu: HTMLElement) {
  // Opened by the keys: the keys' item looks chosen, not one the pointer happens to rest on
  noteInput(menu, 'keys');
  if (menu.contains(menu.ownerDocument.activeElement)) return;
  (firstItemIn(menu) ?? menu).focus({ preventScroll: true });
}

/** A menu with room neither below nor above moves over what opened it, to stay in the window */
const INSIDE: PopperProps['popperOptions'] = {
  modifiers: [{ name: 'preventOverflow', options: { altAxis: true, tether: false, padding: 8 } }],
};

/** Which input acts on the menu last, the keys or the pointer: only its item looks chosen */
function noteInput(menu: HTMLElement, input: 'keys' | 'pointer') {
  if (menu.dataset.menuInput !== input) menu.dataset.menuInput = input;
}

export function ContextMenu({
  anchorEl,
  triggerEl,
  open,
  onClose,
  placement = 'bottom-start',
  zIndex: ownLayer,
  children,
}: ContextMenuProps) {
  const layer = useContext(MenuLayer);
  const zIndex = ownLayer ?? layer;
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const submenuByKeys = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  /** What had the focus when the menu opened: it gets it back when the menu closes with it */
  const trigger = useRef<HTMLElement | null>(null);
  const fromKeys = useRef(false);
  const win = useOwnerWindow();

  useLayoutEffect(() => {
    if (!open) return;
    setHoveredItem(null);
    const held = win.document.activeElement;
    trigger.current = isHTMLElement(held) && held !== win.document.body ? held : null;
    // Opened from the keyboard: the first item takes the focus, now or once the menu is in the page
    fromKeys.current = lastInputWasKey();
    if (fromKeys.current && menuRef.current) {
      fromKeys.current = false;
      focusFirst(menuRef.current);
    }
  }, [open, win]);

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
    const doc = menu?.ownerDocument;
    if (menu && back && doc && menu.contains(doc.activeElement)) {
      (doc.defaultView ?? win).requestAnimationFrame(() => {
        const now = doc.activeElement;
        if ((!now || now === doc.body) && back.isConnected) back.focus({ preventScroll: true });
      });
    }
    onClose();
  }, [onClose, win]);
  const menuButton =
    triggerEl ??
    (isHTMLElement(anchorEl) && anchorEl.matches('button, [role="button"]') ? anchorEl : null);
  useMenuTrigger(open ? menuButton : null, close);

  // Escape closes the menu wherever the focus is (a menu opened by the pointer leaves it on the
  // trigger), and only the menu: caught before the page's own Escape (clearing a selection). Down
  // and Up from outside it take the keys into it, on its first or last item. A key pressed in the
  // menu is left to it, so a field in the menu can take Escape for itself
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const menu = menuRef.current;
      if (e.defaultPrevented || !menu) return;
      if (isNode(e.target) && menu.contains(e.target)) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const to = stopsIn(menu).at(e.key === 'ArrowDown' ? 0 : -1);
        if (!to) return;
        e.preventDefault();
        e.stopPropagation();
        noteInput(menu, 'keys');
        to.focus({ preventScroll: true });
        return;
      }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    win.addEventListener('keydown', onKey, true);
    return () => win.removeEventListener('keydown', onKey, true);
  }, [open, close, win]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // The menu owns the keys pressed in it: none reaches what opened it (through the portal) or
    // the page's own keys, but undo's from a field that leaves them to the document
    if (
      isElement(e.target) &&
      e.target.hasAttribute(DOCUMENT_UNDO) &&
      (isShortcut(e, 'history.undo') || isShortcut(e, 'history.redo'))
    )
      return;
    e.stopPropagation();
    if (e.defaultPrevented) return;
    const item = itemOf(e.target);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      tab(e);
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

  /**
   * Tab: from an item it closes the menu. In the menu's own content (a surface's fields and
   * buttons) it moves as it does in the page, and closes the menu from the last one (Shift+Tab from
   * the first); from the menu itself, or a part of the content that holds the focus (a panel), it
   * enters that content's stops, or closes a menu without any
   */
  const tab = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const menu = e.currentTarget;
    const stops = tabbablesIn(menu);
    if (itemOf(e.target) !== null || !stops.length) {
      e.preventDefault();
      close();
      return;
    }
    const at = stops.indexOf(e.target as HTMLElement);
    // The menu itself, or a part of its content that holds the focus without being a stop
    if (at === -1) {
      e.preventDefault();
      (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus({ preventScroll: true });
      return;
    }
    if (e.shiftKey ? at === 0 : at === stops.length - 1) {
      e.preventDefault();
      close();
    }
  };

  const context: MenuContextType = {
    activeMenu: null,
    setActiveMenu: () => {
      // No-op
    },
    hoveredItem,
    setHoveredItem,
    submenuByKeys,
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
      popperOptions={INSIDE}
      slotProps={{ root: { style: { zIndex } } }}
    >
      <ClickAwayListener onClickAway={onClose}>
        <div
          ref={attach}
          role="menu"
          tabIndex={-1}
          data-menu-root=""
          onKeyDown={onKeyDown}
          onKeyDownCapture={e => noteInput(e.currentTarget, 'keys')}
          onMouseMove={e => noteInput(e.currentTarget, 'pointer')}
          // The keys' item in a menu longer than the window
          onFocus={e => {
            const menu = e.currentTarget;
            if (menu.scrollHeight > menu.clientHeight)
              e.target.scrollIntoView({ block: 'nearest' });
          }}
          className={`${styles.contextMenu} ${hasShortcuts ? styles.hasShortcuts : styles.noShortcuts}`}
          // A press inside a menu must never reach what is under it. The Popper
          // renders the menu through a *portal*, yet React still propagates its events through the
          // portal to the ancestors in the React tree — so the handler of the node that opened
          // the menu (select, drag, re-anchor) would fire before the item's action; the junction's
          // dot re-anchored its menu under every press, and no item could be clicked. The
          // click-away listener lives on the document and ignores presses inside its own child,
          // so stopping the press here keeps closing as it was
          onMouseDown={e => {
            e.stopPropagation();
            // A press outside the open submenu's item closes that submenu, the keys' too
            if (!(isElement(e.target) && e.target.closest('[aria-expanded="true"]')))
              setHoveredItem(null);
          }}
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
