/**
 * Showing a whole sheet as it opens, whatever the window's size (an example), or some nodes of the
 * sheet shown (an agent's `show`). A tool has one `SheetFit`: what opens the document asks for it,
 * before or while the canvas is on the screen. A document's other sheets are fitted the first time
 * each is shown, and keep their view after that.
 */
import { useEffect } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';

/** The room around the nodes, in world px: the minimap and the rows over the canvas stay clear */
const PADDING = 40;

/** How long nodes that were shown are followed while they grow, in milliseconds */
const NODES_GROW = 1000;

const USER_EVENTS = ['pointerdown', 'wheel', 'keydown'] as const;

export class SheetFit {
  private wanted = false;
  /** The nodes to show; null for the whole sheet */
  nodes: readonly string[] | null = null;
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

  /** Nodes of the sheet shown now are brought into view */
  showNodes(nodes: readonly string[]): void {
    this.want(true, nodes);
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

  /** What is still to be fitted, kept while another sheet is shown for a moment; gives it back */
  keep(): () => void {
    const { wanted, nodes } = this;
    const later = new Set(this.later);
    return () => {
      this.later = later;
      this.want(wanted, nodes);
    };
  }

  private want(wanted: boolean, nodes: readonly string[] | null = null): void {
    this.nodes = nodes;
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
    let grown: ReturnType<typeof setTimeout> | undefined;
    let resized: ResizeObserver | undefined;
    const settle = () => {
      clearTimeout(grown);
      resized?.disconnect();
      resized = undefined;
    };
    const run = () => {
      frame = null;
      const rect = engine.getContainerRect();
      if (!fit.pending || !rect?.width || !rect.height) return;
      const { nodes } = fit;
      if (!nodes) return engine.fitToContent({ padding: PADDING, maxZoom: 1 });
      engine.fitToNodes(nodes, PADDING);
      // A panel may open beside the sheet for the same nodes, and take of its width
      const container = engine.getContainer();
      if (container && !resized) {
        resized = new ResizeObserver(schedule);
        resized.observe(container);
      }
      // The sheet's later changes don't move a view that was shown
      clearTimeout(grown);
      grown = setTimeout(() => {
        settle();
        if (fit.nodes === nodes) fit.release();
      }, NODES_GROW);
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
      settle();
      offFit();
      offLayout();
      for (const type of USER_EVENTS) window.removeEventListener(type, stop, true);
    };
  }, [engine, fit]);
}
