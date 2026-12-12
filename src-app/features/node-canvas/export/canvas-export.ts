/**
 * The vector drawers of canvas elements, for export. A canvas component registers its drawer in
 * the effect that draws it: the same draw call, given a `DrawingContext` in the canvas's CSS px
 * and without hover state. The walker runs it on an `SvgContext2D`; a canvas without one is
 * exported as a bitmap. See docs/en/architecture/sheets/calculator/EXPORT.md#kinds-part.
 */
import type { DrawingContext } from '@utils/graphics/draw-context';

export type CanvasExportDrawer = (ctx: DrawingContext) => void;

interface CanvasExport {
  draw: CanvasExportDrawer;
  box?: HTMLElement;
}

const drawers = new WeakMap<HTMLCanvasElement, CanvasExport>();

/**
 * Register (or replace) the vector drawer of `canvas`. A drawing split into several canvases side
 * by side (tiles) registers the whole drawing on its first canvas, with `box`, the element the
 * drawing covers, in whose CSS px it draws; the other canvases are marked `data-export="skip"`.
 */
export function registerCanvasExport(
  canvas: HTMLCanvasElement,
  draw: CanvasExportDrawer,
  box?: HTMLElement
): void {
  drawers.set(canvas, { draw, box });
}

/** The registered drawer of `canvas`, if any */
export function canvasExportDrawer(canvas: HTMLCanvasElement): CanvasExportDrawer | undefined {
  return drawers.get(canvas)?.draw;
}

/** The element the registered drawing of `canvas` covers: its `box`, or the canvas itself */
export function canvasExportBox(canvas: HTMLCanvasElement): HTMLElement {
  return drawers.get(canvas)?.box ?? canvas;
}
