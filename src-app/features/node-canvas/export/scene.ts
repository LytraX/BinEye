/**
 * The export scene: what a sheet's export draws, as plain data in world coordinates.
 * `measure-scene.ts` reads it from the shown sheet's DOM; `render-svg.ts` writes it as SVG. See
 * docs/en/architecture/sheets/calculator/EXPORT.md.
 */
import { parseCssColor } from '@utils/graphics/css-color';

export interface SceneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A colour as SVG tools read it: `#rrggbb` plus an opacity. `rgba()` is split because Inkscape
 * draws `rgba()` fills black.
 */
export interface Paint {
  color: string;
  /** 0–1 */
  opacity: number;
}

export interface SceneFont {
  /** The computed `font-family` stack */
  family: string;
  /** px */
  size: number;
  weight: number;
  style: 'normal' | 'italic';
  /** Figures of one width (`font-variant-numeric: tabular-nums`) */
  tabular?: boolean;
}

/** A colour stop of a gradient; `opacity` may be 0 */
export interface GradientStop {
  /** 0–1 along the gradient line */
  offset: number;
  color: string;
  opacity: number;
}

/** A `linear-gradient()` background: its gradient line in world coordinates */
export interface LinearGradientImage {
  type: 'linear-gradient';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: GradientStop[];
}

/** A `radial-gradient(circle …)` background: its circle in world coordinates */
export interface RadialGradientImage {
  type: 'radial-gradient';
  cx: number;
  cy: number;
  r: number;
  stops: GradientStop[];
}

/**
 * The alpha checkerboard (`data-export="checkerboard"`): tiles of `size` px from the box's
 * top-left corner, `colors[0]` in the top-left and bottom-right quarters of a tile, `colors[1]` in
 * the others
 */
export interface CheckerboardImage {
  type: 'checkerboard';
  size: number;
  colors: [string, string];
}

/** A background image over the background colour */
export type BoxImage = LinearGradientImage | RadialGradientImage | CheckerboardImage;

/** Borders that differ per side: width (0 for none) and paint, top, right, bottom, left */
export interface SideBorders {
  widths: [number, number, number, number];
  paints: [Paint | null, Paint | null, Paint | null, Paint | null];
}

/** An element's background and border */
export interface BoxPrimitive {
  type: 'box';
  rect: SceneRect;
  /** Outer corner radii in px: top-left, top-right, bottom-right, bottom-left */
  radius: [number, number, number, number];
  fill: Paint | null;
  /** A border of the same width and colour on every side */
  border: { width: number; paint: Paint; dash?: number[] } | null;
  /** The background image, drawn over `fill` */
  image?: BoxImage;
  /** Borders that differ per side (then `border` is null) */
  sides?: SideBorders;
  /** Degrees clockwise about the rect's centre (`transform: rotate()`); `rect` is unrotated */
  rotate?: number;
  /** The element's opacity and its ancestors', below 1 */
  opacity?: number;
}

/** A `box-shadow` (outer): the box's shape moved, grown by `spread` and blurred */
export interface ShadowPrimitive {
  type: 'shadow';
  /** The element's border box */
  rect: SceneRect;
  radius: [number, number, number, number];
  offsetX: number;
  offsetY: number;
  /** The CSS blur radius (the SVG standard deviation is half of it) */
  blur: number;
  spread: number;
  paint: Paint;
  opacity?: number;
}

/** One line of text; `x` is where `anchor` puts it, `y` the baseline */
export interface TextPrimitive {
  type: 'text';
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  text: string;
  font: SceneFont;
  fill: Paint;
  /** px; 0 for `normal` */
  letterSpacing: number;
  /** px added to each space; absent for `normal` */
  wordSpacing?: number;
  opacity?: number;
}

/** An inline `<svg>` (icons): its content, scaled into `rect` */
export interface IconPrimitive {
  type: 'icon';
  rect: SceneRect;
  viewBox: string;
  /** The icon's children as SVG markup, `currentColor` and the theme's colours resolved */
  content: string;
  fill: Paint | null;
  stroke: Paint | null;
  opacity?: number;
}

/** A canvas drawn by its registered drawer (`canvas-export.ts`), scaled into `rect` */
export interface CanvasPrimitive {
  type: 'canvas';
  rect: SceneRect;
  /** The canvas's CSS size: the drawer's coordinate space */
  width: number;
  height: number;
  /** SVG markup from `SvgContext2D` */
  content: string;
  opacity?: number;
}

/** A bitmap (a picture, a canvas without a vector drawer) */
export interface ImagePrimitive {
  type: 'image';
  rect: SceneRect;
  /** `data:image/png;base64,...` */
  href: string;
  /** Enlarged without smoothing (`image-rendering: pixelated`) */
  pixelated?: boolean;
  opacity?: number;
}

/** A line as painted: a text's underline, a dashed edge */
export interface StrokePrimitive {
  type: 'stroke';
  /** Path data in world coordinates */
  d: string;
  paint: Paint;
  width: number;
  dash?: number[];
  opacity?: number;
}

/** What a box with `overflow` other than `visible` shows of its content: cut at `rect` */
export interface ClipPrimitive {
  type: 'clip';
  /** The padding box */
  rect: SceneRect;
  /** The padding box's corner radii */
  radius: [number, number, number, number];
  primitives: ScenePrimitive[];
}

export type ScenePrimitive =
  | BoxPrimitive
  | ShadowPrimitive
  | TextPrimitive
  | IconPrimitive
  | CanvasPrimitive
  | ImagePrimitive
  | StrokePrimitive
  | ClipPrimitive;

export interface SceneNode {
  id: string;
  rect: SceneRect;
  /** In paint order (DOM order) */
  primitives: ScenePrimitive[];
}

/** A connection line: the edges layer's own path */
export interface SceneLine {
  /** Path data in world coordinates */
  d: string;
  stroke: Paint;
  width: number;
}

export interface ExportScene {
  /** The exported area: the nodes' and the frames' rects plus the margin */
  bounds: SceneRect;
  background: Paint;
  /** Under everything else, back to front */
  frames?: SceneNode[];
  lines: SceneLine[];
  /** What sits on the lines (a wire's chip): over them, under the nodes. `id` is the line's */
  labels?: SceneNode[];
  /** In the sheet's z-order */
  nodes: SceneNode[];
}

/** Margin around the nodes, in world px */
export const EXPORT_MARGIN = 60;

/** The node rects' union plus the margin; `null` without nodes */
export function sceneBounds(rects: readonly SceneRect[]): SceneRect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y, width, height } of rects) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  }
  return {
    x: minX - EXPORT_MARGIN,
    y: minY - EXPORT_MARGIN,
    width: maxX - minX + 2 * EXPORT_MARGIN,
    height: maxY - minY + 2 * EXPORT_MARGIN,
  };
}

/** A layout length as the browser stores it: in 1/64 px (Chromium's `LayoutUnit`) */
export const layoutUnit = (v: number) => Math.round(v * 64) / 64;

/**
 * A box with its edges on whole px, as the browser paints backgrounds and borders at 100 % zoom.
 * Edges are rounded after the layout's 1/64 px quantisation (a measured 24.49995 px is 24.5).
 * Exact half pixels (common: node headers are 24.5 px tall) round down: on screen their direction
 * depends on where the sheet sits on the device pixel grid, and down is what the sheet shows in
 * the app's layout (EXPORT.md, "Measure").
 */
export function snapRect({ x, y, width, height }: SceneRect): SceneRect {
  const snap = (v: number) => Math.ceil(layoutUnit(v) - 0.5) || 0;
  const left = snap(x);
  const top = snap(y);
  return {
    x: left,
    y: top,
    width: snap(x + width) - left,
    height: snap(y + height) - top,
  };
}

/**
 * The text anchor of a block's `text-align` (left-to-right text): a run stays anchored where its
 * block aligns it, so a fallback font grows around that point
 */
export function textAnchor(textAlign: string): TextPrimitive['anchor'] {
  if (textAlign === 'center' || textAlign === '-webkit-center') return 'middle';
  if (textAlign === 'right' || textAlign === 'end' || textAlign === '-webkit-right') return 'end';
  return 'start';
}

/** Where the anchor of a run that fills `rect` is */
export function anchorX(rect: SceneRect, anchor: TextPrimitive['anchor']): number {
  if (anchor === 'middle') return rect.x + rect.width / 2;
  if (anchor === 'end') return rect.x + rect.width;
  return rect.x;
}

/**
 * A computed CSS colour as a paint: `rgb()`/`rgba()` (what `getComputedStyle` returns) or
 * `#rgb`/`#rrggbb`/`#rrggbbaa`. `null` for `transparent`, a zero alpha, or a colour it can't read.
 */
export function toPaint(css: string | null | undefined): Paint | null {
  const paint = parseCssColor(css);
  return paint && paint.opacity > 0 ? paint : null;
}

/** Splits at commas outside parentheses */
export function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) {
      parts.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(s.slice(start).trim());
  return parts;
}

/** A leading colour (`rgb(...)`, `#hex`, a word) and the rest */
function splitColor(s: string): [string, string] {
  const m = /^((?:rgba?|color)\([^)]*\)|#[0-9a-f]+|[a-z]+)\s*(.*)$/i.exec(s.trim());
  return m ? [m[1], m[2]] : ['', s];
}

const ANGLE_UNITS: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** The CSS gradient angle (degrees clockwise from "to top") of a direction, `null` if unreadable */
function gradientAngle(direction: string, width: number, height: number): number | null {
  const angle = /^(-?[\d.]+)(deg|grad|rad|turn)$/.exec(direction);
  if (angle) return parseFloat(angle[1]) * ANGLE_UNITS[angle[2]];
  const to = /^to\s+(.+)$/.exec(direction);
  if (!to) return null;
  const words = to[1].split(/\s+/);
  const x = words.includes('right') ? 1 : words.includes('left') ? -1 : 0;
  const y = words.includes('bottom') ? 1 : words.includes('top') ? -1 : 0;
  if ((x === 0 && y === 0) || words.length > 2) return null;
  if (y === 0) return x > 0 ? 90 : 270;
  if (x === 0) return y > 0 ? 180 : 0;
  // A corner: the line is perpendicular to the diagonal through the other two corners
  return (Math.atan2(x * height, -y * width) * 180) / Math.PI;
}

/** The colour stops of a computed gradient whose line is `length` px long; `null` if unreadable */
function gradientStops(args: string[], length: number): GradientStop[] | null {
  // One entry per position: `red 10% 20%` is two stops
  const raw: { css: string; offset: number | null }[] = [];
  for (const arg of args) {
    const [color, rest] = splitColor(arg);
    const positions = rest ? rest.split(/\s+/) : [];
    if (positions.length > 2) return null;
    const offsets = positions.map(p =>
      p.endsWith('%') ? parseFloat(p) / 100 : p.endsWith('px') ? parseFloat(p) / length : NaN
    );
    if (offsets.some(Number.isNaN)) return null;
    if (offsets.length === 0) raw.push({ css: color, offset: null });
    for (const offset of offsets) raw.push({ css: color, offset });
  }
  if (raw.length < 2) return null;

  // css-images: the first and last default to 0 and 1, a position below an earlier one is raised
  // to it, and the ones still missing are spread evenly between their neighbours
  raw[0].offset ??= 0;
  raw[raw.length - 1].offset ??= 1;
  let max = 0;
  for (const stop of raw) {
    if (stop.offset !== null) stop.offset = max = Math.max(max, stop.offset);
  }
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].offset !== null) continue;
    let j = i;
    while (raw[j].offset === null) j++;
    const from = raw[i - 1].offset as number;
    const to = raw[j].offset as number;
    for (let k = i; k < j; k++) raw[k].offset = from + ((to - from) * (k - i + 1)) / (j - i + 1);
  }

  const stops: GradientStop[] = [];
  for (const stop of raw) {
    const color = parseCssColor(stop.css);
    if (!color) return null;
    stops.push({ offset: stop.offset as number, ...color });
  }
  return stops;
}

/**
 * A computed `linear-gradient(...)` over `rect`, as a gradient line in world coordinates
 * (css-images: the line through the centre at the angle, long enough that its ends' perpendiculars
 * touch the corners). Stops without a position are spread between their neighbours. `null` for a
 * value it can't read.
 */
export function linearGradientImage(css: string, rect: SceneRect): LinearGradientImage | null {
  const m = /^linear-gradient\((.*)\)$/i.exec(css.trim());
  if (!m) return null;
  const args = splitTopLevel(m[1]);

  let angle = 180;
  const first = gradientAngle(args[0].toLowerCase(), rect.width, rect.height);
  if (first !== null) {
    angle = first;
    args.shift();
  }
  const rad = (angle * Math.PI) / 180;
  // Exact for the side directions (cos 90° is 6e-17 otherwise)
  const exact = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v);
  const dx = exact(Math.sin(rad));
  const dy = exact(-Math.cos(rad));
  const length = Math.abs(rect.width * dx) + Math.abs(rect.height * dy);
  if (length <= 0) return null;
  const stops = gradientStops(args, length);
  if (!stops) return null;

  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return {
    type: 'linear-gradient',
    x1: cx - (dx * length) / 2,
    y1: cy - (dy * length) / 2,
    x2: cx + (dx * length) / 2,
    y2: cy + (dy * length) / 2,
    stops,
  };
}

/**
 * A computed `radial-gradient(circle <r> at <x> <y>, ...)` over `rect`: circles whose position and
 * stops are in px or %. The default size reaches the farthest corner. `null` for the others.
 */
export function radialGradientImage(css: string, rect: SceneRect): RadialGradientImage | null {
  const m = /^radial-gradient\((.*)\)$/i.exec(css.trim());
  if (!m) return null;
  const args = splitTopLevel(m[1]);
  const shape = /^circle(?:\s+([\d.]+)px)?(?:\s+at\s+(\S+)(?:\s+(\S+))?)?$/i.exec(args[0]);
  if (!shape) return null;
  args.shift();
  const place = (value: string | undefined, start: number, size: number) => {
    const named: Record<string, string> = { left: '0%', top: '0%', right: '100%', bottom: '100%' };
    const v = named[value ?? ''] ?? (value === undefined || value === 'center' ? '50%' : value);
    return start + (v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v));
  };
  const cx = place(shape[2], rect.x, rect.width);
  const cy = place(shape[3], rect.y, rect.height);
  const farX = Math.max(cx - rect.x, rect.x + rect.width - cx);
  const farY = Math.max(cy - rect.y, rect.y + rect.height - cy);
  const r = shape[1] ? parseFloat(shape[1]) : Math.hypot(farX, farY);
  if (!(r > 0) || Number.isNaN(cx) || Number.isNaN(cy)) return null;
  const stops = gradientStops(args, r);
  return stops && { type: 'radial-gradient', cx, cy, r, stops };
}

/** One shadow of a computed `box-shadow` */
export interface BoxShadow {
  paint: Paint | null;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
  inset: boolean;
}

/** A computed `box-shadow` (`rgba(0, 0, 0, 0.5) 0px 4px 6px -1px, ...`); `[]` for `none` */
export function parseBoxShadows(css: string): BoxShadow[] {
  if (!css || css === 'none') return [];
  return splitTopLevel(css).map(shadow => {
    const inset = /\binset\b/.test(shadow);
    const rest = shadow.replace(/\binset\b/, '').trim();
    // The computed value puts the colour first; accept it last as well
    const [color, lengths] = /^((?:rgba?|color)\(|#|[a-z])/i.test(rest)
      ? splitColor(rest)
      : (() => {
          const m = /^(.*?)\s+((?:rgba?|color)\([^)]*\)|#[0-9a-f]+|[a-z]+)$/i.exec(rest);
          return m ? [m[2], m[1]] : ['', rest];
        })();
    const [offsetX = 0, offsetY = 0, blur = 0, spread = 0] = lengths
      .split(/\s+/)
      .filter(Boolean)
      .map(v => parseFloat(v) || 0);
    return { paint: toPaint(color), offsetX, offsetY, blur, spread, inset };
  });
}

/**
 * Whether an inset shadow is a ring just inside the box's edge, as a border is (a junction's dot):
 * no offset and no blur, only a spread
 */
export function isInsetRing({ inset, paint, offsetX, offsetY, blur, spread }: BoxShadow): boolean {
  return inset && paint !== null && offsetX === 0 && offsetY === 0 && blur === 0 && spread > 0;
}

/**
 * The checkerboard of a computed `repeating-conic-gradient(c1 0%, c1 25%, c2 25%, c2 50%)`
 * (`styles/mixins/_background.scss`): `c1` fills the top-right and bottom-left quarters, the
 * background colour (`c2`) the others. Defaults to the mixin's `#fff`/`#ddd`.
 */
export function checkerboardImage(
  backgroundImage: string,
  backgroundSize: string
): CheckerboardImage {
  const colors = [...backgroundImage.matchAll(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/gi)]
    .map(m => parseCssColor(m[0])?.color)
    .filter((c): c is string => !!c);
  const size = parseFloat(backgroundSize) || 8;
  const quarter = colors[0] ?? '#ffffff';
  const other = colors.find(c => c !== quarter) ?? '#dddddd';
  return { type: 'checkerboard', size, colors: [other, quarter] };
}
