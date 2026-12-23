/**
 * The Image view's picture (UI.md, "The Image view"), drawn on a canvas: the picture at the zoom's
 * scale over a checkerboard where it's transparent, centred when it's smaller than the view.
 * Upscaled, its pixels stay square (no smoothing); downscaled, it's smoothed. A picture larger than
 * the view pans by a drag or the wheel (the wheel then never zooms the sheet). The canvas is the
 * view's own: no `<img>` is shown, an SVG included.
 */
import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { themeColor } from '@shared/theme/theme';
import { placement, smoothed, type Dimensions } from '@shared/tools/bitsmixer/image-model';
import { ownerWindowOf } from '@ui/owner-window';

/** A checkerboard square, in CSS px */
export const CHECKER = 8;

export interface ImageCanvasProps {
  width: number;
  height: number;
  picture: CanvasImageSource;
  dims: Dimensions;
  /** CSS px per image pixel */
  scale: number;
  /** A new picture, or another zoom: the pan goes back to the middle */
  resetKey: string;
}

/** The checkerboard over a rectangle, its squares fixed to the rectangle's corner */
export function drawChecker(
  ctx: DrawingContext,
  x: number,
  y: number,
  w: number,
  h: number,
  light: string,
  dark: string
) {
  ctx.fillStyle = light;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = dark;
  for (let row = 0; row * CHECKER < h; row++) {
    for (let col = row % 2; col * CHECKER < w; col += 2) {
      const cx = x + col * CHECKER;
      const cy = y + row * CHECKER;
      ctx.fillRect(cx, cy, Math.min(CHECKER, x + w - cx), Math.min(CHECKER, y + h - cy));
    }
  }
}

interface ImageDrawing {
  width: number;
  height: number;
  picture: CanvasImageSource;
  /** Where the whole picture is, in the view's CSS px */
  place: { x: number; y: number; width: number; height: number };
  scale: number;
}

/** Draws the part of the picture the view shows, over its checkerboard */
export function drawImageView(
  ctx: DrawingContext,
  { width, height, picture, place, scale }: ImageDrawing
) {
  const color = (k: string) => themeColor(`tools.bitsmixer.image.${k}`);
  // The visible part of the picture's rectangle
  const vx = Math.max(0, place.x);
  const vy = Math.max(0, place.y);
  const vw = Math.min(width, place.x + place.width) - vx;
  const vh = Math.min(height, place.y + place.height) - vy;
  if (vw <= 0 || vh <= 0) return;
  drawChecker(ctx, vx, vy, vw, vh, color('checkerLight'), color('checkerDark'));
  ctx.imageSmoothingEnabled = smoothed(scale);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, place.x, place.y, place.width, place.height);
  // A hairline round a picture smaller than the view: where it ends on a dark ground
  if (place.width <= width && place.height <= height) {
    ctx.strokeStyle = color('edge');
    ctx.lineWidth = 1;
    ctx.strokeRect(place.x - 0.5, place.y - 0.5, place.width + 1, place.height + 1);
  }
}

function ImageCanvasComponent({ width, height, picture, dims, scale, resetKey }: ImageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const deviceScale = useCanvasScale();
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => setPan(null), [resetKey]);
  const view = { width, height };
  const place = placement(dims, view, scale, pan);
  const pannable = place.width > width || place.height > height;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, width, height, deviceScale);
    if (!ctx) return;
    const drawing = { width, height, picture, place, scale };
    drawImageView(ctx, drawing);
    registerCanvasExport(canvas, svg => drawImageView(svg, drawing));
  });

  // A drag pans the picture (and never moves the node)
  const drag = useRef<{ x: number; y: number; pan: { x: number; y: number } } | null>(null);
  const onMouseDown = (e: React.MouseEvent) => {
    const win = ownerWindowOf(e.currentTarget as Node);
    e.stopPropagation();
    if (!pannable || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, pan: place.pan };
    const move = (m: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      setPan({ x: d.pan.x - (m.clientX - d.x) / scale, y: d.pan.y - (m.clientY - d.y) / scale });
    };
    const up = () => {
      drag.current = null;
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', up);
    };
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', up);
  };

  // The wheel pans a picture larger than the view (a native listener, not passive)
  const latest = useRef({ pannable, scale, pan: place.pan });
  latest.current = { pannable, scale, pan: place.pan };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      const l = latest.current;
      if (!l.pannable) return;
      e.preventDefault();
      e.stopPropagation();
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
      setPan({ x: l.pan.x + dx / l.scale, y: l.pan.y + dy / l.scale });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <canvas
      data-node-control={pannable ? '' : undefined}
      ref={canvasRef}
      data-bm-image-canvas
      style={{ display: 'block', cursor: pannable ? 'grab' : 'default' }}
      onMouseDown={onMouseDown}
    />
  );
}

export const ImageCanvas = memo(ImageCanvasComponent);
