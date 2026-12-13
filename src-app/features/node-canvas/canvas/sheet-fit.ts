/**
 * Showing a whole sheet as it opens, whatever the window's size (an example). A tool has one
 * `SheetFit`: what opens the document asks for it, before or while the canvas is on the screen. A
 * document's other sheets are fitted the first time each is shown, and keep their view after that.
 */
import { useEffect } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';

/** The room around the nodes, in world px: the minimap and the rows over the canvas stay clear */
const PADDING = 40;

const USER_EVENTS = ['pointerdown', 'wheel', 'keydown'] as const;

export class SheetFit {
  private wanted = false;
  /** The sheets not shown yet, each to be fitted when it is */
  private later = new Set<string>();
  private listener: (() => void) | null = null;

  /** The sheet that opens now is shown whole, and each of `later` the first time it's shown */
  request(later: Iterable<string> = []): void {
    this.later = new Set(later);
    this.want(true);
  }

  /** Another of the document's sheets is shown now */
  show(sheet: string): void {
    this.want(this.later.delete(sheet));
  }

  /** The view of the sheet shown is the user's from now on */
  release(): void {
    this.wanted = false;
  }

  /** Another document opened, whose sheets have views of their own */
  cancel(): void {
    this.wanted = false;
    this.later.clear();
  }

  private want(wanted: boolean): void {
    this.wanted = wanted;
    if (wanted) this.listener?.();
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
    const stop = () => fit.release();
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
