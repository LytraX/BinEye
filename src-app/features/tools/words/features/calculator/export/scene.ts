/**
 * The export scene: what a calculator sheet export draws, as plain data in world coordinates.
 * `measure-scene.ts` reads it from the shown sheet's DOM; `render-svg.ts` writes it as SVG. See
 * docs/en/architecture/sheets/calculator/EXPORT.md.
 */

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
}

/** An element's background and border */
export interface BoxPrimitive {
  type: 'box';
  rect: SceneRect;
  /** Outer corner radii in px: top-left, top-right, bottom-right, bottom-left */
  radius: [number, number, number, number];
  fill: Paint | null;
  /** A border of the same width and colour on every side */
  border: { width: number; paint: Paint } | null;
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
}

/** An inline `<svg>` (icons): its content, scaled into `rect` */
export interface IconPrimitive {
  type: 'icon';
  rect: SceneRect;
  viewBox: string;
  /** The icon's children as SVG markup, `currentColor` resolved */
  content: string;
  fill: Paint | null;
  stroke: Paint | null;
}

/** A bitmap (a canvas without a vector drawer) */
export interface ImagePrimitive {
  type: 'image';
  rect: SceneRect;
  /** `data:image/png;base64,...` */
  href: string;
}

export type ScenePrimitive = BoxPrimitive | TextPrimitive | IconPrimitive | ImagePrimitive;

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
  /** The exported area: the node rects plus the margin */
  bounds: SceneRect;
  background: Paint;
  lines: SceneLine[];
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

const hex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');

/**
 * A computed CSS colour as a paint: `rgb()`/`rgba()` (what `getComputedStyle` returns) or
 * `#rgb`/`#rrggbb`/`#rrggbbaa`. `null` for `transparent`, a zero alpha, or a colour it can't read.
 */
export function toPaint(css: string | null | undefined): Paint | null {
  if (!css) return null;
  const value = css.trim().toLowerCase();
  if (value === '' || value === 'transparent' || value === 'none') return null;

  let r: number;
  let g: number;
  let b: number;
  let a = 1;

  const rgb = /^rgba?\(([^)]+)\)$/.exec(value);
  if (rgb) {
    // rgb(1, 2, 3), rgba(1, 2, 3, 0.5), rgb(1 2 3 / 50%)
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    [r, g, b] = parts.slice(0, 3).map(Number);
    if (parts[3] !== undefined) {
      a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : Number(parts[3]);
    }
  } else if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
    const h =
      value.length === 4
        ? value
            .slice(1)
            .split('')
            .map(c => c + c)
            .join('')
        : value.slice(1);
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else {
    return null;
  }

  if ([r, g, b, a].some(Number.isNaN) || a <= 0) return null;
  return { color: `#${hex2(r)}${hex2(g)}${hex2(b)}`, opacity: Math.min(1, a) };
}
