/**
 * The export walker: reads the shown sheet's DOM (node roots and the edges layer) into an
 * `ExportScene`. The only export file that reads the DOM. Rects are divided by each node's
 * on-screen scale, as the engine's `measureNode` does, so the zoom cancels out. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#2-measure-the-walker.
 */
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { canvasExportBox, canvasExportDrawer } from './canvas-export';
import type { FontFaceSource } from './fonts';
import {
  anchorX,
  BoxImage,
  checkerboardImage,
  ExportScene,
  linearGradientImage,
  Paint,
  isInsetRing,
  parseBoxShadows,
  SceneLine,
  SceneNode,
  ScenePrimitive,
  SceneRect,
  sceneBounds,
  SideBorders,
  snapRect,
  textAnchor,
  TextPrimitive,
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

/** Input types whose value isn't shown as text */
const NON_TEXT_INPUTS = new Set([
  'hidden',
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'color',
  'file',
  'image',
]);

const SVG_NS_ATTR = / xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g;

// --- Fonts ---

let metricsContext: CanvasRenderingContext2D | null = null;
const metricsCache = new Map<string, { ascent: number; descent: number }>();

/** The font's ascent and descent in CSS px (the first available family of the stack) */
function fontMetrics(cs: CSSStyleDeclaration): { ascent: number; descent: number } {
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  let metrics = metricsCache.get(font);
  if (!metrics) {
    metricsContext ??= document.createElement('canvas').getContext('2d');
    const size = parseFloat(cs.fontSize) || 16;
    metrics = { ascent: size * 0.8, descent: size * 0.2 };
    if (metricsContext) {
      metricsContext.font = font;
      const m = metricsContext.measureText('Hg');
      metrics = { ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
    }
    metricsCache.set(font, metrics);
  }
  return metrics;
}

function sceneFont(cs: CSSStyleDeclaration): TextPrimitive['font'] {
  return {
    family: cs.fontFamily,
    size: parseFloat(cs.fontSize) || 16,
    weight: parseInt(cs.fontWeight, 10) || 400,
    style: cs.fontStyle === 'normal' ? 'normal' : 'italic',
  };
}

function applyTextTransform(text: string, transform: string): string {
  switch (transform) {
    case 'uppercase':
      return text.toUpperCase();
    case 'lowercase':
      return text.toLowerCase();
    case 'capitalize':
      return text.replace(/(^|\s)(\S)/g, (_m, space: string, c: string) => space + c.toUpperCase());
    default:
      return text;
  }
}

/** The baseline of a line box of `height` at `top`: the font's content area centred in it */
function baseline(top: number, height: number, cs: CSSStyleDeclaration): number {
  const { ascent, descent } = fontMetrics(cs);
  return top + (height - (ascent + descent)) / 2 + ascent;
}

// --- The walker ---

interface WalkContext {
  /** Screen rect → world rect */
  toWorld(rect: DOMRect): SceneRect;
  out: ScenePrimitive[];
  /** The opacity of the element being walked and its ancestors */
  opacity: number;
  /** Canvases exported as bitmaps */
  bitmaps: number;
  /** Canvases drawn by their drawers (numbers their ids) */
  vectors: number;
}

const isEmpty = (rect: SceneRect) => rect.width <= 0 || rect.height <= 0;

/** The walk's opacity as a primitive field (absent at 1) */
const opacityOf = (ctx: WalkContext) => (ctx.opacity < 1 ? { opacity: ctx.opacity } : {});

/** Elements already warned about (one warning per element) */
const warned = new WeakSet<Element>();

/** A development warning about a style the walker doesn't translate, once per element */
function warnUnsupported(el: Element, what: string) {
  if (!import.meta.env.DEV || warned.has(el)) return;
  warned.add(el);
  console.warn(`Node canvas export: ${what} is not exported`, el);
}

/** Corner radius of a computed `border-*-radius` (first value; `%` of the smaller side) */
function cornerRadius(value: string, rect: SceneRect): number {
  const first = value.split(' ')[0];
  const n = parseFloat(first) || 0;
  return first.endsWith('%') ? (n / 100) * Math.min(rect.width, rect.height) : n;
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Each side's border width (0 when not drawn) and paint */
function borderSides(cs: CSSStyleDeclaration): SideBorders {
  const sides = SIDES.map(side => {
    const width = parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0;
    const style = cs.getPropertyValue(`border-${side}-style`);
    const paint = toPaint(cs.getPropertyValue(`border-${side}-color`));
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

/** The background image: a `linear-gradient()`, or the marked checkerboard */
function backgroundImage(
  el: Element,
  cs: CSSStyleDeclaration,
  rect: SceneRect,
  borders: SideBorders
): BoxImage | undefined {
  if ((el as HTMLElement).dataset?.export === 'checkerboard') {
    return checkerboardImage(cs.backgroundImage, cs.backgroundSize);
  }
  if (cs.backgroundImage === 'none') return undefined;
  // The gradient covers the padding box
  const [top, right, bottom, left] = borders.widths;
  const gradient = linearGradientImage(cs.backgroundImage, {
    x: rect.x + left,
    y: rect.y + top,
    width: rect.width - left - right,
    height: rect.height - top - bottom,
  });
  if (!gradient) warnUnsupported(el, `background-image ${cs.backgroundImage.slice(0, 60)}`);
  return gradient ?? undefined;
}

/** The element's outer `box-shadow`s, painted under its background (as CSS does) */
function pushShadows(
  el: Element,
  cs: CSSStyleDeclaration,
  rect: SceneRect,
  radius: [number, number, number, number],
  ctx: WalkContext
) {
  for (const shadow of parseBoxShadows(cs.boxShadow)) {
    if (shadow.inset) {
      if (!isInsetRing(shadow)) warnUnsupported(el, 'an inset box-shadow');
      continue;
    }
    if (!shadow.paint) continue;
    ctx.out.push({
      type: 'shadow',
      rect,
      radius,
      offsetX: shadow.offsetX,
      offsetY: shadow.offsetY,
      blur: shadow.blur,
      spread: shadow.spread,
      paint: shadow.paint,
      ...opacityOf(ctx),
    });
  }
}

function pushBox(el: Element, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const fill = toPaint(cs.backgroundColor);
  const hasImage = cs.backgroundImage !== 'none';
  const hasShadow = cs.boxShadow !== 'none';
  const sides = borderSides(cs);
  if (!fill && !hasImage && !hasShadow && sides.widths.every(w => w === 0)) return;

  // A rotated element: its unrotated layout box around the measured box's centre. Others are
  // snapped to whole px, as the screen paints them
  const rotated = rotation(el, cs.transform);
  let rect = ctx.toWorld(el.getBoundingClientRect());
  const scale = rotated?.scale ?? 1;
  if (!rotated) {
    rect = snapRect(rect);
  } else if (el instanceof HTMLElement) {
    const width = el.offsetWidth * scale;
    const height = el.offsetHeight * scale;
    rect = {
      x: rect.x + rect.width / 2 - width / 2,
      y: rect.y + rect.height / 2 - height / 2,
      width,
      height,
    };
  }
  if (isEmpty(rect)) return;

  // Borders and radii are in the element's own px: scaled with it
  sides.widths = sides.widths.map(w => w * scale) as SideBorders['widths'];
  const unscaled = { ...rect, width: rect.width / scale, height: rect.height / scale };
  const radius = [
    cs.borderTopLeftRadius,
    cs.borderTopRightRadius,
    cs.borderBottomRightRadius,
    cs.borderBottomLeftRadius,
  ].map(value => cornerRadius(value, unscaled) * scale) as [number, number, number, number];

  if (hasShadow) pushShadows(el, cs, rect, radius, ctx);

  const image = backgroundImage(el, cs, rect, sides);
  const [top] = sides.widths;
  const uniform =
    top > 0 &&
    sides.widths.every(w => w === top) &&
    sides.paints.every(p => samePaint(p, sides.paints[0]));
  const anyBorder = sides.widths.some(w => w > 0);
  // A ring drawn as an inset shadow looks as a border on a box that has none
  const ring = anyBorder ? undefined : parseBoxShadows(cs.boxShadow).find(isInsetRing);
  if (!fill && !image && !anyBorder && !ring) return;

  ctx.out.push({
    type: 'box',
    rect,
    radius,
    fill,
    border: uniform
      ? { width: top, paint: sides.paints[0] as Paint }
      : ring
        ? { width: ring.spread * scale, paint: ring.paint as Paint }
        : null,
    ...(image ? { image } : {}),
    ...(anyBorder && !uniform ? { sides } : {}),
    ...(rotated && rotated.degrees !== 0 ? { rotate: rotated.degrees } : {}),
    ...opacityOf(ctx),
  });
}

/** [start, end) of each line of a text node, whitespace at the ends excluded */
function lineSpans(node: Text, range: Range): [number, number][] {
  const text = node.data;
  range.selectNodeContents(node);
  if (range.getClientRects().length <= 1) {
    const start = text.search(/\S/);
    if (start < 0) return [];
    return [[start, text.trimEnd().length]];
  }

  // Wrapped: group the characters by the line their box is on
  const spans: [number, number][] = [];
  let lineTop: number | null = null;
  let lineHeight = 0;
  for (let i = 0; i < text.length; ) {
    const step = (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
    if (!/\s/.test(text[i])) {
      range.setStart(node, i);
      range.setEnd(node, i + step);
      const box = range.getBoundingClientRect();
      if (box.width > 0 || box.height > 0) {
        if (lineTop === null || Math.abs(box.top - lineTop) > lineHeight / 2) {
          spans.push([i, i + step]);
          lineTop = box.top;
          lineHeight = box.height;
        } else {
          spans[spans.length - 1][1] = i + step;
        }
      }
    }
    i += step;
  }
  return spans;
}

function pushText(node: Text, cs: CSSStyleDeclaration, ctx: WalkContext) {
  if (!node.data.trim()) return;
  const fill = toPaint(cs.color);
  if (!fill) return;

  const preserve = /^(pre|pre-wrap|break-spaces)$/.test(cs.whiteSpace);
  const anchor = textAnchor(cs.textAlign);
  const font = sceneFont(cs);
  const letterSpacing = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
  const range = document.createRange();

  for (const [start, end] of lineSpans(node, range)) {
    range.setStart(node, start);
    range.setEnd(node, end);
    const rect = ctx.toWorld(range.getBoundingClientRect());
    if (isEmpty(rect)) continue;
    const raw = node.data.slice(start, end);
    const text = applyTextTransform(preserve ? raw : raw.replace(/\s+/g, ' '), cs.textTransform);
    ctx.out.push({
      type: 'text',
      x: anchorX(rect, anchor),
      y: baseline(rect.y, rect.height, cs),
      anchor,
      text,
      font,
      fill,
      letterSpacing,
      ...opacityOf(ctx),
    });
  }
}

/** An input's value, placed in its content box by its `text-align`, centred vertically */
function pushInputValue(input: HTMLInputElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  if (NON_TEXT_INPUTS.has(input.type) || !input.value) return;
  const fill = toPaint(cs.color);
  if (!fill) return;
  const rect = ctx.toWorld(input.getBoundingClientRect());
  if (isEmpty(rect)) return;

  const px = (name: string) => parseFloat(cs.getPropertyValue(name)) || 0;
  const left = rect.x + px('border-left-width') + px('padding-left');
  const right = rect.x + rect.width - px('border-right-width') - px('padding-right');
  const anchor = textAnchor(cs.textAlign);
  ctx.out.push({
    type: 'text',
    x: anchorX({ x: left, y: rect.y, width: right - left, height: rect.height }, anchor),
    y: baseline(rect.y, rect.height, cs),
    anchor,
    text: applyTextTransform(input.value, cs.textTransform),
    font: sceneFont(cs),
    fill,
    letterSpacing: cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0,
    ...opacityOf(ctx),
  });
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
 * An inline icon: its children copied, `currentColor` resolved to the icon's colour, in a group
 * with the stroke settings its root gives them
 */
function pushIcon(svg: SVGSVGElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const rect = ctx.toWorld(svg.getBoundingClientRect());
  if (isEmpty(rect)) return;
  const color = toPaint(cs.color)?.color ?? '#000000';
  const serializer = new XMLSerializer();
  const stroke = toPaint(cs.stroke);
  const strokes = stroke ? strokeAttributes(cs) : '';
  const children = Array.from(svg.children)
    .map(child => serializer.serializeToString(child))
    .join('')
    .replace(SVG_NS_ATTR, '')
    .replace(/currentColor/gi, color);
  const content = strokes ? `<g${strokes}>${children}</g>` : children;
  ctx.out.push({
    type: 'icon',
    rect,
    viewBox: svg.getAttribute('viewBox') ?? `0 0 ${rect.width} ${rect.height}`,
    content,
    fill: toPaint(cs.fill),
    stroke,
    ...opacityOf(ctx),
  });
}

/**
 * A canvas: its registered drawer run on an `SvgContext2D` in the CSS px of the canvas (or of the
 * box a tiled drawing covers); without one (or when it fails), the bitmap
 */
function pushCanvas(canvas: HTMLCanvasElement, ctx: WalkContext) {
  const rect = ctx.toWorld(canvas.getBoundingClientRect());
  if (isEmpty(rect) || canvas.width === 0 || canvas.height === 0) return;

  const draw = canvasExportDrawer(canvas);
  const box = canvasExportBox(canvas);
  if (draw && box.offsetWidth > 0 && box.offsetHeight > 0) {
    const svg = new SvgContext2D({ idPrefix: `c${ctx.vectors + 1}-` });
    try {
      draw(svg);
      ctx.vectors++;
      ctx.out.push({
        type: 'canvas',
        rect: box === canvas ? rect : ctx.toWorld(box.getBoundingClientRect()),
        width: box.offsetWidth,
        height: box.offsetHeight,
        content: svg.toSvgContent(),
        ...opacityOf(ctx),
      });
      return;
    } catch (error) {
      if (import.meta.env.DEV) console.warn('Node canvas export: a canvas drawer failed', error);
    }
  }
  ctx.out.push({ type: 'image', rect, href: canvas.toDataURL('image/png'), ...opacityOf(ctx) });
  ctx.bitmaps++;
}

/** Whether a `::before`/`::after` draws something (content text, a background, a border) */
function pseudoDraws(cs: CSSStyleDeclaration): boolean {
  if (cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') return false;
  const borderShown = SIDES.some(
    side =>
      parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 &&
      cs.getPropertyValue(`border-${side}-style`) !== 'none' &&
      toPaint(cs.getPropertyValue(`border-${side}-color`)) !== null
  );
  return (
    (cs.content !== '""' && cs.content !== "''") ||
    toPaint(cs.backgroundColor) !== null ||
    cs.backgroundImage !== 'none' ||
    cs.boxShadow !== 'none' ||
    borderShown
  );
}

/** Development warnings for what an element shows that the walker doesn't translate */
function checkUnsupported(el: Element, cs: CSSStyleDeclaration) {
  if (!import.meta.env.DEV) return;
  if (cs.filter !== 'none') warnUnsupported(el, `filter ${cs.filter}`);
  rotation(el, cs.transform);
  for (const pseudo of ['::before', '::after']) {
    if (pseudoDraws(getComputedStyle(el, pseudo))) warnUnsupported(el, `${pseudo} content`);
  }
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

function walk(el: Element, ctx: WalkContext) {
  if ((el as HTMLElement | SVGElement).dataset?.export === 'skip') return;
  const cs = getComputedStyle(el);
  const elementOpacity = parseFloat(cs.opacity);
  if (cs.display === 'none' || elementOpacity === 0 || clippedAway(cs.clip)) return;
  // A hidden element draws nothing itself; a child may still be visible
  const visible = cs.visibility === 'visible';

  const parentOpacity = ctx.opacity;
  if (elementOpacity < 1) ctx.opacity *= elementOpacity;
  if (visible) {
    checkUnsupported(el, cs);
    pushBox(el, cs, ctx);
  }

  if (el instanceof SVGSVGElement) {
    if (visible) pushIcon(el, cs, ctx);
  } else if (el instanceof HTMLCanvasElement) {
    if (visible) pushCanvas(el, ctx);
  } else if (el instanceof HTMLInputElement) {
    if (visible) pushInputValue(el, cs, ctx);
  } else if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
    for (const child of Array.from(el.childNodes)) {
      if (child instanceof Text) {
        if (visible) pushText(child, cs, ctx);
      } else if (child instanceof Element) {
        walk(child, ctx);
      }
    }
  }
  ctx.opacity = parentOpacity;
}

function measureNode(id: string, root: HTMLElement, world: SceneRect, ctx: WalkContext) {
  const rootRect = root.getBoundingClientRect();
  const scale = rootRect.width / root.offsetWidth || 1;
  ctx.toWorld = rect => ({
    x: world.x + (rect.left - rootRect.left) / scale,
    y: world.y + (rect.top - rootRect.top) / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  });
  ctx.out = [];
  ctx.opacity = 1;
  walk(root, ctx);
  return { id, rect: world, primitives: ctx.out } satisfies SceneNode;
}

function measureLines(container: HTMLElement): SceneLine[] {
  const lines: SceneLine[] = [];
  const paths = container.querySelectorAll<SVGPathElement>(
    '[data-node-canvas-edges] path:not([data-export="skip"])'
  );
  for (const path of Array.from(paths)) {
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
 * The shown sheet as a scene. `nodeIds` are the sheet's nodes; each must be mounted and measured
 * (else the "not measured" error).
 */
export function measureScene(engine: NodeCanvasEngine, nodeIds: readonly string[]): ExportScene {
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

  const bounds = sceneBounds(measured.map(m => m.world));
  if (!bounds) throw new Error('No nodes to export');

  // The sheet's z-order: z-index, then DOM order
  const domOrder = Array.from(roots.values());
  measured.sort((a, b) => a.z - b.z || domOrder.indexOf(a.root) - domOrder.indexOf(b.root));

  const ctx: WalkContext = { toWorld: () => bounds, out: [], opacity: 1, bitmaps: 0, vectors: 0 };
  const nodes = measured.map(({ id, root, world }) => measureNode(id, root, world, ctx));

  if (import.meta.env.DEV && ctx.bitmaps > 0) {
    console.warn(
      `Node canvas export: ${ctx.bitmaps} canvas(es) without a vector drawer exported as bitmaps`
    );
  }

  return {
    bounds,
    background: toPaint(getComputedStyle(container).backgroundColor) ?? {
      color: '#000000',
      opacity: 1,
    },
    lines: measureLines(container),
    nodes,
  };
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

/** Font families named in the scene's text */
function sceneFamilies(scene: ExportScene): Set<string> {
  const families = new Set<string>();
  for (const node of scene.nodes) {
    for (const p of node.primitives) {
      if (p.type !== 'text') continue;
      for (const family of p.font.family.split(',')) {
        families.add(unquote(family).toLowerCase());
      }
    }
  }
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
