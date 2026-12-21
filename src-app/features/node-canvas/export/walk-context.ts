/**
 * What the export walker carries down the DOM (`measure-scene.ts`): where the primitives go, the
 * boxes that cut them, the text decorations and the ellipsis they're under.
 */
import { DEV } from './dev';
import type { Paint, SceneRect, ScenePrimitive, StrokePrimitive, ClipPrimitive } from './scene';
import type { TextStyle } from './walk-text';

/** An element whose `overflow` cuts its content */
interface ClipLayer {
  el: Element;
  rect: SceneRect;
  radius: ClipPrimitive['radius'];
  /** What is left of `rect` inside the boxes around it */
  bounds: SceneRect;
  parent: ClipLayer | null;
  /** Where the content goes once the box is walked */
  out: ScenePrimitive[];
  /** Something in it reaches past the box */
  cuts: boolean;
  /** Positioned elements that this box doesn't cut, walked after it */
  escaped: (() => void)[];
}

/** A `text-decoration` in effect: its lines under, over or through the text */
export interface Decoration {
  lines: string[];
  style: string;
  paint: Paint;
  thickness: number;
  /** `text-underline-offset` in px, `null` for `auto` */
  offset: number | null;
}

/** A block whose overflowing lines end in `…` */
export interface EllipsisBlock {
  el: Element;
  /** The content box's right edge, less the `…` */
  limit: number;
  style: TextStyle;
  paint: Paint | null;
  /** The block's lines that overflow */
  lines: { top: number; bottom: number; done: boolean }[];
}

export interface WalkContext {
  /** Screen rect → world rect */
  toWorld: (rect: DOMRect) => SceneRect;
  out: ScenePrimitive[];
  /** The opacity of the element being walked and its ancestors */
  opacity: number;
  /** Canvases exported as bitmaps */
  bitmaps: number;
  /** Canvases drawn by their drawers (numbers their ids) */
  vectors: number;
  clip: ClipLayer | null;
  decorations: Decoration[];
  ellipsis: EllipsisBlock | null;
}

export function walkContext(): WalkContext {
  return {
    toWorld: rect => rect,
    out: [],
    opacity: 1,
    bitmaps: 0,
    vectors: 0,
    clip: null,
    decorations: [],
    ellipsis: null,
  };
}

export const isEmpty = (rect: SceneRect) => rect.width <= 0 || rect.height <= 0;

/** The walk's opacity as a primitive field (absent at 1) */
export const opacityOf = (ctx: WalkContext) => (ctx.opacity < 1 ? { opacity: ctx.opacity } : {});

/** How far past a box content may reach without being cut: less than the screen can show */
const CLIP_TOLERANCE = 0.5;

export function intersection(a: SceneRect, b: SceneRect): SceneRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

export const inside = (rect: SceneRect, box: SceneRect) =>
  rect.x >= box.x - CLIP_TOLERANCE &&
  rect.y >= box.y - CLIP_TOLERANCE &&
  rect.x + rect.width <= box.x + box.width + CLIP_TOLERANCE &&
  rect.y + rect.height <= box.y + box.height + CLIP_TOLERANCE;

/** Whether the boxes around the walk leave nothing of `rect` */
export function cutAway(ctx: WalkContext, rect: SceneRect): boolean {
  const bounds = ctx.clip?.bounds;
  return (
    !!bounds &&
    (isEmpty(bounds) ||
      rect.x >= bounds.x + bounds.width ||
      rect.y >= bounds.y + bounds.height ||
      rect.x + rect.width <= bounds.x ||
      rect.y + rect.height <= bounds.y)
  );
}

/**
 * Add a primitive that paints inside `extent`, unless a box around it cuts all of it away. A box
 * with round corners cuts what reaches into them.
 */
export function emit(ctx: WalkContext, primitive: ScenePrimitive, extent: SceneRect): void {
  if (cutAway(ctx, extent)) return;
  for (let layer = ctx.clip; layer; layer = layer.parent) {
    if (!layer.cuts && (!inside(extent, layer.rect) || inCorner(extent, layer))) layer.cuts = true;
  }
  ctx.out.push(primitive);
}

/** Whether a rect has a corner outside its box's round one */
function inCorner({ x, y, width, height }: SceneRect, { rect, radius }: ClipLayer): boolean {
  const left = x - rect.x;
  const top = y - rect.y;
  const right = rect.x + rect.width - x - width;
  const bottom = rect.y + rect.height - y - height;
  const sides = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
  return sides.some(([dx, dy], i) => {
    const r = radius[i];
    return dx < r && dy < r && Math.hypot(r - dx, r - dy) > r + CLIP_TOLERANCE;
  });
}

/** Walk the content of a box that cuts it at `rect`; what it cuts goes into a clip of its own */
export function walkClipped(
  ctx: WalkContext,
  el: Element,
  rect: SceneRect,
  radius: ClipPrimitive['radius'],
  content: () => void
): void {
  const parent = ctx.clip;
  const layer: ClipLayer = {
    el,
    rect,
    radius,
    bounds: parent ? intersection(parent.bounds, rect) : rect,
    parent,
    out: ctx.out,
    cuts: false,
    escaped: [],
  };
  const primitives: ScenePrimitive[] = [];
  ctx.out = primitives;
  ctx.clip = layer;
  content();
  ctx.out = layer.out;
  ctx.clip = parent;
  if (layer.cuts && primitives.length > 0) {
    ctx.out.push({ type: 'clip', rect, radius, primitives });
  } else {
    for (const primitive of primitives) ctx.out.push(primitive);
  }
  for (const walk of layer.escaped) walk();
}

/**
 * A positioned element or generated box whose containing block (`block`) is outside the boxes around
 * the walk isn't cut by them: walked after the outermost of those, at its own opacity. Whether it was
 * put off.
 */
export function escapeClips(
  ctx: WalkContext,
  block: Element | null,
  position: string,
  walk: () => void
): boolean {
  if (!ctx.clip || (position !== 'absolute' && position !== 'fixed')) return false;
  let escaped: ClipLayer | null = null;
  for (let layer: ClipLayer | null = ctx.clip; layer; layer = layer.parent) {
    if (!block || (layer.el !== block && block.contains(layer.el))) escaped = layer;
  }
  if (!escaped) return false;
  const { opacity } = ctx;
  escaped.escaped.push(() => {
    const own = ctx.opacity;
    ctx.opacity = opacity;
    walk();
    ctx.opacity = own;
  });
  return true;
}

/** A line painted from (x1, y) to (x2, y) */
export function emitStroke(
  ctx: WalkContext,
  stroke: Omit<StrokePrimitive, 'type' | 'opacity'>,
  extent: SceneRect
): void {
  emit(ctx, { type: 'stroke', ...stroke, ...opacityOf(ctx) }, extent);
}

/** Elements already warned about (one warning per element) */
const warned = new WeakSet<Element>();

/** A development warning about a style the walker doesn't translate, once per element */
export function warnUnsupported(el: Element, what: string) {
  if (!DEV || warned.has(el)) return;
  warned.add(el);
  console.warn(`Node canvas export: ${what} is not exported`, el);
}
