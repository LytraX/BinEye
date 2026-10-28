/**
 * The export walker: reads the shown sheet's DOM (node roots and the edges layer) into an
 * `ExportScene`. The only export file that reads the DOM. Rects are divided by each node's
 * on-screen scale, as the engine's `measureNode` does, so the zoom cancels out. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#2-measure-the-walker.
 */
import { i18n } from '@i18n';
import type { CalculatorEngine } from '../engine/calculator-engine';
import type { FontFaceSource } from './fonts';
import {
  anchorX,
  ExportScene,
  Paint,
  SceneLine,
  SceneNode,
  ScenePrimitive,
  SceneRect,
  sceneBounds,
  textAnchor,
  TextPrimitive,
  toPaint,
} from './scene';

/** The error an export started before every node is measured fails with */
export function notMeasuredError(): Error {
  return new Error(i18n.t('tools.words.calculator.exportNotMeasured'));
}

/** Blur the focused element when it is inside the sheet (no caret or focus ring in the file) */
export function blurSheetFocus(engine: CalculatorEngine): void {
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
  engine: CalculatorEngine,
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
  /** Canvases exported as bitmaps */
  bitmaps: number;
}

const isEmpty = (rect: SceneRect) => rect.width <= 0 || rect.height <= 0;

/** Corner radius of a computed `border-*-radius` (first value; `%` of the smaller side) */
function cornerRadius(value: string, rect: SceneRect): number {
  const first = value.split(' ')[0];
  const n = parseFloat(first) || 0;
  return first.endsWith('%') ? (n / 100) * Math.min(rect.width, rect.height) : n;
}

/** The border when all four sides have the same width and colour; otherwise none */
function uniformBorder(cs: CSSStyleDeclaration): { width: number; paint: Paint } | null {
  const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map(side => {
    const width = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0;
    const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
    const color = cs.getPropertyValue(`border-${side.toLowerCase()}-color`);
    const shown = width > 0 && style !== 'none' && style !== 'hidden' && toPaint(color) !== null;
    return { width: shown ? width : 0, color };
  });
  const [first] = sides;
  if (first.width === 0) return null;
  if (sides.some(s => s.width !== first.width || s.color !== first.color)) return null;
  const paint = toPaint(first.color);
  return paint ? { width: first.width, paint } : null;
}

function pushBox(el: Element, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const fill = toPaint(cs.backgroundColor);
  const border = uniformBorder(cs);
  if (!fill && !border) return;
  const rect = ctx.toWorld(el.getBoundingClientRect());
  if (isEmpty(rect)) return;
  ctx.out.push({
    type: 'box',
    rect,
    radius: [
      cornerRadius(cs.borderTopLeftRadius, rect),
      cornerRadius(cs.borderTopRightRadius, rect),
      cornerRadius(cs.borderBottomRightRadius, rect),
      cornerRadius(cs.borderBottomLeftRadius, rect),
    ],
    fill,
    border,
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
  });
}

/** An inline icon: its children copied, `currentColor` resolved to the icon's colour */
function pushIcon(svg: SVGSVGElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  const rect = ctx.toWorld(svg.getBoundingClientRect());
  if (isEmpty(rect)) return;
  const color = toPaint(cs.color)?.color ?? '#000000';
  const serializer = new XMLSerializer();
  const content = Array.from(svg.children)
    .map(child => serializer.serializeToString(child))
    .join('')
    .replace(SVG_NS_ATTR, '')
    .replace(/currentColor/gi, color);
  ctx.out.push({
    type: 'icon',
    rect,
    viewBox: svg.getAttribute('viewBox') ?? `0 0 ${rect.width} ${rect.height}`,
    content,
    fill: toPaint(cs.fill),
    stroke: toPaint(cs.stroke),
  });
}

/** A canvas as a bitmap (canvas drawers come with task 26) */
function pushCanvas(canvas: HTMLCanvasElement, ctx: WalkContext) {
  const rect = ctx.toWorld(canvas.getBoundingClientRect());
  if (isEmpty(rect) || canvas.width === 0 || canvas.height === 0) return;
  ctx.out.push({ type: 'image', rect, href: canvas.toDataURL('image/png') });
  ctx.bitmaps++;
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
  if (cs.display === 'none' || parseFloat(cs.opacity) === 0 || clippedAway(cs.clip)) return;
  // A hidden element draws nothing itself; a child may still be visible
  const visible = cs.visibility === 'visible';

  if (visible) pushBox(el, cs, ctx);
  if (el instanceof SVGSVGElement) {
    if (visible) pushIcon(el, cs, ctx);
    return;
  }
  if (el instanceof HTMLCanvasElement) {
    if (visible) pushCanvas(el, ctx);
    return;
  }
  if (el instanceof HTMLInputElement) {
    if (visible) pushInputValue(el, cs, ctx);
    return;
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;

  for (const child of Array.from(el.childNodes)) {
    if (child instanceof Text) {
      if (visible) pushText(child, cs, ctx);
    } else if (child instanceof Element) {
      walk(child, ctx);
    }
  }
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
  walk(root, ctx);
  return { id, rect: world, primitives: ctx.out } satisfies SceneNode;
}

function measureLines(container: HTMLElement): SceneLine[] {
  const lines: SceneLine[] = [];
  const paths = container.querySelectorAll<SVGPathElement>(
    '[data-calculator-edges] path:not([data-export="skip"])'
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
export function measureScene(engine: CalculatorEngine, nodeIds: readonly string[]): ExportScene {
  const container = engine.getContainer();
  if (!container) throw notMeasuredError();

  const roots = new Map<string, HTMLElement>();
  for (const root of Array.from(
    container.querySelectorAll<HTMLElement>('[data-calculator-node]')
  )) {
    roots.set(root.dataset.calculatorNode ?? '', root);
  }

  const measured: { id: string; root: HTMLElement; world: SceneRect; z: number }[] = [];
  for (const id of nodeIds) {
    const root = roots.get(id);
    const world = engine.getNodeRect(id);
    if (!root || !world) throw notMeasuredError();
    measured.push({ id, root, world, z: parseInt(getComputedStyle(root).zIndex, 10) || 0 });
  }

  const bounds = sceneBounds(measured.map(m => m.world));
  if (!bounds) throw new Error('No nodes to export');

  // The sheet's z-order: z-index, then DOM order
  const domOrder = Array.from(roots.values());
  measured.sort((a, b) => a.z - b.z || domOrder.indexOf(a.root) - domOrder.indexOf(b.root));

  const ctx: WalkContext = { toWorld: () => bounds, out: [], bitmaps: 0 };
  const nodes = measured.map(({ id, root, world }) => measureNode(id, root, world, ctx));

  if (import.meta.env.DEV && ctx.bitmaps > 0) {
    console.warn(
      `Calculator export: ${ctx.bitmaps} canvas(es) without a vector drawer exported as bitmaps`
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
