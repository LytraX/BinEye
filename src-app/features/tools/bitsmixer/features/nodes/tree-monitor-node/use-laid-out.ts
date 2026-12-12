/**
 * The size the sidebar's layout leaves the Tree monitor's body.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { ownerWindowOf } from '@ui/owner-window';
import type { MonitorViewProps } from '../monitor-view';

export function useLaidOut(place: MonitorViewProps<unknown>['place']) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [laidOut, setLaidOut] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (place !== 'sidebar' || !body) return;
    // Pins share the panel's height with the body. The rows and their scrollbar use the space
    // flex layout leaves the body, which can change even when the panel stays the same size.
    const measure = () => {
      const { width, height } = body.getBoundingClientRect();
      setLaidOut(previous =>
        previous?.width === width && previous.height === height ? previous : { width, height }
      );
    };
    measure();
    // The body's own window: drawn in another window, it lays out there
    const win = ownerWindowOf(body);
    if (typeof win.ResizeObserver === 'undefined') return;
    const observer = new win.ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [place]);
  return { bodyRef, laidOut };
}
