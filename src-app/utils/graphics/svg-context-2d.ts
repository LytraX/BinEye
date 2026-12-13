import { parseCssColor } from './css-color';
import type { DrawingContext } from './draw-context';
import { isSvgPicture, pictureUrl, svgPictureUrl } from './picture-url';
import { xmlText } from './xml-text';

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
    }
  | { type: 'rect'; x: number; y: number; w: number; h: number };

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
  imageSmoothingEnabled: boolean;
  clip: string | null;
}

// --- Text runs ---

/** A piece of text as `fillText` got it */
interface TextPiece {
  text: string;
  x: number;
  width: number;
}

/** Consecutive pieces of one look on one line, written as one `<text>` */
interface TextRun {
  /** Everything but the text and its x */
  attrs: string;
  y: number;
  size: number;
  pieces: TextPiece[];
  /** The pieces meet as the font spaces them, with whole spaces between some */
  flows: boolean;
  /** The text so far, when it flows */
  text: string;
  end: number;
}

/**
 * Letters that change with their neighbours: the ones written right to left, the marks and vowel
 * signs that go on the letter before them, joiners, Hangul's parts, skin tones. A canvas draws each
 * piece where it's told; in one `<text>` they would be reordered or joined to their neighbours, so
 * a piece with any has a `<text>` of its own.
 */
const SHAPED =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]|[\p{M}\p{Emoji_Modifier}\u1160-\u11ff]|\u200c|\u200d/u;

/** How far a piece may be from where the text would put it, in px */
const FLOW_TOLERANCE = 0.06;

// --- Filled rects ---

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rects of one look drawn one after the other, not over each other, in lines going down */
interface RectGroup {
  look: string;
  rects: Rect[];
  /** Where the lines above the last one end */
  above: number;
  /** Where the last line ends */
  bottom: number;
}

/** How near two edges are one, in px */
const RECT_TOLERANCE = 0.005;

/** Rects of one width that sit on each other, in lines going down, as one */
function stacked(rects: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  const ending = new Map<string, Rect>();
  const key = ({ x, w }: Rect, y: number) => [x, w, y].map(v => fmt(v)).join(' ');
  for (const rect of rects) {
    const above = ending.get(key(rect, rect.y));
    if (above) above.h = rect.y + rect.h - above.y;
    else out.push(rect);
    ending.set(key(rect, rect.y + rect.h), above ?? rect);
  }
  return out;
}

function rectMarkup(rects: readonly Rect[], look: string): string {
  if (rects.length === 1) {
    const [{ x, y, w, h }] = rects;
    return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${look}/>`;
  }
  const d = rects.map(
    ({ x, y, w, h }) => `M${fmt(x)} ${fmt(y)} H${fmt(x + w)} V${fmt(y + h)} H${fmt(x)} Z`
  );
  return `<path d="${d.join(' ')}" ${look}/>`;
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
  return xmlText(s)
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
      case 'rect': {
        const [x, y, x2, y2] = [seg.x, seg.y, seg.x + seg.w, seg.y + seg.h].map(v => fmt(v));
        parts.push(`M${x} ${y} L${x2} ${y} L${x2} ${y2} L${x} ${y2} Z`);
        break;
      }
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

/** A picture's own size in px */
function pictureSize(image: CanvasImageSource): { width: number; height: number } {
  if (image instanceof HTMLImageElement) {
    return { width: image.naturalWidth, height: image.naturalHeight };
  }
  const { width, height } = image as { width: number; height: number };
  return { width, height };
}

// --- SvgContext2D ---

export interface SvgContext2DOptions {
  /** Prefix of the ids it writes (clip paths), so several contexts can share one document */
  idPrefix?: string;
  /**
   * Join the texts of a line that have one look into one `<text>`, each piece staying where it was
   * drawn: for a view that draws character by character. Text then comes after what is painted
   * beside it, never after what is painted over it.
   */
  textRuns?: boolean;
  /** The size of the drawing: an SVG's picture is written as far as it shows */
  size?: { width: number; height: number };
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
  imageSmoothingEnabled = true;
  imageSmoothingQuality: ImageSmoothingQuality = 'low';

  // The clip in effect (its id), and the one the open group has
  private _clip: string | null = null;
  private _openClip: string | null = null;

  // Text not written yet (`textRuns`)
  private _runs: TextRun[] = [];
  // The last filled rects, not written yet
  private _group: RectGroup | null = null;

  /** Add an element, in a group of its clip with the ones before it */
  private _add(markup: string): void {
    this._openGroup();
    this._elements.push(markup);
  }

  private _openGroup(): void {
    this._writeRects();
    if (this._clip !== this._openClip) {
      this._closeClip();
      if (this._clip) this._elements.push(`<g clip-path="url(#${this._clip})">`);
      this._openClip = this._clip;
    }
  }

  private _closeClip(): void {
    this._writeRects();
    if (this._openClip) this._elements.push('</g>');
    this._openClip = null;
  }

  /** Write the text runs, or those a painted area (in the transform in effect) covers */
  private _flushText(area?: { x: number; y: number; w: number; h: number }): void {
    if (this._runs.length === 0) return;
    const covered = (run: TextRun) =>
      !area ||
      (area.x < run.end &&
        area.x + area.w > run.pieces[0].x &&
        area.y < run.y + run.size / 2 &&
        area.y + area.h > run.y - run.size);
    const runs = this._runs.filter(covered);
    this._runs = this._runs.filter(run => !covered(run));
    for (const run of runs) this._emitRun(run);
  }

  private _emitRun({ attrs, pieces, flows, text }: TextRun): void {
    const x = flows ? fmt(pieces[0].x) : pieces.map(piece => fmt(piece.x)).join(' ');
    const content = flows ? text : pieces.map(piece => piece.text).join('');
    const space = /^\s|\s$|\s\s/.test(content) ? ' xml:space="preserve"' : '';
    this._add(`<text x="${x}" ${attrs}${space}>${escapeXml(content)}</text>`);
  }

  /**
   * Put a piece of text on the end of a run of its look and line: where the run's font would put it
   * (over whole spaces too), or, single characters, each at its own x. False when it starts a run.
   */
  private _joinText(piece: TextPiece, attrs: string): boolean {
    if (SHAPED.test(piece.text)) return false;
    const single = piece.text.length === 1;
    for (const run of this._runs) {
      if (run.attrs !== attrs || SHAPED.test(run.text)) continue;
      const gap = piece.x - run.end;
      if (gap < -FLOW_TOLERANCE) continue;
      const space = this.measureText(' ').width;
      const spaces = Math.round(gap / space);
      if (run.flows && Math.abs(gap - spaces * space) <= FLOW_TOLERANCE) {
        run.text += ' '.repeat(spaces) + piece.text;
      } else if (single && run.pieces.every(p => p.text.length === 1) && gap < run.size) {
        run.flows = false;
      } else {
        continue;
      }
      run.pieces.push(piece);
      run.end = piece.x + piece.width;
      return true;
    }
    return false;
  }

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
    this._flushText();

    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const blend = this._getBlendAttr();

    // Check if path is a single full circle
    if (this._path.length === 1 && this._path[0].type === 'circle') {
      const c = this._path[0];
      this._add(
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
      this._add(`<path d="${d}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`);
      return;
    }

    const d = buildPathD(this._path);
    if (d) {
      this._add(`<path d="${d}" ${this._fillAttrs()}${opacity}${blend}${transform}/>`);
    }
  }

  // Emit a stroke element from the current path
  private _emitStroke(): void {
    if (this._path.length === 0) return;
    this._flushText();

    const transform = this._getTransformAttr();
    const opacity = this._getOpacityAttr();
    const blend = this._getBlendAttr();

    // Single circle
    if (this._path.length === 1 && this._path[0].type === 'circle') {
      const c = this._path[0];
      this._add(
        `<circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`
      );
      return;
    }

    // Single roundRect
    if (this._path.length === 1 && this._path[0].type === 'roundRect') {
      const rr = this._path[0];
      const segments = roundRectPathSegments(rr.x, rr.y, rr.w, rr.h, rr.radii);
      const d = buildPathD(segments);
      this._add(`<path d="${d}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`);
      return;
    }

    const d = buildPathD(this._path);
    if (d) {
      this._add(`<path d="${d}" ${this._strokeAttrs()}${opacity}${blend}${transform}/>`);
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
      this._flushText();
      this._closeClip();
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
    this._flushText({ x, y, w, h });
    this._addRect({ x, y, w, h }, `${this._fillAttrs()}${opacity}${blend}${transform}`);
  }

  /**
   * Add a filled rect. Rects of one look drawn one after the other, left to right in lines going
   * down (a chart's bars, a run of marked cells, the block characters of a text), are one shape:
   * apart, a viewer that draws them between whole pixels shows what is under them through the seams.
   */
  private _addRect(rect: Rect, look: string): void {
    const { x, y, w, h } = rect;
    const group = this._group;
    const last = group?.rects[group.rects.length - 1];
    if (group && last && group.look === look && this._clip === this._openClip && w > 0 && h > 0) {
      const right = last.x + last.w;
      if (x > right - RECT_TOLERANCE && y > group.above - RECT_TOLERANCE) {
        if (x < right + RECT_TOLERANCE && last.y === y && last.h === h) last.w = x + w - last.x;
        else group.rects.push({ ...rect });
        group.bottom = Math.max(group.bottom, y + h);
        return;
      }
      if (y > group.bottom - RECT_TOLERANCE) {
        group.rects.push({ ...rect });
        group.above = group.bottom;
        group.bottom = y + h;
        return;
      }
    }
    this._openGroup();
    this._group = { look, rects: [{ ...rect }], above: -Infinity, bottom: y + h };
  }

  private _writeRects(): void {
    if (!this._group) return;
    const { rects, look } = this._group;
    this._group = null;
    this._elements.push(rectMarkup(stacked(rects), look));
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

  rect(x: number, y: number, w: number, h: number): void {
    this._path.push({ type: 'rect', x, y, w, h });
  }

  /** Cut what is drawn from here on at the path, until `restore` */
  clip(): void {
    this._flushText();
    const id = this._nextId();
    const within = this._clip ? ` clip-path="url(#${this._clip})"` : '';
    const transform = this._getTransformAttr();
    this._closeClip();
    this._elements.push(
      `<clipPath id="${id}"${within}><path d="${buildPathD(this._path)}"${transform}/></clipPath>`
    );
    this._clip = id;
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    const path = this._path;
    this._path = [{ type: 'rect', x, y, w, h }];
    this._emitStroke();
    this._path = path;
  }

  /** A picture at its own pixels, whatever size it's drawn at; an SVG at that size, smooth */
  drawImage(image: CanvasImageSource, ...place: number[]): void {
    this._flushText();
    if (place.length === 8) throw new Error("SvgContext2D: drawImage can't cut its picture");
    const size = pictureSize(image);
    const [x, y, w = size.width, h = size.height] = place;
    const svg = isSvgPicture(image);
    const part = svg ? this._shownPart({ x, y, w, h }) : { x, y, w, h };
    if (part.w <= 0 || part.h <= 0) return;
    const href = svg
      ? svgPictureUrl(
          image,
          { width: w, height: h },
          { x: part.x - x, y: part.y - y, width: part.w, height: part.h }
        )
      : pictureUrl(image, size);
    if (!href) throw new Error("SvgContext2D: the picture can't be read");
    const smooth = svg || this.imageSmoothingEnabled;
    const style = smooth ? '' : ' style="image-rendering:pixelated"';
    this._add(
      `<image x="${fmt(part.x)}" y="${fmt(part.y)}" width="${fmt(part.w)}" height="${fmt(part.h)}"` +
        ` preserveAspectRatio="none"${style}${this._getOpacityAttr()}${this._getTransformAttr()}` +
        ` href="${href}"/>`
    );
  }

  /** The part of a rect inside the drawing, when its size is known */
  private _shownPart(rect: Rect): Rect {
    const { size } = this._options;
    if (!size || !isIdentityMatrix(this._transform)) return rect;
    const [x, y] = [Math.max(0, rect.x), Math.max(0, rect.y)];
    return {
      x,
      y,
      w: Math.min(size.width, rect.x + rect.w) - x,
      h: Math.min(size.height, rect.y + rect.h) - y,
    };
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
        this._flushText();
        this._closeClip();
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

    const look = attrs.join(' ');
    if (!this._options.textRuns || anchor !== 'start') {
      this._add(`<text x="${fmt(x)}" ${look}>${escapeXml(text)}</text>`);
      return;
    }
    // Spaces show nothing: the next letters of the line write the gap
    if (/^ *$/.test(text)) return;
    const { width } = this.measureText(text);
    if (this._joinText({ text, x, width }, look)) return;
    this._runs.push({
      attrs: look,
      y,
      size: parseFloat(parsed.fontSize),
      pieces: [{ text, x, width }],
      flows: true,
      text,
      end: x + width,
    });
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
      imageSmoothingEnabled: this.imageSmoothingEnabled,
      clip: this._clip,
    });
  }

  restore(): void {
    const state = this._stateStack.pop();
    if (state) {
      this._flushText();
      this.imageSmoothingEnabled = state.imageSmoothingEnabled;
      this._clip = state.clip;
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
    this._flushText();
    this._transform = this._transform.translate(x, y);
  }

  rotate(angle: number): void {
    this._flushText();
    this._transform = this._transform.rotate((angle * 180) / Math.PI);
  }

  scale(x: number, y: number): void {
    this._flushText();
    this._transform = this._transform.scale(x, y);
  }

  setTransform(transform?: DOMMatrix2DInit): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setTransform(a?: number | DOMMatrix2DInit, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    this._flushText();
    this._transform =
      typeof a === 'number' ? new DOMMatrix([a, b, c, d, e, f]) : DOMMatrix.fromMatrix(a ?? {});
  }

  // --- Public API ---

  /**
   * Returns the accumulated SVG content as a string (no <svg> root wrapper).
   * The caller wraps this in an <svg> element with appropriate viewBox/dimensions.
   */
  toSvgContent(): string {
    this._flushText();
    this._closeClip();
    const content = this._elements.join('\n');
    // Blending stays inside the content, as on a canvas (not with what is drawn under it)
    return this._blended ? `<g style="isolation:isolate">\n${content}\n</g>` : content;
  }

  /** Clears all accumulated elements and resets state. */
  reset(): void {
    this._elements = [];
    this._runs = [];
    this._group = null;
    this._clip = null;
    this._openClip = null;
    this.imageSmoothingEnabled = true;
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
