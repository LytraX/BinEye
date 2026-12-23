/**
 * The canvas's centre stays on the same world point, at the same zoom, when its width changes (the
 * monitor sidebar opened, closed or resized, the window made wider or narrower).
 */
import { useEffect, type RefObject } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';

export function useKeptCentre(
  engine: NodeCanvasEngine,
  canvas: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const el = canvas.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (width > 0 && w > 0 && w !== width) {
        const v = engine.getViewport();
        engine.setViewport({ x: v.x + (w - width) / 2, y: v.y, zoom: v.zoom });
      }
      width = w;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [engine, canvas]);
}
