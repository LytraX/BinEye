/**
 * A tool's canvas on the page, for what exports its sheet from outside of React (an agent's
 * server): none while the tool isn't drawn
 */
import { useLayoutEffect } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';

export class ShownCanvas {
  engine: NodeCanvasEngine | null = null;
}

export function useShownCanvas(canvas: ShownCanvas, engine: NodeCanvasEngine): void {
  useLayoutEffect(() => {
    canvas.engine = engine;
    return () => {
      if (canvas.engine === engine) canvas.engine = null;
    };
  }, [canvas, engine]);
}
