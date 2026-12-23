/** Which keys are the monitor sidebar's, so that a sheet's own leave them alone */
import { useCallback, useEffect, useRef } from 'react';
import { isElement, useOwnerWindow } from '@ui/owner-window';

const isIn = (el: Element, dataName: string): boolean =>
  el.closest(`[data-side-panel="${dataName}"]`) !== null;

/**
 * Whether a key is pressed in the sidebar `dataName`: the focus is in it, or nowhere since a press in
 * it or since the tab that had it closed. A stable function
 */
export function useSidebarKeys(dataName: string): (e: KeyboardEvent) => boolean {
  const win = useOwnerWindow();
  const lastIn = useRef(false);
  useEffect(() => {
    const note = ({ target }: Event) => {
      if (!isElement(target)) return;
      if (isIn(target, dataName)) lastIn.current = true;
      // A menu is drawn outside the page: a press there says nothing of the place
      else if (target.closest('main')) lastIn.current = false;
    };
    win.addEventListener('pointerdown', note, true);
    win.addEventListener('focusin', note, true);
    return () => {
      win.removeEventListener('pointerdown', note, true);
      win.removeEventListener('focusin', note, true);
    };
  }, [win, dataName]);
  return useCallback(
    ({ target }: KeyboardEvent) => {
      if (!isElement(target)) return false;
      const { body, documentElement } = target.ownerDocument;
      return target === body || target === documentElement
        ? lastIn.current
        : isIn(target, dataName);
    },
    [dataName]
  );
}
