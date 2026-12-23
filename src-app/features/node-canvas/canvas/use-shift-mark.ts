import { type RefObject, useEffect } from 'react';

/**
 * Marks the canvas while Shift is held, for its cursor: at the key, and without a render. A Shift let
 * go in another window sends no key here, so the window's blur and each move of the pointer tell too
 */
export function useShiftMark(containerRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const mark = (held: boolean) => container.toggleAttribute('data-shift-held', held);
    const follow = (e: KeyboardEvent | PointerEvent) => mark(e.shiftKey);
    const leave = () => mark(false);

    window.addEventListener('keydown', follow, true);
    window.addEventListener('keyup', follow, true);
    window.addEventListener('blur', leave);
    container.addEventListener('pointermove', follow);
    return () => {
      window.removeEventListener('keydown', follow, true);
      window.removeEventListener('keyup', follow, true);
      window.removeEventListener('blur', leave);
      container.removeEventListener('pointermove', follow);
    };
  }, [containerRef]);
}
