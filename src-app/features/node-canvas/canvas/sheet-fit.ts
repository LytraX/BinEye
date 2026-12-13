/**
 * Showing a whole sheet as it opens, whatever the window's size (an example). A tool has one
 * `SheetFit`: what opens the sheet asks for it, before or while the canvas is on the screen.
 */
import { useEffect } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';

/** The room around the nodes, in world px: the minimap and the rows over the canvas stay clear */
const PADDING = 40;

const USER_EVENTS = ['pointerdown', 'wheel', 'keydown'] as const;

export class SheetFit {
  private wanted = false;
  private listener: (() => void) | null = null;

  /** The sheet that opens now is shown whole */
  request(): void {
    this.wanted = true;
    this.listener?.();
  }

  /** Another sheet opened, which has a view of its own */
  cancel(): void {
    this.wanted = false;
  }

  get pending(): boolean {
    return this.wanted;
  }

  listen(listener: () => void): () => void {
    this.listener = listener;
    if (this.wanted) listener();
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }
}

/**
 * Fits the canvas when its tool asks, and again while its nodes still grow (their results come, the
 * font loads), until the user does anything: the view is theirs from then on
 */
export function useSheetFit(engine: NodeCanvasEngine, fit: SheetFit): void {
  useEffect(() => {
    let frame: number | null = null;
    const run = () => {
      frame = null;
      const rect = engine.getContainerRect();
      if (fit.pending && rect?.width && rect.height)
        engine.fitToContent({ padding: PADDING, maxZoom: 1 });
    };
    const schedule = () => {
      if (fit.pending) frame ??= requestAnimationFrame(run);
    };
    const stop = () => fit.cancel();
    const offFit = fit.listen(schedule);
    const offLayout = engine.subscribeLayout(schedule);
    for (const type of USER_EVENTS) window.addEventListener(type, stop, true);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      offFit();
      offLayout();
      for (const type of USER_EVENTS) window.removeEventListener(type, stop, true);
    };
  }, [engine, fit]);
}
