/**
 * The export walker: reads the shown sheet's DOM (node roots and the edges layer) into an
 * `ExportScene`. The only export file that reads the DOM. Rects are divided by each node's
 * on-screen scale, as the engine's `measureNode` does, so the zoom cancels out. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#2-measure-the-walker.
 */
import { cssPx } from '@utils/graphics/css-px';
import { parseCssColor } from '@utils/graphics/css-color';
import { isSvgPicture } from '@utils/graphics/picture-url';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import { framesOfNodes } from '@shared/domain/frames';
import { CANVAS_FRAME } from '../canvas/node-surface';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { canvasExport } from './canvas-export';
import type { FontFaceSource } from './fonts';
import { DEV } from './dev';
import { imageSource, fitImage } from './walk-image';
import {
  cutAway,
  emit,
  emitStroke,
  escapeClips,
  intersection,
  isEmpty,
  opacityOf,
  walkClipped,
  walkContext,
  warnUnsupported,
  type WalkContext,
} from './walk-context';
import { pushCheckbox } from './walk-checkbox';
import { innerBoxes, pushListMarker, pushPseudo } from './walk-pseudo';
import {
  decorationOf,
  ellipsisHides,
  ellipsisOf,
  pushInputValue,
  pushStandIn,
  pushText,
  pushTextArea,
} from './walk-text';
import {
  BoxImage,
  BoxPrimitive,
  checkerboardImage,
  ExportScene,
  layoutUnit,
  linearGradientImage,
  Paint,
  isInsetRing,
  parseBoxShadows,
  radialGradientImage,
  SceneLine,
  SceneNode,
  ScenePrimitive,
  SceneRect,
  sceneBounds,
  SideBorders,
  snapRect,
  splitTopLevel,
  toPaint,
} from './scene';

/**
 * What `measureScene` throws when a node isn't mounted and measured yet; the tool turns it into
 * its own message
 */
export class NotMeasuredError extends Error {
  constructor() {
    super('The sheet is not measured yet');
    this.name = 'NotMeasuredError';
  }
}

/** Blur the focused element when it is inside the sheet (no caret or focus ring in the file) */
export function blurSheetFocus(engine: NodeCanvasEngine): void {
  const container = engine.getContainer();
  const active = document.activeElement;
  if (container && active instanceof HTMLElement && container.contains(active)) {
    active.blur();
  }
}

/**
 * The sheet's running finite animations (CSS transitions: a dot shrinking back from hover),
 * settled; endless ones are left alone. Resolves after at most `timeout` ms.
 */
export async function sheetAnimationsSettled(
  engine: NodeCanvasEngine,
  timeout: number
): Promise<void> {
  const container = engine.getContainer();
  if (!container) return;
  const running = container.getAnimations({ subtree: true }).filter(animation => {
    const end = animation.effect?.getComputedTiming().endTime;
    return animation.playState === 'running' && typeof end === 'number' && Number.isFinite(end);
  });
  if (running.length === 0) return;
  await Promise.race([
    Promise.allSettled(running.map(animation => animation.finished)),
    new Promise(resolve => setTimeout(resolve, timeout)),
  ]);
}

const SVG_NS_ATTR = / xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g;

// --- The walker ---

/** Corner radius of a computed `border-*-radius` (first value; `%` of the smaller side) */
function cornerRadius(value: string, rect: SceneRect): number {
  const first = value.split(' ')[0];
  const n = parseFloat(first) || 0;
  return first.endsWith('%') ? (n / 100) * Math.min(rect.width, rect.height) : n;
}

/** A computed colour as a paint; one the export can't read is warned about */
function paintOf(el: Element, css: string): Paint | null {
  if (css && css !== 'none' && !parseCssColor(css)) warnUnsupported(el, `colour ${css}`);
  return toPaint(css);
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** A dashed or dotted border's pattern, as Chromium draws it; `undefined` for a solid one */
function borderDash(style: string, width: number): number[] | undefined {
  if (style === 'dotted') return [width, width];
  if (style !== 'dashed') return undefined;
  return width < 3 ? [3 * width, 2 * width] : [2 * width, width];
}

/** A grey `inset` border (the browser's own `<hr>`) as Chromium shades it, the dark sides first */
const INSET_GREY = { of: 'rgb(128, 128, 128)', dark: '#9a9a9a', light: '#eeeeee' };

/** A side's computed border colour; the shades of a 3D style are the browser's own */
function borderColor(cs: CSSStyleDeclaration, side: (typeof SIDES)[number], style: string): string {
  const color = cs.getPropertyValue(`border-${side}-color`);
  if (style !== 'inset' || color !== INSET_GREY.of) return color;
  return side === 'top' || side === 'left' ? INSET_GREY.dark : INSET_GREY.light;
}

/** Each side's border width (0 when not drawn) and paint */
function borderSides(cs: CSSStyleDeclaration): SideBorders {
  const sides = SIDES.map(side => {
    const width = parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0;
    const style = cs.getPropertyValue(`border-${side}-style`);
    const paint = toPaint(borderColor(cs, side, style));
    const shown = width > 0 && style !== 'none' && style !== 'hidden' && paint !== null;
    return { width: shown ? width : 0, paint: shown ? paint : null };
  });
  return {
    widths: sides.map(s => s.width) as SideBorders['widths'],
    paints: sides.map(s => s.paint) as SideBorders['paints'],
  };
}

const samePaint = (a: Paint | null, b: Paint | null) =>
  a?.color === b?.color && a?.opacity === b?.opacity;

/** The rotation and uniform scale of a computed `transform` matrix; `null` when it has neither */
function rotation(el: Element, transform: string): { degrees: number; scale: number } | null {
  if (transform === 'none') return null;
  const m = /^matrix\(([^)]+)\)$/.exec(transform);
  if (!m) {
    warnUnsupported(el, `transform ${transform}`);
    return null;
  }
  const [a, b, c, d] = m[1].split(',').map(Number);
  // Translation alone is in the measured rect already
  if (a === 1 && b === 0 && c === 0 && d === 1) return null;
  const scale = Math.hypot(a, b);
  if (Math.abs(a - d) > 1e-6 || Math.abs(b + c) > 1e-6 || scale === 0) {
    warnUnsupported(el, `transform ${transform} (only rotation and uniform scale are)`);
    return null;
  }
  return { degrees: (Math.atan2(b, a) * 180) / Math.PI, scale };
}

/** Where an unrepeated background image of a given size sits in the padding box; `null`: all of it */
function imageBox(size: string, position: string, repeat: string, box: SceneRect) {
  if (!/^no-repeat( no-repeat)?$/.test(repeat)) return null;
  const length = (value: string | undefined, whole: number) =>
    value?.endsWith('%') ? (parseFloat(value) / 100) * whole : parseFloat(value ?? '');
  const [w, h = w] = size.split(' ');
  // Whole px, as the browser sizes an image's tile
  const width = Math.round(length(w, box.width));
  const height = Math.round(length(h, box.height));
  if (!(width > 0) || !(height > 0)) return null;
  const [x, y] = position.split(' ');
  return {
    x: box.x + (length(x, box.width - width) || 0),
    y: box.y + (length(y, box.height - height) || 0),
    width,
    height,
  };
}

interface BackgroundImage {
  image: BoxImage;
  /** The part of the box it covers, when not all of it */
  box?: SceneRect;
}

/** The padding box of a box with these borders */
function insideBorders(rect: SceneRect, { widths }: SideBorders): SceneRect {
  const [top, right, bottom, left] = widths;
  return {
    x: rect.x + left,
    y: rect.y + top,
    width: rect.width - left - right,
    height: rect.height - top - bottom,
  };
}

/** The background images, the topmost first: gradients, or the marked checkerboard */
function backgroundImages(
  el: Element,
  cs: CSSStyleDeclaration,
  rect: SceneRect,
  borders: SideBorders
): BackgroundImage[] {
  if ((el as HTMLElement).dataset?.export === 'checkerboard') {
    return [{ image: checkerboardImage(cs.backgroundImage, cs.backgroundSize) }];
  }
  if (cs.backgroundImage === 'none') return [];
  // The gradients cover the padding box
  const padding = insideBorders(rect, borders);
  const sizes = splitTopLevel(cs.backgroundSize);
  const positions = splitTopLevel(cs.backgroundPosition);
  const repeats = splitTopLevel(cs.backgroundRepeat);
  return splitTopLevel(cs.backgroundImage).flatMap((css, i) => {
    if (css === 'none') return [];
    const of = (values: string[]) => values[i % values.length] ?? '';
    const box = imageBox(of(sizes), of(positions), of(repeats), padding);
    const image =
      linearGradientImage(css, box ?? padding) ?? radialGradientImage(css, box ?? padding);
    if (!image) warnUnsupported(el, `background-image ${css.slice(0, 60)}`);
    return image ? [{ image, ...(box ? { box } : {}) }] : [];
  });
}

/** The element's outer `box-shadow`s, under its background, the first one on top (as CSS does) */
function pushShadows(
  el: Element,
  cs: CSSStyleDeclaration,
  rect: SceneRect,
  radius: [number, number, number, number],
  ctx: WalkContext
) {
  for (const shadow of parseBoxShadows(cs.boxShadow).reverse()) {
    if (shadow.inset) {
      if (!isInsetRing(shadow)) warnUnsupported(el, 'an inset box-shadow');
      continue;
    }
    if (!shadow.paint) continue;
    const { offsetX, offsetY, blur, spread, paint } = shadow;
    const reach = spread + blur;
    emit(
      ctx,
      {
        type: 'shadow',
        rect,
        radius,
        offsetX,
        offsetY,
        blur,
        spread,
        paint,
        ...opacityOf(ctx),
      },
      {
        x: rect.x + offsetX - reach,
        y: rect.y + offsetY - reach,
        width: rect.width + 2 * reach,
        height: rect.height + 2 * reach,
      }
    );
  }
}

/**
 * Marked `data-export="fill"`: the element is its parent's box inside the borders. Snapped on its own,
 * it could be a pixel off or over the border, which is as wide as the screen's own pixels make it
 */
function fillsParent(el: Element): el is HTMLElement & { parentElement: HTMLElement } {
  return (el as HTMLElement).dataset?.export === 'fill' && !!el.parentElement;
}

/**
 * A cell that shares its borders is measured to the middle of its lines, and each cell draws them
 * whole: two on one line meet, and the last row's ends where the table does, which may cut it
 */
function withLines({ x, y, width, height }: SceneRect, cs: CSSStyleDeclaration): SceneRect {
  const [top, right, bottom, left] = SIDES.map(
    side => cssPx(cs.getPropertyValue(`border-${side}-width`)) / 2
  );
  return { x: x - left, y: y - top, width: width + left + right, height: height + top + bottom };
}

/** An element's box where it's measured, `null` without one */
function elementRect(
  el: Element,
  cs: CSSStyleDeclaration,
  ctx: WalkContext
): { rect: SceneRect; rotated: ReturnType<typeof rotation> } | null {
  // A rotated element: its unrotated layout box around the measured box's centre. Others are
  // snapped to whole px, as the screen paints them
  const rotated = rotation(el, cs.transform);
  if (fillsParent(el)) {
    const style = getComputedStyle(el.parentElement);
    const parent = elementRect(el.parentElement, style, ctx);
    return parent && { ...parent, rect: insideBorders(parent.rect, borderSides(style)) };
  }
  let rect = ctx.toWorld(el.getBoundingClientRect());
  if (cs.borderCollapse === 'collapse' && cs.display === 'table-cell') rect = withLines(rect, cs);
  if (!rotated) {
    rect = snapRect(rect);
  } else if (el instanceof HTMLElement) {
    const width = el.offsetWidth * rotated.scale;
    const height = el.offsetHeight * rotated.scale;
    rect = {
      x: rect.x + rect.width / 2 - width / 2,
      y: rect.y + rect.height / 2 - height / 2,
      width,
      height,
    };
  }
  return isEmpty(rect) ? null : { rect, rotated };
}

/** Whether the style paints a box at all */
function paintsBox(cs: CSSStyleDeclaration): boolean {
  return (
    cs.backgroundImage !== 'none' ||
    cs.boxShadow !== 'none' ||
    !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(cs.backgroundColor) ||
    SIDES.some(side => parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0)
  );
}

function cornerRadii(cs: CSSStyleDeclaration, rect: SceneRect): [number, number, number, number] {
  return [
    cs.borderTopLeftRadius,
    cs.borderTopRightRadius,
    cs.borderBottomRightRadius,
    cs.borderBottomLeftRadius,
  ].map(value => cornerRadius(value, rect)) as [number, number, number, number];
}

/** A box's dashed and dotted sides as lines of their own, taken out of `sides` */
function pushDashedSides(
  cs: CSSStyleDeclaration,
  { x, y, width, height }: SceneRect,
  sides: SideBorders,
  ctx: WalkContext
) {
  SIDES.forEach((side, i) => {
    const w = sides.widths[i];
    const paint = sides.paints[i];
    const dash = borderDash(cs.getPropertyValue(`border-${side}-style`), w);
    if (!dash || !paint || w <= 0) return;
    const along = i % 2 === 0;
    const extent = {
      x: side === 'right' ? x + width - w : x,
      y: side === 'bottom' ? y + height - w : y,
      width: along ? width : w,
      height: along ? w : height,
    };
    const d = along
      ? `M${x} ${extent.y + w / 2} H${x + width}`
      : `M${extent.x + w / 2} ${y} V${y + height}`;
    emitStroke(ctx, { d, paint, width: w, dash }, extent);
    sides.widths[i] = 0;
    sides.paints[i] = null;
  });
}

function pushBox(el: Element, cs: CSSStyleDeclaration, ctx: WalkContext) {
  if (!paintsBox(cs)) return;
  const measured = elementRect(el, cs, ctx);
  if (measured) pushBoxAt(el, cs, measured.rect, ctx, measured.rotated);
}

/** A box's shadows, background and border at `rect` */
function pushBoxAt(
  el: Element,
  cs: CSSStyleDeclaration,
  rect: SceneRect,
  ctx: WalkContext,
  rotated: ReturnType<typeof rotation> = null
) {
  const fill = paintOf(el, cs.backgroundColor);
  const sides = borderSides(cs);
  const scale = rotated?.scale ?? 1;

  // Borders and radii are in the element's own px: scaled with it
  sides.widths = sides.widths.map(w => w * scale) as SideBorders['widths'];
  const unscaled = { ...rect, width: rect.width / scale, height: rect.height / scale };
  const radius = cornerRadii(cs, unscaled).map(r => r * scale) as [number, number, number, number];

  if (cs.boxShadow !== 'none') pushShadows(el, cs, rect, radius, ctx);

  const images = backgroundImages(el, cs, rect, sides);
  const [top] = sides.widths;
  const uniform =
    top > 0 &&
    sides.widths.every(w => w === top) &&
    sides.paints.every(p => samePaint(p, sides.paints[0])) &&
    SIDES.every(side => cs.getPropertyValue(`border-${side}-style`) === cs.borderTopStyle);
  const edges: ScenePrimitive[] = [];
  if (!uniform) pushDashedSides(cs, rect, sides, { ...ctx, out: edges, clip: null });
  const anyBorder = sides.widths.some(w => w > 0);
  // A ring drawn as an inset shadow looks as a border on a box that has none
  const rings = parseBoxShadows(cs.boxShadow).filter(isInsetRing);
  const ring = anyBorder ? undefined : rings[0];
  const turn = rotated && rotated.degrees !== 0 ? { rotate: rotated.degrees } : {};
  const extent = turn.rotate ? ctx.toWorld(el.getBoundingClientRect()) : rect;
  const dash = uniform ? borderDash(cs.borderTopStyle, top) : undefined;

  // The images under the topmost one are boxes of their own, under the border; one that covers a
  // part of the box is a square-cornered box there, so the box's ground goes under it on its own
  const [first, ...rest] = images;
  const image = first && !first.box ? first.image : undefined;
  const under = image || !first ? rest : images;
  const layer = (over: Partial<BoxPrimitive>) => {
    const box = { type: 'box', rect, radius, fill: null, border: null } as const;
    emit(ctx, { ...box, ...over, ...turn, ...opacityOf(ctx) }, extent);
  };
  if (under.length > 0 && fill) layer({ fill });
  for (const { image, box } of under.reverse()) {
    layer(box ? { rect: box, radius: [0, 0, 0, 0], image } : { image });
  }
  const ground = under.length > 0 ? null : fill;
  if (ground || image || anyBorder || ring) {
    emit(
      ctx,
      {
        type: 'box',
        rect,
        radius,
        fill: ground,
        border: uniform
          ? { width: top, paint: sides.paints[0] as Paint, ...(dash ? { dash } : {}) }
          : ring
            ? { width: ring.spread * scale, paint: ring.paint as Paint }
            : null,
        ...(image ? { image } : {}),
        ...(anyBorder && !uniform ? { sides } : {}),
        ...turn,
        ...opacityOf(ctx),
      },
      extent
    );
  }
  // A ring inside a box that has a border of its own
  if (anyBorder && rings.length > 0) {
    const [t, r, b, l] = sides.widths;
    const inner = {
      x: rect.x + l,
      y: rect.y + t,
      width: rect.width - l - r,
      height: rect.height - t - b,
    };
    for (const { paint, spread } of rings) {
      emit(
        ctx,
        {
          type: 'box',
          rect: inner,
          radius: radius.map(v => Math.max(0, v - Math.max(t, l))) as typeof radius,
          fill: null,
          border: { width: spread * scale, paint: paint as Paint },
          ...opacityOf(ctx),
        },
        inner
      );
    }
  }
  for (const edge of edges) emit(ctx, edge, rect);
}

/** How an SVG element strokes when nothing is said */
const STROKE_DEFAULTS = {
  'stroke-width': '1px',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
} as const;

/** An icon's own stroke settings on its root (an outline icon's width and round ends) */
function strokeAttributes(cs: CSSStyleDeclaration): string {
  return Object.entries(STROKE_DEFAULTS)
    .map(([name, initial]) => [name, cs.getPropertyValue(name) || initial, initial])
    .filter(([, value, initial]) => value !== initial)
    .map(([name, value]) => ` ${name}="${value}"`)
    .join('');
}

/**
 * An inline icon: its children copied, `currentColor` resolved to the icon's colour and a theme's
 * colour to its value (the file has no theme), in a group with the stroke settings its root gives
 * them
 */
function pushIcon(svg: SVGSVGElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const rect = ctx.toWorld(svg.getBoundingClientRect());
  if (isEmpty(rect) || cutAway(ctx, rect)) return;
  const color = toPaint(cs.color)?.color ?? '#000000';
  const serializer = new XMLSerializer();
  const stroke = toPaint(cs.stroke);
  const strokes = stroke ? strokeAttributes(cs) : '';
  const children = Array.from(svg.children)
    .map(child => serializer.serializeToString(child))
    .join('')
    .replace(SVG_NS_ATTR, '')
    .replace(/var\((--[\w-]+)\)/g, (_, name: string) => cs.getPropertyValue(name).trim())
    .replace(/currentColor/gi, color);
  const content = strokes ? `<g${strokes}>${children}</g>` : children;
  emit(
    ctx,
    {
      type: 'icon',
      rect,
      viewBox: svg.getAttribute('viewBox') ?? `0 0 ${rect.width} ${rect.height}`,
      content,
      fill: toPaint(cs.fill),
      stroke,
      ...opacityOf(ctx),
    },
    rect
  );
}

/**
 * A canvas: its registered drawer run on an `SvgContext2D` in the CSS px of the canvas (or of the
 * box a tiled drawing covers); without one (or when it fails), the bitmap; without that (a picture
 * in it the browser doesn't give back), its empty frame
 */
function pushCanvas(canvas: HTMLCanvasElement, ctx: WalkContext) {
  const rect = ctx.toWorld(canvas.getBoundingClientRect());
  if (isEmpty(rect) || canvas.width === 0 || canvas.height === 0 || cutAway(ctx, rect)) return;

  const registered = canvasExport(canvas);
  const box = registered?.box ?? canvas;
  if (registered && box.offsetWidth > 0 && box.offsetHeight > 0) {
    const svg = new SvgContext2D({
      idPrefix: `c${ctx.vectors + 1}-`,
      textRuns: registered.textRuns,
      size: { width: box.offsetWidth, height: box.offsetHeight },
    });
    try {
      registered.draw(svg);
      ctx.vectors++;
      const place = box === canvas ? rect : ctx.toWorld(box.getBoundingClientRect());
      emit(
        ctx,
        {
          type: 'canvas',
          rect: place,
          width: box.offsetWidth,
          height: box.offsetHeight,
          content: svg.toSvgContent(),
          ...opacityOf(ctx),
        },
        place
      );
      return;
    } catch (error) {
      if (DEV) console.warn('Node canvas export: a canvas drawer failed', error);
    }
  }
  let href: string;
  try {
    href = canvas.toDataURL('image/png');
  } catch (error) {
    if (DEV) console.warn("Node canvas export: a canvas can't be read", error);
    pushEmptyFrame(rect, ctx);
    return;
  }
  emit(ctx, { type: 'image', rect, href, ...opacityOf(ctx) }, rect);
  ctx.bitmaps++;
}

/** Seen on the dark sheet and on a light picture's ground */
const FRAME_PAINT = { color: '#808890', opacity: 1 };

/** What can't be read: a thin dashed frame in its place, so its room doesn't look like a fault */
function pushEmptyFrame(rect: SceneRect, ctx: WalkContext) {
  emit(
    ctx,
    {
      type: 'box',
      rect,
      radius: [0, 0, 0, 0],
      fill: null,
      border: { width: 1, paint: FRAME_PAINT, dash: [4, 3] },
      ...opacityOf(ctx),
    },
    rect
  );
}

/** An `<img>` in its content box, as `object-fit` places it and cut where that overflows */
function pushImage(img: HTMLImageElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const rect = ctx.toWorld(img.getBoundingClientRect());
  if (isEmpty(rect) || cutAway(ctx, rect) || !img.complete || img.naturalWidth === 0) return;
  const { content } = innerBoxes(rect, cs);
  const place = fitImage(
    content,
    { width: img.naturalWidth, height: img.naturalHeight },
    cs.objectFit,
    cs.objectPosition
  );
  // An SVG is written as large as it's drawn, so only what its boxes show of it
  const seen = intersection(place, ctx.clip ? intersection(ctx.clip.bounds, content) : content);
  const part = isSvgPicture(img) && !isEmpty(seen) ? seen : place;
  const href = imageSource(img, place, {
    ...part,
    x: part.x - place.x,
    y: part.y - place.y,
  });
  if (!href) {
    warnUnsupported(img, 'a picture of another origin');
    pushEmptyFrame(rect, ctx);
    return;
  }
  const radius = cornerRadii(cs, rect);
  walkClipped(ctx, img, content, radius, () =>
    emit(
      ctx,
      {
        type: 'image',
        rect: part,
        href,
        ...(cs.imageRendering === 'pixelated' && !isSvgPicture(img) ? { pixelated: true } : {}),
        ...opacityOf(ctx),
      },
      part
    )
  );
}

/** Development warnings for what an element shows that the walker doesn't translate */
function checkUnsupported(el: Element, cs: CSSStyleDeclaration) {
  if (!DEV) return;
  if (cs.filter !== 'none') warnUnsupported(el, `filter ${cs.filter}`);
  if (cs.mixBlendMode !== 'normal') warnUnsupported(el, `mix-blend-mode ${cs.mixBlendMode}`);
  if (cs.maskImage && cs.maskImage !== 'none') warnUnsupported(el, 'mask-image');
  if (cs.clipPath !== 'none') warnUnsupported(el, `clip-path ${cs.clipPath}`);
  if (cs.textShadow !== 'none') warnUnsupported(el, 'text-shadow');
  if (cs.writingMode !== 'horizontal-tb') warnUnsupported(el, `writing-mode ${cs.writingMode}`);
  rotation(el, cs.transform);
}

/** `clip: rect(...)` with no area: the "visually hidden" pattern (Joy Select's value input) */
function clippedAway(clip: string): boolean {
  const m = /^rect\(([^)]*)\)$/.exec(clip);
  if (!m) return false;
  const [top, right, bottom, left] = m[1].split(/[\s,]+/).map(v => parseFloat(v));
  return (
    [top, right, bottom, left].every(v => !Number.isNaN(v)) && (right <= left || bottom <= top)
  );
}

/** `clip-path: inset(50%)` leaves nothing: another way of hiding text from the eye */
const hiddenByPath = (path: string) => /^inset\((50|100)%\)$/.test(path);

/** What a `clip-path: inset(…)` in px leaves of a box; `null` for a path of another kind */
function insetPath(path: string, { x, y, width, height }: SceneRect): SceneRect | null {
  const values = /^inset\(((?:-?[\d.]+(?:px)?\s*){1,4})\)$/.exec(path)?.[1].trim().split(/\s+/);
  if (!values) return null;
  const [top, right = top, bottom = top, left = right] = values.map(cssPx);
  return {
    x: x + left,
    y: y + top,
    width: Math.max(0, width - left - right),
    height: Math.max(0, height - top - bottom),
  };
}

/** An element's children in DOM order, between its generated boxes */
function walkContent(el: HTMLElement, cs: CSSStyleDeclaration, visible: boolean, ctx: WalkContext) {
  const box = (pseudo: CSSStyleDeclaration, rect: SceneRect) => {
    if (!paintsBox(pseudo)) return;
    const place = snapRect(rect);
    const cut = insetPath(pseudo.clipPath, place);
    const push = () => pushBoxAt(el, pseudo, place, ctx);
    if (cut) walkClipped(ctx, el, cut, [0, 0, 0, 0], push);
    else push();
  };
  pushPseudo(el, '::before', ctx, box);
  if (visible) pushListMarker(el, cs, ctx);
  for (const child of Array.from(el.childNodes)) {
    if (child instanceof Text) {
      if (visible) pushText(child, cs, ctx);
    } else if (child instanceof Element) {
      walk(child, ctx);
    }
  }
  pushPseudo(el, '::after', ctx, box);
}

/** Where an element with `overflow` cuts its content, `null` when it doesn't */
function clipBox(
  el: HTMLElement,
  cs: CSSStyleDeclaration,
  ctx: WalkContext
): { rect: SceneRect; radius: [number, number, number, number] } | null {
  const { overflowX, overflowY } = cs;
  if (
    (overflowX === 'visible' && overflowY === 'visible') ||
    /^(inline|contents)$/.test(cs.display)
  )
    return null;
  const border = snapRect(ctx.toWorld(el.getBoundingClientRect()));
  const { padding: rect } = innerBoxes(border, cs);
  const width = (side: string) => parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0;
  const [top, right, bottom, left] = SIDES.map(width);
  const [tl, tr, br, bl] = cornerRadii(cs, border);
  const radius: [number, number, number, number] = [
    Math.max(0, tl - Math.max(top, left)),
    Math.max(0, tr - Math.max(top, right)),
    Math.max(0, br - Math.max(bottom, right)),
    Math.max(0, bl - Math.max(bottom, left)),
  ];
  // `overflow: clip` may cut along one axis only
  const open = 1e5;
  if (overflowX === 'visible') {
    return {
      rect: { ...rect, x: rect.x - open, width: rect.width + 2 * open },
      radius: [0, 0, 0, 0],
    };
  }
  if (overflowY === 'visible') {
    return {
      rect: { ...rect, y: rect.y - open, height: rect.height + 2 * open },
      radius: [0, 0, 0, 0],
    };
  }
  return { rect, radius };
}

/** An inline element takes part in its block's line; another box starts lines of its own */
const isInline = (display: string) => display === 'inline' || display === 'contents';

/**
 * Walk an element's content inside what its style sets for it: the box that cuts it, the text
 * decoration, the ellipsis
 */
function walkHtml(el: HTMLElement, cs: CSSStyleDeclaration, visible: boolean, ctx: WalkContext) {
  const { decorations, ellipsis } = ctx;
  const inline = isInline(cs.display);
  const own = decorationOf(cs);
  const inherits =
    !/^inline-/.test(cs.display) && cs.position !== 'absolute' && cs.float === 'none';
  if (own || !inherits) ctx.decorations = [...(inherits ? decorations : []), ...(own ? [own] : [])];
  if (!inline) ctx.ellipsis = null;

  const content = () => walkContent(el, cs, visible, ctx);
  const clip = clipBox(el, cs, ctx);
  if (clip) {
    ctx.ellipsis = ellipsisOf(
      el,
      cs,
      innerBoxes(ctx.toWorld(el.getBoundingClientRect()), cs).content,
      ctx
    );
    walkClipped(ctx, el, clip.rect, clip.radius, content);
  } else {
    content();
  }
  ctx.decorations = decorations;
  ctx.ellipsis = ellipsis;
}

function walk(el: Element, ctx: WalkContext) {
  if ((el as HTMLElement | SVGElement).dataset?.export === 'skip') return;
  const cs = getComputedStyle(el);
  const elementOpacity = parseFloat(cs.opacity);
  if (cs.display === 'none' || elementOpacity === 0) return;
  if (clippedAway(cs.clip) || hiddenByPath(cs.clipPath)) return;
  if (
    el instanceof HTMLElement &&
    escapeClips(ctx, el.offsetParent, cs.position, () => walk(el, ctx))
  )
    return;
  // In a line that ends in `…`, what comes after it isn't shown
  if (ctx.ellipsis && !isInline(cs.display) && /^(static|relative)$/.test(cs.position)) {
    if (ellipsisHides(ctx, ctx.toWorld(el.getBoundingClientRect()))) return;
  }
  // A hidden element draws nothing itself; a child may still be visible
  const visible = cs.visibility === 'visible';

  const parentOpacity = ctx.opacity;
  if (elementOpacity < 1) ctx.opacity *= elementOpacity;
  if (visible) {
    checkUnsupported(el, cs);
    pushBox(el, cs, ctx);
  }

  if (el instanceof HTMLElement && el.dataset.exportText !== undefined) {
    if (visible) pushStandIn(el, el.dataset.exportText, cs, ctx);
  } else if (el instanceof SVGSVGElement) {
    if (visible) pushIcon(el, cs, ctx);
  } else if (el instanceof HTMLCanvasElement) {
    if (visible) pushCanvas(el, ctx);
  } else if (el instanceof HTMLInputElement) {
    if (visible && el.type === 'checkbox') pushCheckbox(el, cs, ctx);
    else if (visible) pushInputValue(el, cs, ctx);
  } else if (el instanceof HTMLTextAreaElement) {
    if (visible) pushTextArea(el, cs, ctx);
  } else if (el instanceof HTMLImageElement) {
    if (visible) pushImage(el, cs, ctx);
  } else if (el instanceof HTMLSelectElement) {
    if (visible) warnUnsupported(el, 'a <select>');
  } else if (el instanceof HTMLElement) {
    walkHtml(el, cs, visible, ctx);
  }
  ctx.opacity = parentOpacity;
}

function measureNode(id: string, root: HTMLElement, world: SceneRect, ctx: WalkContext) {
  const rootRect = root.getBoundingClientRect();
  const scale = rootRect.width / root.offsetWidth || 1;
  // Back on the layout's 1/64 px, without the rounding the zoom and the pan put in, so the sheet is
  // the same file at any of them
  ctx.toWorld = rect => ({
    x: world.x + layoutUnit((rect.left - rootRect.left) / scale),
    y: world.y + layoutUnit((rect.top - rootRect.top) / scale),
    width: layoutUnit(rect.width / scale),
    height: layoutUnit(rect.height / scale),
  });
  ctx.out = [];
  ctx.opacity = 1;
  walk(root, ctx);
  return { id, rect: world, primitives: ctx.out } satisfies SceneNode;
}

/** `among`: the lines to take, for a part of the sheet */
function measureLines(
  container: HTMLElement,
  among?: ReadonlyMap<string, SVGPathElement>
): SceneLine[] {
  const lines: SceneLine[] = [];
  const paths = container.querySelectorAll<SVGPathElement>(
    '[data-node-canvas-edges] path:not([data-export="skip"])'
  );
  const kept = among && new Set(among.values());
  for (const path of Array.from(paths)) {
    if (kept && !kept.has(path)) continue;
    const d = path.getAttribute('d');
    if (!d) continue;
    const cs = getComputedStyle(path);
    if (cs.display === 'none' || cs.visibility !== 'visible') continue;
    const stroke = toPaint(cs.stroke);
    if (!stroke) continue;
    lines.push({ d, stroke, width: parseFloat(cs.strokeWidth) || 1 });
  }
  return lines;
}

/**
 * What sits on the lines (a wire's chip), over them and under the nodes: each is a point in world
 * coordinates that its content is centred on
 */
function measureLabels(
  engine: NodeCanvasEngine,
  container: HTMLElement,
  ctx: WalkContext,
  among?: ReadonlyMap<string, SVGPathElement>
) {
  const labels: SceneNode[] = [];
  const world = container.querySelector('[data-node-canvas-world]');
  if (!world) return labels;
  const origin = world.getBoundingClientRect();
  const { zoom } = engine.getViewport();
  ctx.toWorld = rect => ({
    x: layoutUnit((rect.left - origin.left) / zoom),
    y: layoutUnit((rect.top - origin.top) / zoom),
    width: layoutUnit(rect.width / zoom),
    height: layoutUnit(rect.height / zoom),
  });
  for (const el of Array.from(
    world.querySelectorAll<HTMLElement>('[data-node-canvas-edge-label]')
  )) {
    if (among && !among.has(el.dataset.nodeCanvasEdgeLabel ?? '')) continue;
    const content = el.firstElementChild;
    if (!content) continue;
    const rect = ctx.toWorld(content.getBoundingClientRect());
    if (isEmpty(rect)) continue;
    ctx.out = [];
    ctx.opacity = 1;
    walk(el, ctx);
    if (ctx.out.length > 0) {
      labels.push({ id: el.dataset.nodeCanvasEdgeLabel ?? '', rect, primitives: ctx.out });
    }
  }
  return labels;
}

/** The whole px around a rect, whatever the zoom's rounding adds to it */
function outerRect({ x, y, width, height }: SceneRect): SceneRect {
  const left = Math.floor(x + 0.05);
  const top = Math.floor(y + 0.05);
  return {
    x: left,
    y: top,
    width: Math.ceil(x + width - 0.05) - left,
    height: Math.ceil(y + height - 0.05) - top,
  };
}

/** The frames as they are at 100 %, whatever the zoom; of a part of the sheet, those of its nodes */
function measureFrames(
  engine: NodeCanvasEngine,
  container: HTMLElement,
  part: ReadonlySet<string> | undefined,
  ctx: WalkContext
): SceneNode[] {
  const all = engine.getFrameRects();
  const taken = part ? framesOfNodes(all, engine.getNodeRects(), part) : all;
  const places = new Map(taken.map(({ id, ...rect }) => [id, rect]));
  const roots = [...container.querySelectorAll<HTMLElement>(CANVAS_FRAME)];
  return roots.flatMap(root => {
    const id = root.dataset.nodeCanvasFrame ?? '';
    const place = places.get(id);
    if (!place) return [];
    root.style.setProperty('--node-canvas-zoom', '1');
    try {
      return [measureNode(id, root, place, ctx)];
    } finally {
      root.style.removeProperty('--node-canvas-zoom');
    }
  });
}

/**
 * The shown sheet as a scene. `nodeIds` are the sheet's nodes; each must be mounted and measured
 * (else the "not measured" error). `part`: they are some of the sheet's, and only the wires between
 * them are taken, and the frames whose nodes are all among them.
 */
export function measureScene(
  engine: NodeCanvasEngine,
  nodeIds: readonly string[],
  part = false
): ExportScene {
  const container = engine.getContainer();
  if (!container) throw new NotMeasuredError();

  const roots = new Map<string, HTMLElement>();
  for (const root of Array.from(
    container.querySelectorAll<HTMLElement>('[data-node-canvas-node]')
  )) {
    roots.set(root.dataset.nodeCanvasNode ?? '', root);
  }

  const measured: { id: string; root: HTMLElement; world: SceneRect; z: number }[] = [];
  for (const id of nodeIds) {
    const root = roots.get(id);
    const world = engine.getNodeRect(id);
    if (!root || !world) throw new NotMeasuredError();
    measured.push({ id, root, world, z: parseInt(getComputedStyle(root).zIndex, 10) || 0 });
  }

  // The sheet's z-order: z-index, then DOM order
  const domOrder = Array.from(roots.values());
  measured.sort((a, b) => a.z - b.z || domOrder.indexOf(a.root) - domOrder.indexOf(b.root));

  const ctx = walkContext();
  const chosen = part ? new Set(nodeIds) : undefined;
  const among = chosen && engine.edgesAmong(chosen);
  const frames = measureFrames(engine, container, chosen, ctx);
  const labels = measureLabels(engine, container, ctx, among);
  const nodes = measured.map(({ id, root, world }) => measureNode(id, root, world, ctx));

  if (DEV && ctx.bitmaps > 0) {
    console.warn(
      `Node canvas export: ${ctx.bitmaps} canvas(es) without a vector drawer exported as bitmaps`
    );
  }

  // A label sits at a fraction of a px: whole edges keep the picture on the nodes' own px
  const bounds = sceneBounds([
    ...[...frames, ...nodes].map(n => n.rect),
    ...labels.map(l => outerRect(l.rect)),
  ]);
  if (!bounds) throw new Error('No nodes to export');

  return {
    bounds,
    background: toPaint(getComputedStyle(container).backgroundColor) ?? {
      color: '#000000',
      opacity: 1,
    },
    ...(frames.length > 0 ? { frames } : {}),
    lines: measureLines(container, among),
    ...(labels.length > 0 ? { labels } : {}),
    nodes,
  };
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

/** Font families named in the scene's text */
function sceneFamilies(scene: ExportScene): Set<string> {
  const families = new Set<string>();
  const add = (primitives: readonly ScenePrimitive[]) => {
    for (const p of primitives) {
      if (p.type === 'clip') add(p.primitives);
      if (p.type !== 'text') continue;
      for (const family of p.font.family.split(',')) {
        families.add(unquote(family).toLowerCase());
      }
    }
  };
  for (const { primitives } of [...(scene.frames ?? []), ...(scene.labels ?? []), ...scene.nodes])
    add(primitives);
  return families;
}

/** A `@font-face` rule and the URL its relative `src` resolves against */
interface FontFaceEntry {
  rule: CSSFontFaceRule;
  base: string;
}

/** `@font-face` rules of the document's style sheets, nested rules included */
function* fontFaceRules(): Generator<FontFaceEntry> {
  function* inRules(rules: CSSRuleList, base: string): Generator<FontFaceEntry> {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) yield { rule, base };
      else if (rule instanceof CSSImportRule && rule.styleSheet) {
        yield* inSheet(rule.styleSheet);
      } else if ('cssRules' in rule) {
        yield* inRules((rule as CSSGroupingRule).cssRules, base);
      }
    }
  }
  function* inSheet(sheet: CSSStyleSheet): Generator<FontFaceEntry> {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return; // a cross-origin sheet
    }
    yield* inRules(rules, sheet.href ?? document.baseURI);
  }
  for (const sheet of Array.from(document.styleSheets)) {
    yield* inSheet(sheet);
  }
}

/** The latin subset's `unicode-range` starts with Basic Latin (`U+0000-00FF`, `U+0-FF`) */
const LATIN_RANGE = /U\+0+-0*FF(?![0-9A-F])/i;
const WOFF2_URL = /url\(\s*["']?([^"')]+)["']?\s*\)\s*format\(\s*["']?woff2/i;

/**
 * The loaded web fonts the scene's text uses: the latin woff2 of every `@font-face` of those
 * families (Inter 400 today)
 */
export function findFontFaces(scene: ExportScene): FontFaceSource[] {
  const families = sceneFamilies(scene);
  const faces = new Map<string, FontFaceSource>();
  for (const { rule, base } of fontFaceRules()) {
    const family = unquote(rule.style.getPropertyValue('font-family'));
    if (!families.has(family.toLowerCase())) continue;
    const range = rule.style.getPropertyValue('unicode-range');
    if (range && !LATIN_RANGE.test(range)) continue;
    const src = WOFF2_URL.exec(rule.style.getPropertyValue('src'));
    if (!src) continue;
    const url = new URL(src[1], base).href;
    faces.set(url, {
      family,
      weight: rule.style.getPropertyValue('font-weight') || '400',
      style: rule.style.getPropertyValue('font-style') || 'normal',
      url,
    });
  }
  return [...faces.values()];
}
