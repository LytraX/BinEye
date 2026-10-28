/**
 * The vector drawers of canvas elements, for export. A canvas component registers its drawer in
 * the effect that draws it: the same draw call, given a `DrawingContext` in the canvas's CSS px
 * and without hover state. The walker runs it on an `SvgContext2D`; a canvas without one is
 * exported as a bitmap. See docs/en/architecture/sheets/calculator/EXPORT.md#kinds-part.
 */
import type { DrawingContext } from '@utils/graphics/draw-context';

export type CanvasExportDrawer = (ctx: DrawingContext) => void;

const drawers = new WeakMap<HTMLCanvasElement, CanvasExportDrawer>();

/** Register (or replace) the vector drawer of `canvas` */
export function registerCanvasExport(canvas: HTMLCanvasElement, draw: CanvasExportDrawer): void {
  drawers.set(canvas, draw);
}

/** The registered drawer of `canvas`, if any */
export function canvasExportDrawer(canvas: HTMLCanvasElement): CanvasExportDrawer | undefined {
  return drawers.get(canvas);
}
