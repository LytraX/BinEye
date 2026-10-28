import { parseCssColor } from './css-color';
import type { DrawingContext } from './draw-context';

// --- Path segment types ---

type PathSegment =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | { type: 'Q'; cpx: number; cpy: number; x: number; y: number }
  | { type: 'Z' }
  | { type: 'circle'; cx: number; cy: number; r: number }
  | {
      type: 'roundRect';
      x: number;
      y: number;
      w: number;
      h: number;
      radii: number;
    };

// --- State snapshot ---

interface StateSnapshot {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  transform: DOMMatrix;
}

// --- Font parsing ---

const FONT_REGEX =
  /^((?:italic|oblique)\s+)?(?:(bold|[1-9]00)\s+)?(\d+(?:\.\d+)?)(px|pt|em|rem)\s+(.+)$/i;

function parseFont(font: string): {
  fontStyle: string;
  fontWeight: string;
  fontSize: string;
  fontFamily: string;
} {
  const match = font.match(FONT_REGEX);
  if (!match) {
    return {
      fontStyle: 'normal',
      fontWeight: 'normal',
      fontSize: '10px',
      fontFamily: 'sans-serif',
    };
  }
  return {
    fontStyle: match[1]?.trim() || 'normal',
    fontWeight: match[2] || 'normal',
    fontSize: `${match[3]}${match[4]}`,
    fontFamily: match[5],
  };
}

// --- SVG attribute helpers ---

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function textAnchorFromAlign(align: CanvasTextAlign): string {
  switch (align) {
    case 'left':
    case 'start':
      return 'start';
    case 'right':
    case 'end':
      return 'end';
    case 'center':
      return 'middle';
    default:
      return 'start';
  }
}

/** A number rounded to `decimals`, without `-0` */
function fmt(n: number, decimals = 2): string {
  const f = 10 ** decimals;
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? '0' : String(v);
}

function matrixToString(m: DOMMatrix): string {
  return `matrix(${[m.a, m.b, m.c, m.d].map(v => fmt(v, 4)).join(',')},${fmt(m.e)},${fmt(m.f)})`;
}

/**
 * `fill`/`stroke` attributes of a canvas style: `#rrggbb` plus `*-opacity` below 1, since
 * Inkscape draws `rgba()` paints black. A colour it can't read is written as given.
 */
function paintAttrs(name: 'fill' | 'stroke', style: string): string {
  const color = parseCssColor(style);
  if (!color) return `${name}="${escapeXml(style)}"`;
  return color.opacity < 1
    ? `${name}="${color.color}" ${name}-opacity="${fmt(color.opacity)}"`
    : `${name}="${color.color}"`;
}

function isIdentityMatrix(m: DOMMatrix): boolean {
  return m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0;
}

// Build an SVG path `d` from path segments (excluding circle and roundRect which are handled separately)
function buildPathD(segments: PathSegment[]): string {
  const parts: string[] = [];
  for (const seg of segments) {
    switch (seg.type) {
      case 'M':
        parts.push(`M${fmt(seg.x)} ${fmt(seg.y)}`);
        break;
      case 'L':
        parts.push(`L${fmt(seg.x)} ${fmt(seg.y)}`);
        break;
      case 'Q':
        parts.push(`Q${fmt(seg.cpx)} ${fmt(seg.cpy)} ${fmt(seg.x)} ${fmt(seg.y)}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
      // circle and roundRect are handled by emitting dedicated elements
    }
  }
  return parts.join(' ');
}

// Build rounded rect path segments (same logic as drawRoundedRect in canvas.ts)
function roundRectPathSegments(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): PathSegment[] {
  const rr = Math.min(r, w / 2, h / 2);
  return [
    { type: 'M', x: x + rr, y },
    { type: 'L', x: x + w - rr, y },
    { type: 'Q', cpx: x + w, cpy: y, x: x + w, y: y + rr },
    { type: 'L', x: x + w, y: y + h - rr },
    { type: 'Q', cpx: x + w, cpy: y + h, x: x + w - rr, y: y + h },
    { type: 'L', x: x + rr, y: y + h },
    { type: 'Q', cpx: x, cpy: y + h, x, y: y + h - rr },
    { type: 'L', x, y: y + rr },
    { type: 'Q', cpx: x, cpy: y, x: x + rr, y },
    { type: 'Z' },
  ];
}

// --- SvgContext2D ---

export interface SvgContext2DOptions {
  /** Prefix of the ids it writes (clip paths), so several contexts can share one document */
  idPrefix?: string;
}

/**
 * An implementation of DrawingContext that builds SVG elements as strings.
 * Used for export only — never on the hot rendering path.
 * Numbers are rounded to 2 decimals; colours are `#rrggbb` plus an opacity; text is placed on its
 * alphabetic baseline (measured), so it doesn't depend on `dominant-baseline` support.
 */
export class SvgContext2D implements DrawingContext {
  constructor(private readonly _options: SvgContext2DOptions = {}) {}

  // Accumulated SVG elements
  private _elements: string[] = [];

  // Whether a blend mode was used: the content then needs its own isolated group
  private _blended = false;

  // State
  private _stateStack: StateSnapshot[] = [];

  // Current path
  private _path: PathSegment[] = [];

  // Transform
  private _transform: DOMMatrix = new DOMMatrix();

  // Lazy hidden canvas for measureText
  private _measureCanvas: HTMLCanvasElement | null = null;
  private _measureCtx: CanvasRenderingContext2D | null = null;

  // Unique ID counter for clipPaths/filters
  private _idCounter = 0;

  // Style properties (mutable, matches Canvas2D behavior)
  fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  strokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  lineWidth = 1;
  font = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  globalAlpha = 1;
  globalCompositeOperation: GlobalCompositeOperation = 'source-over';

  private _nextId(): string {
    return `${this._options.idPrefix ?? 'svgctx-'}${++this._idCounter}`;
  }

  private _getTransformAttr(): string {
    if (isIdentityMatrix(this._transform)) return '';
    return ` transform="${matrixToString(this._transform)}"`;
  }

  private _getOpacityAttr(): string {
    if (this.globalAlpha >= 1) return '';
    return ` opacity="${fmt(this.globalAlpha)}"`;
  }

  private _getBlendAttr(): string {
    if (this.globalCompositeOperation === 'lighter') {
      // `lighter` adds; screen gives the same for the colour circle's separate channels
      this._blended = true;
      return ` style="mix-blend-mode:screen"`;
    }
    return '';
  }

  private _fillStyleStr(): string {
    return typeof this.fillStyle === 'string' ? this.fillStyle : '#000000';
  }

  private _strokeStyleStr(): string {
    return typeof this.strokeStyle === 'string' ? this.strokeStyle : '#000000';
  }

  private _fillAttrs(): string {
    return paintAttrs('fill', this._fillStyleStr());
  }

  private _strokeAttrs(): string {
    return `fill="none" ${paintAttrs('stroke', this._strokeStyleStr())} stroke-width="${fmt(this.lineWidth)}"`;
  }

  // Emit a fill element from the current path
  private _emitFill(): void {
    if (this._path.length === 0) return;

    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const blend = this._getBlendAttr();

    // Check if path is a single full circle
    if (this._path.length === 1 && this._path[0].type === 'circle') {
      const c = this._path[0];
      this._elements.push(
        `<circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`
      );
      return;
    }

    // Check if path is a single roundRect
    if (this._path.length === 1 && this._path[0].type === 'roundRect') {
      const rr = this._path[0];
      // Expand to path segments for consistent rendering
      const segments = roundRectPathSegments(rr.x, rr.y, rr.w, rr.h, rr.radii);
      const d = buildPathD(segments);
      this._elements.push(`<path d="${d}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`);
      return;
    }

    const d = buildPathD(this._path);
    if (d) {
      this._elements.push(`<path d="${d}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`);
    }
  }

  // Emit a stroke element from the current path
  private _emitStroke(): void {
    if (this._path.length === 0) return;

    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const blend = this._getBlendAttr();

    // Single circle
    if (this._path.length === 1 && this._path[0].type === 'circle') {
      const c = this._path[0];
      this._elements.push(
        `<circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`
      );
      return;
    }

    // Single roundRect
    if (this._path.length === 1 && this._path[0].type === 'roundRect') {
      const rr = this._path[0];
      const segments = roundRectPathSegments(rr.x, rr.y, rr.w, rr.h, rr.radii);
      const d = buildPathD(segments);
      this._elements.push(`<path d="${d}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`);
      return;
    }

    const d = buildPathD(this._path);
    if (d) {
      this._elements.push(`<path d="${d}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`);
    }
  }

  // --- DrawingContext implementation ---

  clearRect(_x: number, _y: number, _w: number, _h: number): void {
    // No-op for SVG — the canvas starts blank
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    // Handle destination-out: this is used by color-circle to reduce alpha
    if (this.globalCompositeOperation === 'destination-out') {
      // Parse the fill alpha from fillStyle to compute effective opacity
      const fillStr = this._fillStyleStr();
      const rgbaMatch = fillStr.match(/rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*([\d.]+)\s*)?\)/);
      if (rgbaMatch) {
        const fillAlpha = rgbaMatch[1] !== undefined ? parseFloat(rgbaMatch[1]) : 1;
        // destination-out with alpha X removes X fraction of existing content
        // Equivalent to wrapping existing content in opacity = 1 - X
        const opacity = 1 - fillAlpha;
        if (opacity < 1) {
          // Wrap all existing elements in a group with reduced opacity
          const wrapped = this._elements.join('\n');
          this._elements = [`<g opacity="${fmt(opacity)}">\n${wrapped}\n</g>`];
        }
      }
      return;
    }

    // Handle destination-in: used by color-circle for circular masking
    if (this.globalCompositeOperation === 'destination-in') {
      // The fillRect covers the whole area — not useful as clip. Skip.
      return;
    }

    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const blend = this._getBlendAttr();
    this._elements.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`
    );
  }

  beginPath(): void {
    this._path = [];
  }

  moveTo(x: number, y: number): void {
    this._path.push({ type: 'M', x, y });
  }

  lineTo(x: number, y: number): void {
    this._path.push({ type: 'L', x, y });
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this._path.push({ type: 'Q', cpx, cpy, x, y });
  }

  closePath(): void {
    this._path.push({ type: 'Z' });
  }

  roundRect(x: number, y: number, w: number, h: number, radii?: number | number[]): void {
    const r = typeof radii === 'number' ? radii : Array.isArray(radii) ? (radii[0] ?? 0) : 0;
    this._path.push({ type: 'roundRect', x, y, w, h, radii: r });
  }

  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    _counterclockwise?: boolean
  ): void {
    // All arc calls in the codebase are full circles (0 to 2π)
    const isFullCircle = Math.abs(endAngle - startAngle) >= Math.PI * 2 - 0.001;

    if (isFullCircle) {
      this._path.push({ type: 'circle', cx: x, cy: y, r: radius });
    } else {
      // Partial arc — convert to SVG arc path command
      const x1 = x + radius * Math.cos(startAngle);
      const y1 = y + radius * Math.sin(startAngle);
      const x2 = x + radius * Math.cos(endAngle);
      const y2 = y + radius * Math.sin(endAngle);
      const largeArc = Math.abs(endAngle - startAngle) > Math.PI ? 1 : 0;
      const sweep = _counterclockwise ? 0 : 1;

      this._path.push({ type: 'M', x: x1, y: y1 });
      // Encode as a line-to with arc data — we'll handle this in buildPathD
      // Actually, SVG arcs need special handling. For now, approximate.
      this._path.push({
        type: 'L',
        x: x2,
        y: y2,
      });
      // TODO: Proper SVG arc if partial arcs are ever needed
      void largeArc;
      void sweep;
    }
  }

  fill(): void {
    // Handle destination-in: wrap all prior content in a clipPath using current path
    if (this.globalCompositeOperation === 'destination-in') {
      if (this._path.length > 0) {
        const clipId = this._nextId();

        // Build clip shape
        let clipContent: string;
        if (this._path.length === 1 && this._path[0].type === 'circle') {
          const c = this._path[0];
          clipContent = `<circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}"/>`;
        } else {
          const d = buildPathD(this._path);
          clipContent = `<path d="${d}"/>`;
        }

        // Wrap all existing elements in the clipPath
        const wrapped = this._elements.join('\n');
        this._elements = [
          `<defs><clipPath id="${clipId}">${clipContent}</clipPath></defs>`,
          `<g clip-path="url(#${clipId})">\n${wrapped}\n</g>`,
        ];
      }
      return;
    }

    this._emitFill();
  }

  stroke(): void {
    this._emitStroke();
  }

  fillText(text: string, x: number, y: number): void {
    const parsed = parseFont(this.font);
    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const anchor = textAnchorFromAlign(this.textAlign);

    const attrs = [
      `x="${fmt(x)}"`,
      `y="${fmt(y + this._alphabeticOffset(text))}"`,
      this._fillAttrs(),
      `font-size="${parsed.fontSize}"`,
      `font-family="${escapeXml(parsed.fontFamily)}"`,
    ];

    if (parsed.fontWeight !== 'normal') attrs.push(`font-weight="${parsed.fontWeight}"`);
    if (parsed.fontStyle !== 'normal') attrs.push(`font-style="${parsed.fontStyle}"`);
    if (anchor !== 'start') attrs.push(`text-anchor="${anchor}"`);
    if (opacity) attrs.push(opacity.trim());
    if (transform) attrs.push(transform.trim());

    this._elements.push(`<text ${attrs.join(' ')}>${escapeXml(text)}</text>`);
  }

  measureText(text: string): TextMetrics {
    if (!this._measureCanvas) {
      this._measureCanvas = document.createElement('canvas');
      this._measureCtx = this._measureCanvas.getContext('2d');
    }
    if (!this._measureCtx) {
      throw new Error('SvgContext2D: 2D canvas context unavailable for measureText');
    }
    this._measureCtx.font = this.font;
    this._measureCtx.textBaseline = this.textBaseline;
    return this._measureCtx.measureText(text);
  }

  /** How far below `textBaseline`'s line the alphabetic baseline is, in the canvas's font */
  private _alphabeticOffset(text: string): number {
    if (this.textBaseline === 'alphabetic') return 0;
    // `alphabeticBaseline` is the distance from the textBaseline line to the alphabetic baseline,
    // positive going up (as `fontBoundingBoxAscent`)
    return -this.measureText(text).alphabeticBaseline;
  }

  save(): void {
    this._stateStack.push({
      fillStyle: this._fillStyleStr(),
      strokeStyle: this._strokeStyleStr(),
      lineWidth: this.lineWidth,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      globalAlpha: this.globalAlpha,
      globalCompositeOperation: this.globalCompositeOperation,
      transform: DOMMatrix.fromMatrix(this._transform),
    });
  }

  restore(): void {
    const state = this._stateStack.pop();
    if (state) {
      this.fillStyle = state.fillStyle;
      this.strokeStyle = state.strokeStyle;
      this.lineWidth = state.lineWidth;
      this.font = state.font;
      this.textAlign = state.textAlign;
      this.textBaseline = state.textBaseline;
      this.globalAlpha = state.globalAlpha;
      this.globalCompositeOperation = state.globalCompositeOperation;
      this._transform = state.transform;
    }
  }

  translate(x: number, y: number): void {
    this._transform = this._transform.translate(x, y);
  }

  rotate(angle: number): void {
    this._transform = this._transform.rotate((angle * 180) / Math.PI);
  }

  scale(x: number, y: number): void {
    this._transform = this._transform.scale(x, y);
  }

  setTransform(transform?: DOMMatrix2DInit): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setTransform(a?: number | DOMMatrix2DInit, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    this._transform =
      typeof a === 'number' ? new DOMMatrix([a, b, c, d, e, f]) : DOMMatrix.fromMatrix(a ?? {});
  }

  // --- Public API ---

  /**
   * Returns the accumulated SVG content as a string (no <svg> root wrapper).
   * The caller wraps this in an <svg> element with appropriate viewBox/dimensions.
   */
  toSvgContent(): string {
    const content = this._elements.join('\n');
    // Blending stays inside the content, as on a canvas (not with what is drawn under it)
    return this._blended ? `<g style="isolation:isolate">\n${content}\n</g>` : content;
  }

  /** Clears all accumulated elements and resets state. */
  reset(): void {
    this._elements = [];
    this._blended = false;
    this._stateStack = [];
    this._path = [];
    this._transform = new DOMMatrix();
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
    this._idCounter = 0;
  }
}
