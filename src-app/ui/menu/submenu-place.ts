/**
 * Where a submenu goes: beside its item, inside the window. It opens to the item's right; when it
 * would pass the window's right edge it opens to the left instead (if there's more room there). It
 * moves up when it would pass the bottom edge, never above the top, and scrolls inside itself when
 * it is taller than the window. The page itself never scrolls for a submenu.
 */

/** The room kept between a submenu and the window's edge */
export const SUBMENU_MARGIN = 4;

export interface SubmenuPlace {
  /** Opens to the item's left */
  flipped: boolean;
  /** How far up from the item's top it moves, in px */
  up: number;
  /** Its height's cap when taller than the window, else null */
  maxHeight: number | null;
}

/**
 * The place of a submenu measured where it opens by default (to the right, its top at the
 * item's): `menu` is its box there, `item` its item's, `view` the window's size
 */
export function submenuPlace(
  menu: { left: number; right: number; top: number; height: number; width: number },
  item: { left: number; right: number },
  view: { width: number; height: number }
): SubmenuPlace {
  const room = view.height - 2 * SUBMENU_MARGIN;
  const maxHeight = menu.height > room ? room : null;
  const height = maxHeight ?? menu.height;
  const roomRight = view.width - SUBMENU_MARGIN - item.right;
  const roomLeft = item.left - SUBMENU_MARGIN;
  const flipped = menu.right > view.width - SUBMENU_MARGIN && roomLeft > roomRight;
  const bottom = menu.top + height;
  const over = bottom - (view.height - SUBMENU_MARGIN);
  // Up by what passes the bottom, never past the window's top
  const up = over > 0 ? Math.min(over, menu.top - SUBMENU_MARGIN) : 0;
  return { flipped, up: Math.max(0, up), maxHeight };
}

/** Puts a shown submenu inside the window: measured at its default place, then moved */
export function placeSubmenu(menu: HTMLElement, item: HTMLElement): void {
  menu.style.left = '';
  menu.style.right = '';
  menu.style.marginLeft = '';
  menu.style.marginRight = '';
  menu.style.top = '';
  menu.style.maxHeight = '';
  menu.style.overflowY = '';
  // The window the menu is in
  const doc = menu.ownerDocument;
  const win = doc.defaultView;
  const view = {
    width: doc.documentElement.clientWidth || (win?.innerWidth ?? 0),
    height: doc.documentElement.clientHeight || (win?.innerHeight ?? 0),
  };
  const place = submenuPlace(menu.getBoundingClientRect(), item.getBoundingClientRect(), view);
  if (place.flipped) {
    menu.style.left = 'auto';
    menu.style.right = '100%';
    menu.style.marginLeft = '0';
    menu.style.marginRight = '-4px';
  }
  if (place.up) menu.style.top = `${-place.up}px`;
  if (place.maxHeight !== null) {
    menu.style.maxHeight = `${place.maxHeight}px`;
    menu.style.overflowY = 'auto';
  }
}
