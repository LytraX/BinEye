/**
 * The Image view's picture (UI.md, "The Image view"), drawn on a canvas: the picture at the zoom's
 * scale over a checkerboard where it's transparent, centred when it's smaller than the view.
 * Upscaled, its pixels stay square (no smoothing); downscaled, it's smoothed. A picture larger than
 * the view pans by a drag or the wheel (the wheel then never zooms the sheet). The canvas is the
 * view's own: no `<img>` is shown, an SVG included.
 *
 * A picture too large to draw whole comes with its tiles: from 1:1 the part shown is put together
 * from them on a canvas of its own, a pixel each, and drawn as one picture, so a zoom between whole
 * screen pixels leaves no seams. A tile that isn't here yet shows from the smaller picture.
 */
import React, { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { themeCssColor } from '@shared/theme/theme';
import { drawnColor, useThemeMode } from '@ui/theme-mode';
import { placement, smoothed, type Dimensions } from '@shared/tools/bitsmixer/image-model';
import { ALL_CHANNELS, type ChannelSet } from '@shared/domain/channels';
import { TILE_SIDE } from '@shared/tools/bitsmixer/image-value';
import { ownerWindowOf } from '@ui/owner-window';
import { onOwnWheel } from '@ui/own-wheel';
import { tilesShown, type ImageTiles, type TileRange } from './image-tiles';

/** A checkerboard square, in CSS px */
export const CHECKER = 8;

export interface ImageCanvasProps {
  width: number;
  height: number;
  picture: CanvasImageSource;
  dims: Dimensions;
  /** The picture's own pixels, when `picture` is a smaller one of it */
  tiles?: ImageTiles;
  /** The channels of the tiles that are drawn, all when absent; `picture` has them already */
  channels?: ChannelSet;
  /** CSS px per image pixel */
  scale: number;
  /** The image pixel in the view's middle, where the picture is larger than the view */
  pan: Point;
  onPan: (pan: Point) => void;
}

export interface Point {
  x: number;
  y: number;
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
  /** The part drawn in the picture's place: its canvas, and where it is in the view */
  part?: { canvas: HTMLCanvasElement; x: number; y: number } | null;
}

/** The part of a picture its tiles hold, a pixel each; what isn't here yet from `picture` */
function drawTiles(
  canvas: HTMLCanvasElement,
  { left, top, right, bottom }: TileRange,
  tiles: ImageTiles,
  channels: ChannelSet,
  picture: CanvasImageSource,
  dims: Dimensions
): boolean {
  const x = left * TILE_SIDE;
  const y = top * TILE_SIDE;
  const width = Math.min(right * TILE_SIDE, dims.width) - x;
  const height = Math.min(bottom * TILE_SIDE, dims.height) - y;
  const ctx = canvas.getContext('2d');
  if (!ctx || width <= 0 || height <= 0) return false;
  // A new size clears it too
  canvas.width = width;
  canvas.height = height;
  const missing = new Path2D();
  let any = false;
  for (let row = top; row < bottom; row++)
    for (let column = left; column < right; column++) {
      const at = { x: column * TILE_SIDE - x, y: row * TILE_SIDE - y };
      const tile = tiles.tile(column, row, channels);
      if (tile) ctx.drawImage(tile, at.x, at.y);
      else {
        missing.rect(at.x, at.y, TILE_SIDE, TILE_SIDE);
        any = true;
      }
    }
  if (any) {
    ctx.save();
    ctx.clip(missing);
    ctx.drawImage(picture, -x, -y, dims.width, dims.height);
    ctx.restore();
  }
  return true;
}

/** Draws the part of the picture the view shows, over its checkerboard */
export function drawImageView(
  ctx: DrawingContext,
  { width, height, picture, place, scale, part }: ImageDrawing
) {
  const color = (k: 'checkerLight' | 'checkerDark' | 'edge') =>
    drawnColor(themeCssColor(`tools.bitsmixer.image.${k}`));
  // The visible part of the picture's rectangle
  const vx = Math.max(0, place.x);
  const vy = Math.max(0, place.y);
  const vw = Math.min(width, place.x + place.width) - vx;
  const vh = Math.min(height, place.y + place.height) - vy;
  if (vw <= 0 || vh <= 0) return;
  drawChecker(ctx, vx, vy, vw, vh, color('checkerLight'), color('checkerDark'));
  ctx.imageSmoothingEnabled = smoothed(scale);
  ctx.imageSmoothingQuality = 'high';
  if (part) {
    const { canvas, x, y } = part;
    ctx.drawImage(canvas, x, y, canvas.width * scale, canvas.height * scale);
  } else ctx.drawImage(picture, place.x, place.y, place.width, place.height);
  // A hairline round a picture smaller than the view: where it ends on a dark ground
  if (place.width <= width && place.height <= height) {
    ctx.strokeStyle = color('edge');
    ctx.lineWidth = 1;
    ctx.strokeRect(place.x - 0.5, place.y - 0.5, place.width + 1, place.height + 1);
  }
}

const NO_TILES = { subscribe: () => () => undefined, version: () => 0 };

function ImageCanvasComponent({
  width,
  height,
  picture,
  dims,
  tiles,
  channels = ALL_CHANNELS,
  scale,
  pan,
  onPan,
}: ImageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const deviceScale = useCanvasScale();
  useThemeMode();
  const view = { width, height };
  const place = placement(dims, view, scale, pan);
  const pannable = place.width > width || place.height > height;
  const shown = tiles && scale >= 1 ? tilesShown(dims, view, place, scale) : null;
  const { subscribe, version } = tiles ?? NO_TILES;
  useSnapshot(subscribe, version);
  const exact = useRef<HTMLCanvasElement | null>(null);
  const viewer = useRef({}).current;
  const range = shown && JSON.stringify(shown);
  useEffect(() => {
    tiles?.show(viewer, range ? (JSON.parse(range) as TileRange) : null, channels);
  }, [tiles, viewer, range, channels]);
  useEffect(() => () => tiles?.show(viewer, null), [tiles, viewer]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, width, height, deviceScale);
    if (!ctx) return;
    let part: ImageDrawing['part'] = null;
    if (tiles && shown) {
      const canvas = (exact.current ??= document.createElement('canvas'));
      if (drawTiles(canvas, shown, tiles, channels, picture, dims))
        part = {
          canvas,
          x: place.x + shown.left * TILE_SIDE * scale,
          y: place.y + shown.top * TILE_SIDE * scale,
        };
    }
    const drawing = { width, height, picture, place, scale, part };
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
      onPan({ x: d.pan.x - (m.clientX - d.x) / scale, y: d.pan.y - (m.clientY - d.y) / scale });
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
  const latest = useRef({ pannable, scale, pan: place.pan, onPan });
  latest.current = { pannable, scale, pan: place.pan, onPan };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return onOwnWheel(canvas, e => {
      const l = latest.current;
      if (!l.pannable) return;
      e.preventDefault();
      e.stopPropagation();
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
      l.onPan({ x: l.pan.x + dx / l.scale, y: l.pan.y + dy / l.scale });
    });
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
