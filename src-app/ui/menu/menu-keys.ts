/**
 * A menu's keys (one list of items at a time: the menu's, or an open submenu's):
 * - ArrowDown and ArrowUp move to the next and previous item, wrapping; Home and End to the first
 *   and last. Disabled items are passed over;
 * - Enter and Space activate the focused item (a click on it);
 * - ArrowRight and ArrowLeft open and close a submenu (handled by its item, `MenuItem`);
 * - a row of choices in a menu's own content (`role="menuitemradio"`: a frame's colours) is one stop
 *   of ArrowDown and ArrowUp, its chosen one; ArrowRight and ArrowLeft move in it, wrapping.
 */
import { isElement, isHTMLElement } from '@ui/owner-window';

const ITEM = '[role="menuitem"], [role="menuitemcheckbox"]';
const CHOICE = '[role="menuitemradio"]';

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

const choicesIn = (part: Element) => [
  ...part.querySelectorAll<HTMLElement>(`${CHOICE}:not([disabled])`),
];

/** Where ArrowDown and ArrowUp stop in a list: its items and rows of choices, not disabled ones */
export function stopsIn(list: Element): HTMLElement[] {
  return [...list.children].flatMap(part => {
    if (!isHTMLElement(part)) return [];
    if (part.matches(ITEM)) return part.getAttribute('aria-disabled') === 'true' ? [] : part;
    const choices = choicesIn(part);
    return choices.find(e => e.getAttribute('aria-checked') === 'true') ?? choices[0] ?? [];
  });
}

/** A list's first enabled item */
export const firstItemIn = (list: HTMLElement): HTMLElement | null => stopsIn(list)[0] ?? null;

export function itemOf(target: EventTarget | null): HTMLElement | null {
  return isElement(target) ? target.closest<HTMLElement>(`${ITEM}, ${CHOICE}`) : null;
}

/** The item a navigation key moves to from `item`; null for a key that doesn't move */
export function moveTo(item: HTMLElement, key: string): HTMLElement | null {
  const isChoice = item.matches(CHOICE);
  const list = isChoice ? item.closest('[role="menu"]') : item.parentElement;
  const part = list && [...list.children].find(e => e.contains(item));
  if (!part) return null;
  const next = (among: HTMLElement[], at: number, by: 1 | -1) =>
    among[(at + by + among.length) % among.length];
  const stops = stopsIn(list);
  const at = stops.findIndex(e => part.contains(e));
  const choices = isChoice ? choicesIn(part) : [];
  switch (key) {
    case 'ArrowDown':
      return next(stops, at, 1);
    case 'ArrowUp':
      return next(stops, at, -1);
    case 'ArrowRight':
      return isChoice ? next(choices, choices.indexOf(item), 1) : null;
    case 'ArrowLeft':
      return isChoice ? next(choices, choices.indexOf(item), -1) : null;
    case 'Home':
      return stops[0];
    case 'End':
      return stops[stops.length - 1];
    default:
      return null;
  }
}
