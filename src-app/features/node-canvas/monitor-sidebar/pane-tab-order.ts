/**
 * Tab from pane to pane as they are seen, where they stand in another order in the page
 * (sidebar-panes.tsx). A browser with `reading-flow` does it by the style sheet; for the others the focus
 * is put at the start or the end of the next pane, and the browser goes on from there.
 */
import { useCallback, type KeyboardEvent, type RefObject } from 'react';
import { ownerDocumentOf, ownerWindowOf } from '@ui/owner-window';
import { tabbablesIn } from '@ui/menu/menu-keys';

/** The browser's own step of Tab, which comes after this, starts at that end of `el` */
function tabInto(el: Element, last: boolean): void {
  const mark = ownerDocumentOf(el).createElement('span');
  mark.tabIndex = -1;
  el[last ? 'append' : 'prepend'](mark);
  mark.focus({ preventScroll: true });
  ownerWindowOf(el).setTimeout(() => mark.remove());
}

/** `column` holds the panes' box, `box`, and after it whatever else the window has */
export function usePaneTabOrder(
  column: RefObject<HTMLElement | null>,
  box: RefObject<HTMLElement | null>
) {
  return useCallback(
    (e: KeyboardEvent) => {
      if (!column.current || !box.current || e.key !== 'Tab' || e.defaultPrevented) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const { CSS } = ownerWindowOf(box.current) as Window & typeof globalThis;
      if (CSS?.supports?.('reading-flow', 'flex-visual')) return;
      const target = e.target as Node;
      const made = [
        ...box.current.querySelectorAll<HTMLElement>(':scope > [data-monitor-sidebar-pane]'),
      ];
      const seen = [...made].sort((a, b) => Number(a.style.order) - Number(b.style.order));
      if (seen.every((pane, i) => pane === made[i])) return;
      const rest = [...column.current.children].filter(el => el !== box.current);
      const parts = [...seen, ...rest].map(el => ({ el, stops: tabbablesIn(el as HTMLElement) }));
      const at = parts.findIndex(({ el }) => el.contains(target));
      if (at < 0) return;
      const back = e.shiftKey;
      const ahead = back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      // Still in its own part
      if (parts[at].stops.some(el => target.compareDocumentPosition(el) & ahead)) return;
      // Around at the ends: from outside the browser would go to the pane that was made first
      const round = [...parts.slice(at + 1), ...parts.slice(0, at)].filter(
        ({ stops }) => stops.length
      );
      const next = back ? round.at(-1) : round[0];
      if (next) tabInto(next.el, back);
    },
    [column, box]
  );
}
