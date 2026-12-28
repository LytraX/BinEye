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
 *
 * An `image` value's pixels are told apart (`pixels`): up close a grid lies between them, the one
 * under the pointer is said, and one is selected with a click. The grid and the selected pixel's
 * frame are on the screen only, never in an export.
 */
import React, { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { themeCssColor } from '@shared/theme/theme';
import { drawnColor, useThemeMode } from '@ui/theme-mode';
import type { Point } from '@shared/domain/geometry';
import { placement, smoothed, type Dimensions } from '@shared/tools/bitsmixer/image-model';
import { hasPixel } from '@shared/tools/bitsmixer/image-pixel';
import { isDragFrom } from '@ui/pointer-session';
import { ALL_CHANNELS, type ChannelSet } from '@shared/domain/channels';
import { TILE_SIDE } from '@shared/tools/bitsmixer/image-value';
import { ownerWindowOf } from '@ui/owner-window';
import { onOwnWheel } from '@ui/own-wheel';
import { tilesShown, type ImageTiles, type TileRange } from './image-tiles';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

/** A checkerboard square, in CSS px */
export const CHECKER = 8;

/** The least scale with a grid, in CSS px and in the screen's: closer lines would hide the picture */
const GRID_SCALE = 8;
const GRID_DEVICE_SCALE = 6;
/** A tone of the grid's lines, in the screen's pixels */
const GRID_DASH = 2;
/** The least side of the selected pixel's frame, in CSS px */
const FRAME_SIDE = 5;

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
  /** What its pixels do, for an `image` value */
  pixels?: CanvasPixels;
}

/** An `image` value's pixels in its view */
export interface CanvasPixels {
  selected: Point | null;
  /** The pixel under the pointer changed; null beside the picture, and while a pixel is too small */
  hover: (pixel: Point | null) => void;
  /** What a click on a pixel (null: beside the picture) and the keys do; absent: nothing */
  selecting?: {
    click: (pixel: Point | null) => void;
    /** An arrow key, with a pixel selected */
    step: (dx: number, dy: number) => void;
    clear: () => void;
  };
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

interface Shown extends Pick<ImageDrawing, 'width' | 'height' | 'place' | 'scale'> {
  dims: Dimensions;
  /** The screen's pixels in a CSS px */
  device: number;
}

/**
 * Lines between the pixels, each one pixel of the screen wide and of two tones by turns: any one
 * colour would be lost on a picture of that colour
 */
export function drawPixelGrid(
  ctx: CanvasRenderingContext2D,
  { width, height, place, scale, dims, device }: Shown
) {
  if (scale < GRID_SCALE || scale * device < GRID_DEVICE_SCALE) return;
  const line = 1 / device;
  const left = Math.max(0, place.x);
  const top = Math.max(0, place.y);
  const right = Math.min(width, place.x + place.width);
  const bottom = Math.min(height, place.y + place.height);
  /** The middles of the lines across an axis */
  const middles = (at: number, from: number, to: number, count: number) => {
    const first = Math.max(1, Math.ceil((from - at) / scale));
    const last = Math.min(count - 1, Math.floor((to - at) / scale));
    return Array.from(
      { length: Math.max(0, last + 1 - first) },
      (_, i) => (Math.round((at + (first + i) * scale) * device) + 0.5) / device
    );
  };
  ctx.save();
  ctx.beginPath();
  for (const x of middles(place.x, left, right, dims.width)) {
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
  }
  for (const y of middles(place.y, top, bottom, dims.height)) {
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  ctx.lineWidth = line;
  ctx.setLineDash([GRID_DASH / device, GRID_DASH / device]);
  for (const [tone, offset] of [
    ['gridLight', 0],
    ['gridDark', GRID_DASH / device],
  ] as const) {
    ctx.strokeStyle = drawnColor(themeCssColor(`tools.bitsmixer.image.${tone}`));
    ctx.lineDashOffset = offset;
    ctx.stroke();
  }
  ctx.restore();
}

/** The selected pixel's frame, round it so that its colour stays in sight */
export function drawPixelFrame(ctx: DrawingContext, pixel: Point, { place, scale, device }: Shown) {
  const side = Math.max(scale, FRAME_SIDE);
  const x = place.x + (pixel.x + 0.5) * scale - side / 2;
  const y = place.y + (pixel.y + 0.5) * scale - side / 2;
  const line = Math.max(1, Math.round(1.5 * device)) / device;
  const ring = (from: number, w: number, colour: 'pixel' | 'pixelEdge') => {
    ctx.strokeStyle = drawnColor(themeCssColor(`tools.bitsmixer.image.${colour}`));
    ctx.lineWidth = w;
    const out = from + w / 2;
    ctx.strokeRect(x - out, y - out, side + 2 * out, side + 2 * out);
  };
  ring(0, line, 'pixel');
  ring(line, 1 / device, 'pixelEdge');
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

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
  pixels,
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
    if (!pixels) return;
    const onScreen = { ...drawing, dims, device: canvas.width / width };
    drawPixelGrid(ctx, onScreen);
    if (pixels.selected) drawPixelFrame(ctx, pixels.selected, onScreen);
  });

  /** The window's px in one of the view's: another number than 1 on a sheet that is zoomed */
  const sheetZoom = (canvas: Element) => canvas.getBoundingClientRect().width / width || 1;

  /** The pixel under a point of the window; null beside the picture */
  const pixelUnder = ({ clientX, clientY }: Pick<MouseEvent, 'clientX' | 'clientY'>) => {
    const canvas = canvasRef.current;
    if (!canvas || scale < 1) return null;
    const box = canvas.getBoundingClientRect();
    const zoom = sheetZoom(canvas);
    const pixel = {
      x: Math.floor(((clientX - box.left) / zoom - place.x) / scale),
      y: Math.floor(((clientY - box.top) / zoom - place.y) / scale),
    };
    return hasPixel(dims, pixel) ? pixel : null;
  };
  // The picture can move under a pointer at rest: by the wheel, a key, its next value. A click is at
  // the pointer's place too, as a mouse event's has no fractions of a px
  const pointer = useRef<Pick<MouseEvent, 'clientX' | 'clientY'> | null>(null);
  const hoverNow = () => pixels?.hover(pointer.current && pixelUnder(pointer.current));
  useLayoutEffect(hoverNow);
  const pointAt = ({ clientX, clientY }: React.PointerEvent) => {
    pointer.current = { clientX, clientY };
    hoverNow();
  };
  const hover = pixels?.hover;
  useEffect(() => () => hover?.(null), [hover]);

  const selected = pixels?.selected ?? null;
  /** A click selected a pixel: the canvas takes the keys once it can have the focus */
  const takesKeys = useRef(false);
  useLayoutEffect(() => {
    if (selected && takesKeys.current) canvasRef.current?.focus({ preventScroll: true });
    takesKeys.current = false;
  }, [selected]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!selected || !pixels?.selecting || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const step = ARROWS[e.key];
    if (step) {
      // The bar follows the keys, until the pointer moves again
      pointer.current = null;
      hoverNow();
      pixels.selecting.step(...step);
    } else if (e.key === 'Escape') pixels.selecting.clear();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // A drag pans the picture (and never moves the node), a click selects a pixel
  const drag = useRef<{ clientX: number; clientY: number; pan: Point; moved: boolean } | null>(
    null
  );
  const onMouseDown = (e: React.MouseEvent) => {
    const win = ownerWindowOf(e.currentTarget as Node);
    e.stopPropagation();
    const click = e.shiftKey || e.ctrlKey || e.metaKey ? undefined : pixels?.selecting?.click;
    if ((!pannable && !click) || e.button !== 0) return;
    const pressed = click && pixelUnder(pointer.current ?? e);
    const px = scale * sheetZoom(e.currentTarget);
    drag.current = { clientX: e.clientX, clientY: e.clientY, pan: place.pan, moved: !click };
    const move = (m: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      d.moved ||= isDragFrom(d, m);
      if (!d.moved || !pannable) return;
      onPan({
        x: d.pan.x - (m.clientX - d.clientX) / px,
        y: d.pan.y - (m.clientY - d.clientY) / px,
      });
    };
    const up = () => {
      const still = drag.current?.moved === false;
      drag.current = null;
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', up);
      if (!still || pressed === undefined) return;
      takesKeys.current = pressed !== null;
      click?.(pressed);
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
      className={styles.imageCanvas}
      style={{ cursor: pannable ? 'grab' : 'default' }}
      tabIndex={selected && pixels?.selecting ? 0 : undefined}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
      onPointerDown={pointAt}
      onPointerMove={pointAt}
      onPointerLeave={() => {
        pointer.current = null;
        hoverNow();
      }}
    />
  );
}

export const ImageCanvas = memo(ImageCanvasComponent);
