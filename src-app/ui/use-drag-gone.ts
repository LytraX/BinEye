import { useEffect, useRef } from 'react';
import { everyWindow } from './owner-window';

/**
 * While something is dragged over a place (`over`), calls `onGone` once the drag is elsewhere or has
 * ended. `dragleave` isn't enough: not every webview sends it when a drag is let go of outside the
 * place, where nothing takes it
 */
export function useDragGone(
  over: boolean,
  isOver: (target: EventTarget | null) => boolean,
  onGone: () => void
): void {
  const latest = useRef({ isOver, onGone });
  useEffect(() => {
    latest.current = { isOver, onGone };
  });
  useEffect(() => {
    if (!over) return;
    return everyWindow(win => {
      const onMoved = (e: Event) => {
        if (!latest.current.isOver(e.target)) latest.current.onGone();
      };
      // The mouse says nothing during a drag
      const onEnded = () => latest.current.onGone();
      const ends = ['drop', 'dragend', 'pointermove'] as const;
      const moves = ['dragenter', 'dragover'] as const;
      for (const type of moves) win.addEventListener(type, onMoved, true);
      for (const type of ends) win.addEventListener(type, onEnded, true);
      return () => {
        for (const type of moves) win.removeEventListener(type, onMoved, true);
        for (const type of ends) win.removeEventListener(type, onEnded, true);
      };
    });
  }, [over]);
}
