/**
 * Tab from pane to pane as they are seen, where they stand in another order in the page
 * (sidebar-panes.tsx). A browser with `reading-flow` does it by the style sheet; for the others the focus
 * is put at the start or the end of the next pane, and the browser goes on from there.
 */
import { useCallback, type KeyboardEvent, type RefObject } from 'react';
import { ownerWindowOf } from '@ui/owner-window';
import { tabbablesIn } from '@ui/menu/menu-keys';

/** The browser's own step of Tab, which comes after this, starts at that place */
function tabFrom(put: (mark: HTMLElement) => void, win: Window): void {
  const mark = win.document.createElement('span');
  mark.tabIndex = -1;
  put(mark);
  mark.focus({ preventScroll: true });
  win.setTimeout(() => mark.remove());
}

export function usePaneTabOrder(ref: RefObject<HTMLElement | null>) {
  return useCallback(
    (e: KeyboardEvent) => {
      const box = ref.current;
      if (!box || e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented)
        return;
      const win = ownerWindowOf(box) as Window & typeof globalThis;
      if (win.CSS?.supports?.('reading-flow', 'flex-visual')) return;
      const target = e.target as Node;
      const made = [...box.querySelectorAll<HTMLElement>(':scope > [data-monitor-sidebar-pane]')];
      const seen = [...made].sort((a, b) => Number(a.style.order) - Number(b.style.order));
      const at = seen.findIndex(pane => pane.contains(target));
      if (at < 0 || seen.every((pane, i) => pane === made[i])) return;
      const ahead = e.shiftKey
        ? Node.DOCUMENT_POSITION_PRECEDING
        : Node.DOCUMENT_POSITION_FOLLOWING;
      // Still in its own pane
      if (tabbablesIn(seen[at]).some(el => target.compareDocumentPosition(el) & ahead)) return;
      const next = seen[at + (e.shiftKey ? -1 : 1)];
      if (e.shiftKey) tabFrom(mark => (next ? next.append(mark) : box.before(mark)), win);
      else tabFrom(mark => (next ? next.prepend(mark) : box.after(mark)), win);
    },
    [ref]
  );
}
