/**
 * The vector drawers of canvas elements, for export. A canvas component registers its drawer in
 * the effect that draws it: the same draw call, given a `DrawingContext` in the canvas's CSS px
 * and without hover state. The walker runs it on an `SvgContext2D`; a canvas without one is
 * exported as a bitmap. See docs/en/architecture/sheets/calculator/EXPORT.md#kinds-part.
 */
import type { DrawingContext } from '@utils/graphics/draw-context';

export type CanvasExportDrawer = (ctx: DrawingContext) => void;

export interface CanvasExportOptions {
  /**
   * The element the drawing covers, in whose CSS px it draws: a drawing split into several canvases
   * side by side (tiles) registers the whole of it on its first canvas; the other canvases are
   * marked `data-export="skip"`
   */
  box?: HTMLElement;
  /** Join what is drawn character by character into one text per run of a colour */
  textRuns?: boolean;
}

interface CanvasExport extends CanvasExportOptions {
  draw: CanvasExportDrawer;
}

const drawers = new WeakMap<HTMLCanvasElement, CanvasExport>();

/** Register (or replace) the vector drawer of `canvas` */
export function registerCanvasExport(
  canvas: HTMLCanvasElement,
  draw: CanvasExportDrawer,
  options: CanvasExportOptions = {}
): void {
  drawers.set(canvas, { draw, ...options });
}

/** The registered drawer of `canvas`, if any */
export function canvasExport(canvas: HTMLCanvasElement): CanvasExport | undefined {
  return drawers.get(canvas);
}
