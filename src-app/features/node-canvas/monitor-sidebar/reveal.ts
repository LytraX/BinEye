/**
 * *Reveal monitor on canvas*: the canvas pans only as far as the monitor needs to be in sight, at
 * its zoom, then the monitor is selected and its node focused.
 */
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { HEADER } from '../canvas/node-surface';

/** The canvas pans only as far as the node needs to be in sight, at its zoom, with a margin */
export function revealPan(
  view: { x: number; y: number; zoom: number },
  box: { width: number; height: number },
  node: { x: number; y: number; width: number; height: number },
  margin = 24
): { x: number; y: number } {
  const z = view.zoom;
  const left = node.x * z + view.x;
  const top = node.y * z + view.y;
  const right = left + node.width * z;
  const bottom = top + node.height * z;
  const along = (lo: number, hi: number, size: number) => {
    // Wider than the view: its start in sight
    if (hi - lo > size - 2 * margin) return margin - lo;
    if (lo < margin) return margin - lo;
    if (hi > size - margin) return size - margin - hi;
    return 0;
  };
  return { x: view.x + along(left, right, box.width), y: view.y + along(top, bottom, box.height) };
}

/** *Reveal* for a tool's sheet: `select` selects a node of it */
export function createReveal(select: (id: string) => void) {
  /** The monitor to reveal once the page shows the canvas again */
  let awaited: string | null = null;

  /** Pans to a monitor's node, selects it and focuses it */
  function onCanvas(engine: NodeCanvasEngine, id: string): void {
    const rect = engine.getContainerRect();
    const node = engine.getNodeRect(id);
    if (rect && node) {
      const view = engine.getViewport();
      const to = revealPan(view, rect, node);
      if (to.x !== view.x || to.y !== view.y) engine.setViewport({ ...view, ...to });
    }
    select(id);
    // The canvas's frame: the canvas is the main page's, wherever the sidebar is drawn
    requestAnimationFrame(() => {
      const el = engine
        .getContainer()
        ?.querySelector<HTMLElement>(`[data-node-canvas-node="${CSS.escape(id)}"]`);
      const header = el?.querySelector<HTMLElement>(`${HEADER} button`) ?? el;
      header?.focus({ preventScroll: true });
    });
  }

  return {
    onCanvas,
    /**
     * From the sidebar's own window, whatever the page shows: a canvas that isn't shown has no size
     * to pan by, so the page goes to the sheet first (`goToSheet`) and `whenShown` does the rest
     * there
     */
    fromWindow(engine: NodeCanvasEngine, id: string, goToSheet: () => void): void {
      const rect = engine.getContainerRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        onCanvas(engine, id);
        return;
      }
      awaited = id;
      goToSheet();
    },
    /** The sheet is shown: the monitor asked for meanwhile is revealed */
    whenShown(engine: NodeCanvasEngine): void {
      if (awaited === null) return;
      const id = awaited;
      awaited = null;
      onCanvas(engine, id);
    },
  };
}
