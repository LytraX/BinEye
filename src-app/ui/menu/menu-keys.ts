/**
 * A menu's keys (one list of items at a time: the menu's, or an open submenu's):
 * - ArrowDown and ArrowUp move to the next and previous item, wrapping; Home and End to the first
 *   and last. Disabled items are passed over;
 * - Enter and Space activate the focused item (a click on it);
 * - ArrowRight and ArrowLeft open and close a submenu (handled by its item, `MenuItem`).
 */
import { isElement, isHTMLElement } from '@ui/owner-window';

const ITEM = '[role="menuitem"], [role="menuitemcheckbox"]';

/** Joins the labels of an open submenu's path (`MenuContextType.hoveredItem`) */
export const SUBMENU_PATH_SEPARATOR = '\u001f';

/**
 * What Tab moves through in a menu's own content (a surface's fields and buttons). A negative
 * tabindex takes an element out of the browser's Tab order (a segmented control's unselected
 * options, a number field's step buttons): it is left out of every part, or Tab would count a stop
 * the browser skips
 */
const TABBABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
]
  .map(part => `${part}:not([tabindex^="-"])`)
  .join(', ');

/** The elements Tab reaches in a menu (its items, focused by the arrows, aren't among them) */
export function tabbablesIn(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    e => !e.closest('[hidden], [inert]')
  );
}

/** The items of the list an item is in: its siblings that are items, disabled ones left out */
export function listOf(item: HTMLElement): HTMLElement[] {
  const parent = item.parentElement;
  if (!parent) return [item];
  return [...parent.children].filter(
    (e): e is HTMLElement =>
      isHTMLElement(e) && e.matches(ITEM) && e.getAttribute('aria-disabled') !== 'true'
  );
}

/** A list's first enabled item */
export function firstItemIn(list: HTMLElement): HTMLElement | null {
  for (const e of list.children)
    if (isHTMLElement(e) && e.matches(ITEM) && e.getAttribute('aria-disabled') !== 'true') return e;
  return null;
}

export function itemOf(target: EventTarget | null): HTMLElement | null {
  return isElement(target) ? target.closest<HTMLElement>(ITEM) : null;
}

/** The item a navigation key moves to from `item`; null for a key that doesn't move */
export function moveTo(item: HTMLElement, key: string): HTMLElement | null {
  const list = listOf(item);
  if (!list.length) return null;
  const at = list.indexOf(item);
  switch (key) {
    case 'ArrowDown':
      return list[(at + 1) % list.length];
    case 'ArrowUp':
      return list[(at - 1 + list.length) % list.length];
    case 'Home':
      return list[0];
    case 'End':
      return list[list.length - 1];
    default:
      return null;
  }
}
