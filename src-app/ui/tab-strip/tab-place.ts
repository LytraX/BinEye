/** Where in a strip a dragged tab would go, measured on the tabs drawn */
import type { Point } from '@shared/domain/geometry';

/** How near a strip's end the pointer scrolls it, in CSS px */
const EDGE = 24;

export interface TabPlace {
  /** Among the strip's other tabs */
  index: number;
  /** The line between the two tabs, in its window; null at the place the tab has */
  line: { x: number; top: number; height: number } | null;
}

/** The last place a tab can take among the others: the temporary tab stays behind the kept ones */
export function lastPlace(
  tab: { temporary?: boolean } | undefined,
  others: readonly { temporary?: boolean }[]
): number {
  return tab?.temporary ? others.length : others.filter(other => !other.temporary).length;
}

/** Whether an element is drawn at a point of its window */
export function isIn({ x, y }: Point, el: Element | null | undefined): boolean {
  const box = el?.getBoundingClientRect();
  return !!box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
}

export function placeIn(strip: Element, id: string, x: number): TabPlace {
  const box = strip.getBoundingClientRect();
  const tabs = [...strip.querySelectorAll<HTMLElement>(':scope > [data-tab-id]')].map(el => ({
    id: el.dataset.tabId,
    temporary: el.dataset.tabTemporary !== undefined,
    rect: el.getBoundingClientRect(),
  }));
  const at = tabs.findIndex(tab => tab.id === id);
  const others = tabs.filter(tab => tab.id !== id);
  // Beyond the strip's ends the tabs scrolled out aren't what the pointer is on
  const pointer = Math.max(box.left, Math.min(x, box.right));
  const passed = others.filter(({ rect }) => rect.left + rect.width / 2 < pointer).length;
  const index = Math.min(passed, lastPlace(tabs[at], others));
  if (index === at) return { index, line: null };
  const before = others[index - 1]?.rect.right;
  const after = others[index]?.rect.left;
  const between = ((before ?? after ?? box.left) + (after ?? before ?? box.left)) / 2;
  const { top, height } = box;
  return {
    index,
    line: { x: Math.max(box.left + 1, Math.min(between, box.right - 1)), top, height },
  };
}

/** Which way the strip scrolls with the pointer there: 0 for neither */
export function scrollWay(strip: Element, x: number): -1 | 0 | 1 {
  const { left, right } = strip.getBoundingClientRect();
  if (x < left + EDGE) return -1;
  return x > right - EDGE ? 1 : 0;
}
