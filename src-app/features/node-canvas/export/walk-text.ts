/**
 * The export walker's text: a text node line by line where the screen wraps it, the part the boxes
 * around it show, an ellipsis, decorations, and the text of inputs and text areas, whose lines the
 * DOM doesn't give.
 */
import { measureCharWidthRatio } from '@ui/controls/compact-number/shared/number-font';
import { cssPx } from '@utils/graphics/css-px';
import {
  anchorX,
  textAnchor,
  toPaint,
  type Paint,
  type SceneFont,
  type SceneRect,
  type TextPrimitive,
} from './scene';
import {
  cutAway,
  emit,
  emitStroke,
  inside,
  isEmpty,
  opacityOf,
  walkClipped,
  warnUnsupported,
  type Decoration,
  type WalkContext,
} from './walk-context';

// --- Fonts ---

interface FontMetrics {
  ascent: number;
  descent: number;
}

let metricsContext: CanvasRenderingContext2D | null = null;
const metricsCache = new Map<string, FontMetrics>();

const cssFont = (font: SceneFont) => `${font.style} ${font.weight} ${font.size}px ${font.family}`;

function measureContext(font: SceneFont): CanvasRenderingContext2D | null {
  metricsContext ??= document.createElement('canvas').getContext('2d');
  if (metricsContext) metricsContext.font = cssFont(font);
  return metricsContext;
}

/** The font's ascent and descent in CSS px (the first available family of the stack) */
export function fontMetrics(font: SceneFont): FontMetrics {
  const key = cssFont(font);
  let metrics = metricsCache.get(key);
  if (!metrics) {
    metrics = { ascent: font.size * 0.8, descent: font.size * 0.2 };
    const context = measureContext(font);
    if (context) {
      const m = context.measureText('Hg');
      metrics = { ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
    }
    metricsCache.set(key, metrics);
  }
  return metrics;
}

/** What the page may draw `monospace` with where a picture doesn't */
const PAGE_MONOSPACE = 'Menlo';

/**
 * The element's font stack, with the page's own `monospace` by its name where a canvas and a
 * picture have another for it: WebKit on macOS gives the page Menlo, and them Courier
 */
function pageFamily(family: string): string {
  if (!/^monospace\b/.test(family)) return family;
  const page = measureCharWidthRatio('monospace', '400');
  const context = measureContext({ family: 'monospace', size: 100, weight: 400, style: 'normal' });
  if (page === undefined || !context) return family;
  const isSame = (other: number | undefined) =>
    other !== undefined && Math.abs(other - page) < 0.0005;
  if (isSame(context.measureText('0').width / 100)) return family;
  return isSame(measureCharWidthRatio(PAGE_MONOSPACE, '400'))
    ? `${PAGE_MONOSPACE}, ${family}`
    : family;
}

/** How a text is written: what its element's style says */
export interface TextStyle {
  font: SceneFont;
  letterSpacing: number;
  wordSpacing: number;
  transform: string;
}

const spacing = (value: string) => (value === 'normal' ? 0 : parseFloat(value) || 0);

export function textStyle(cs: CSSStyleDeclaration): TextStyle {
  return {
    font: {
      family: pageFamily(cs.fontFamily),
      size: parseFloat(cs.fontSize) || 16,
      weight: parseInt(cs.fontWeight, 10) || 400,
      style: cs.fontStyle === 'normal' ? 'normal' : 'italic',
      ...(/\btabular-nums\b/.test(cs.fontVariantNumeric ?? '') ? { tabular: true } : {}),
    },
    letterSpacing: spacing(cs.letterSpacing),
    wordSpacing: spacing(cs.wordSpacing || 'normal'),
    transform: cs.textTransform,
  };
}

/** A text's width as laid out, in px */
export function textWidth(text: string, { font, letterSpacing, wordSpacing }: TextStyle): number {
  const context = measureContext(font);
  const width = context ? context.measureText(text).width : text.length * font.size * 0.6;
  const spaces = wordSpacing ? text.split(' ').length - 1 : 0;
  return width + letterSpacing * [...text].length + wordSpacing * spaces;
}

export function applyTextTransform(text: string, transform: string): string {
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
export function baseline(top: number, height: number, font: SceneFont): number {
  const { ascent, descent } = fontMetrics(font);
  return top + (height - (ascent + descent)) / 2 + ascent;
}

// --- Emitting a line ---

/**
 * What a line's letters cover: their ink, which a box lower than the font's own height doesn't cut.
 * Only worked out when the line's rect reaches past a box.
 */
function inkExtent(text: string, rect: SceneRect, y: number, font: SceneFont): SceneRect {
  const m = measureContext(font)?.measureText(text);
  if (!m) return rect;
  const top = Math.max(rect.y, y - m.actualBoundingBoxAscent);
  const bottom = Math.min(rect.y + rect.height, y + m.actualBoundingBoxDescent);
  return { ...rect, y: top, height: Math.max(0.01, bottom - top) };
}

/** Emit one line of text that fills `rect`, with the decorations it's under; without a `fill`, them only */
export function emitLine(
  ctx: WalkContext,
  text: string,
  rect: SceneRect,
  style: TextStyle,
  fill: Paint | null,
  anchor: TextPrimitive['anchor']
): void {
  const { font } = style;
  const y = baseline(rect.y, rect.height, font);
  const lines = ctx.decorations.flatMap(d => d.lines.map(line => [line, d] as const));
  for (const [line, d] of lines) {
    if (line !== 'line-through') emitDecoration(ctx, line, d, rect, y, font);
  }
  if (fill) emitLetters(ctx, text, rect, y, style, fill, anchor);
  for (const [line, d] of lines) {
    if (line === 'line-through') emitDecoration(ctx, line, d, rect, y, font);
  }
}

function emitLetters(
  ctx: WalkContext,
  text: string,
  rect: SceneRect,
  y: number,
  { font, letterSpacing, wordSpacing }: TextStyle,
  fill: Paint,
  anchor: TextPrimitive['anchor']
): void {
  const extent = ctx.clip && !inside(rect, ctx.clip.bounds) ? inkExtent(text, rect, y, font) : rect;
  emit(
    ctx,
    {
      type: 'text',
      x: anchorX(rect, anchor),
      y,
      anchor,
      text,
      font,
      fill,
      letterSpacing,
      ...(wordSpacing ? { wordSpacing } : {}),
      ...opacityOf(ctx),
    },
    extent
  );
}

/** A wave of Chromium's shape along the line at `y`, from x1 to x2 */
function wavePath(x1: number, x2: number, y: number, thickness: number): string {
  const step = 1 + 2 * Math.round(2 * thickness + 0.5);
  const reach = 0.5 + Math.round(3 * thickness + 0.5);
  let d = `M${x1} ${y}`;
  for (let x = x1; x < x2; x += step) {
    d += ` C${x + step / 2} ${y + reach} ${x + step / 2} ${y - reach} ${x + step} ${y}`;
  }
  return d;
}

function emitDecoration(
  ctx: WalkContext,
  line: string,
  { style, paint, thickness, offset }: Decoration,
  rect: SceneRect,
  base: number,
  font: SceneFont
): void {
  const { ascent } = fontMetrics(font);
  const width = Math.max(1, thickness || font.size / 10);
  const x2 = rect.x + rect.width;
  let y: number;
  if (line === 'line-through') y = base - ascent / 3;
  else if (line === 'overline') y = base - ascent + width / 2;
  else y = base + (offset ?? Math.max(1, Math.ceil(width / 2))) + width / 2;
  // On whole px, as the screen paints it
  y = Math.round(y - width / 2) + width / 2;
  const extent = { x: rect.x, y: y - width / 2, width: rect.width, height: width };

  if (style === 'wavy') {
    const reach = 2 * width;
    const middle = y + (line === 'line-through' ? 0 : width);
    const wave = { x: rect.x, y: middle - reach, width: rect.width, height: 2 * reach };
    // Whole waves reach past the text's end: cut there, as on the screen
    walkClipped(ctx, document.documentElement, wave, [0, 0, 0, 0], () =>
      emitStroke(
        ctx,
        { d: wavePath(rect.x, x2, middle, width), paint, width },
        { ...wave, width: wave.width + 1 }
      )
    );
    return;
  }
  const dash =
    style === 'dotted' ? [width, width] : style === 'dashed' ? [3 * width, 2 * width] : null;
  const at = (dy: number) => `M${rect.x} ${y + dy} H${x2}`;
  emitStroke(ctx, { d: at(0), paint, width, ...(dash ? { dash } : {}) }, extent);
  if (style === 'double') emitStroke(ctx, { d: at(2 * width), paint, width }, extent);
}

/** The decoration an element puts on its text, `null` for none */
export function decorationOf(cs: CSSStyleDeclaration): Decoration | null {
  const lines = (cs.textDecorationLine ?? '').split(' ').filter(l => l && l !== 'none');
  if (lines.length === 0) return null;
  const paint = toPaint(cs.textDecorationColor);
  if (!paint) return null;
  const offset = parseFloat(cs.textUnderlineOffset);
  return {
    lines,
    style: cs.textDecorationStyle,
    paint,
    thickness: parseFloat(cs.textDecorationThickness) || 0,
    offset: Number.isNaN(offset) ? null : offset,
  };
}

// --- Text nodes ---

/** Text longer than this is searched for the part that shows before its lines are read */
const LONG_TEXT = 500;

const stepAt = (text: string, i: number) => ((text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);

/** The first index from `low` to `high` where `is` holds (it holds for all after it), or `high` */
function firstWhere(low: number, high: number, is: (i: number) => boolean): number {
  while (low < high) {
    const middle = (low + high) >> 1;
    if (is(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The box of what a range shows. WebKitGTK gives a wrapped line's first character a box without a
 * width at the end of the line before too, and `getBoundingClientRect` reaches over both lines.
 */
function shownBox(range: Range): DOMRect {
  const boxes = Array.from(range.getClientRects());
  const shown = boxes.filter(box => box.width > 0);
  if (shown.length === 0 || shown.length === boxes.length) return range.getBoundingClientRect();
  const left = Math.min(...shown.map(box => box.left));
  const top = Math.min(...shown.map(box => box.top));
  const right = Math.max(...shown.map(box => box.right));
  const bottom = Math.max(...shown.map(box => box.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

/** The box of the first character shown from `i` on, `null` without one */
function charBox(node: Text, range: Range, i: number, end: number): DOMRect | null {
  for (; i < end; i += stepAt(node.data, i)) {
    if (/\s/.test(node.data[i])) continue;
    range.setStart(node, i);
    range.setEnd(node, Math.min(end, i + stepAt(node.data, i)));
    const box = shownBox(range);
    if (box.width > 0 || box.height > 0) return box;
  }
  return null;
}

/** The part of a long text whose lines are inside the boxes around it (its lines go down) */
function shownPart(node: Text, range: Range, ctx: WalkContext): [number, number] {
  const { length } = node.data;
  const bounds = ctx.clip?.bounds;
  if (!bounds || length <= LONG_TEXT) return [0, length];
  const top = firstWhere(0, length, i => {
    const box = charBox(node, range, i, length);
    if (!box) return true;
    const rect = ctx.toWorld(box);
    return rect.y + rect.height > bounds.y;
  });
  const bottom = firstWhere(top, length, i => {
    const box = charBox(node, range, i, length);
    return !box || ctx.toWorld(box).y >= bounds.y + bounds.height;
  });
  return [top, bottom];
}

/** The part of a long line between the sides of the boxes around it */
function shownColumns(
  node: Text,
  range: Range,
  start: number,
  end: number,
  ctx: WalkContext
): [number, number] {
  const bounds = ctx.clip?.bounds;
  if (!bounds || end - start <= LONG_TEXT) return [start, end];
  const left = firstWhere(start, end, i => {
    const box = charBox(node, range, i, end);
    if (!box) return true;
    const rect = ctx.toWorld(box);
    return rect.x + rect.width > bounds.x;
  });
  const right = firstWhere(left, end, i => {
    const box = charBox(node, range, i, end);
    return !box || ctx.toWorld(box).x >= bounds.x + bounds.width;
  });
  // Not between the halves of a character
  const low = (i: number) => /[\udc00-\udfff]/.test(node.data[i] ?? '');
  return [low(left) ? left - 1 : left, low(right) ? right + 1 : right];
}

/**
 * [start, end) of each line of a text node, what is `blank` at the ends excluded: whitespace, or
 * line breaks alone where a space shows too
 */
function lineSpans(node: Text, range: Range, ctx: WalkContext, blank: RegExp): [number, number][] {
  const text = node.data;
  range.selectNodeContents(node);
  if (range.getClientRects().length <= 1) {
    let [start, end] = [0, text.length];
    while (start < end && blank.test(text[start])) start++;
    while (end > start && blank.test(text[end - 1])) end--;
    return start < end ? [shownColumns(node, range, start, end, ctx)] : [];
  }

  // Wrapped: group the characters by the line their box is on
  const [first, last] = shownPart(node, range, ctx);
  const spans: [number, number][] = [];
  let lineTop: number | null = null;
  let lineHeight = 0;
  for (let i = first; i < last; ) {
    const step = stepAt(text, i);
    if (!blank.test(text[i])) {
      range.setStart(node, i);
      range.setEnd(node, i + step);
      const box = shownBox(range);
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

/** A line's parts between its tabs, which SVG text shows as one space */
function tabParts(text: string, start: number, end: number): [number, number][] {
  const parts: [number, number][] = [];
  let from = start;
  for (let i = start; i <= end; i++) {
    if (i < end && text[i] !== '\t') continue;
    if (i > from) parts.push([from, i]);
    from = i + 1;
  }
  return parts;
}

/**
 * Where the line that `rect` is on ends in `node`, as laid out. WebKit gives a part of a line with a
 * `…` only the box that shows, up to the `…`; the whole text's box has all of it.
 */
function laidOutRight(node: Text, range: Range, rect: SceneRect, ctx: WalkContext): number {
  const middle = rect.y + rect.height / 2;
  range.selectNodeContents(node);
  return Array.from(range.getClientRects(), box => ctx.toWorld(box))
    .filter(line => middle >= line.y && middle <= line.y + line.height)
    .reduce((right, line) => Math.max(right, line.x + line.width), rect.x + rect.width);
}

export function pushText(
  node: Text,
  cs: CSSStyleDeclaration,
  ctx: WalkContext,
  fill = toPaint(cs.color)
): void {
  // Hidden letters keep their marks (a field's error, drawn under its text), a marked space too
  const blank = fill ? /\s/ : /[\n\r]/;
  if (fill ? !node.data.trim() : ctx.decorations.length === 0) return;

  const preserve = /^(pre|pre-wrap|break-spaces)$/.test(cs.whiteSpace);
  const anchor = textAnchor(cs.textAlign);
  const style = textStyle(cs);
  const range = document.createRange();
  const rectOf = (start: number, end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    return ctx.toWorld(shownBox(range));
  };

  for (const [from, to] of lineSpans(node, range, ctx, blank)) {
    for (const [start, end] of preserve ? tabParts(node.data, from, to) : [[from, to]]) {
      const rect = rectOf(start, end);
      const whole =
        ctx.ellipsis && end === to
          ? { ...rect, width: laidOutRight(node, range, rect, ctx) - rect.x }
          : rect;
      if (isEmpty(whole) || cutAway(ctx, whole)) continue;
      const cut = ellipsisCut(ctx, whole);
      if (cut === 'hidden') continue;
      let last = end;
      let shown = rect;
      if (cut === 'here') {
        const limit = (ctx.ellipsis?.limit ?? 0) + 0.01;
        const endsAt = (i: number) => {
          const part = rectOf(start, Math.min(end, i + stepAt(node.data, i)));
          return part.x + part.width;
        };
        last = firstWhere(start, end, i => endsAt(i) > limit);
        const hidden = rectOf(end - 1, end);
        if (hidden.width === 0 && hidden.height > 0 && hidden.x <= limit) {
          // WebKit's own cut, where it puts the boxes of what it hides: up to the character that
          // reaches it. It rounds that one's box, which can so end over the limit
          const reaches = firstWhere(start, end, i => endsAt(i) >= hidden.x - 0.01);
          last = hidden.x > rect.x ? Math.min(end, reaches + stepAt(node.data, reaches)) : start;
        }
        shown = last > start ? rectOf(start, last) : { ...rect, width: 0 };
      }
      if (last > start) {
        const raw = node.data.slice(start, last);
        const text = applyTextTransform(
          preserve ? raw : raw.replace(/\s+/g, ' '),
          cs.textTransform
        );
        emitLine(ctx, text, shown, style, fill, cut ? 'start' : anchor);
      }
      if (cut === 'here' && fill) emitEllipsis(ctx, shown.x + shown.width, rect);
    }
  }
}

// --- Ellipsis ---

/**
 * What the `…` of the line that `rect` is on does to it: nothing (`null`), it goes `here`, at the
 * last part that fits whole before it, or it's there already and `rect` is past it.
 */
function ellipsisCut(ctx: WalkContext, rect: SceneRect): 'here' | 'hidden' | null {
  const middle = rect.y + rect.height / 2;
  const line = ctx.ellipsis?.lines.find(l => middle >= l.top && middle <= l.bottom);
  if (!ctx.ellipsis || !line) return null;
  if (line.done) return 'hidden';
  if (rect.x + rect.width <= ctx.ellipsis.limit + 0.01) return null;
  line.done = true;
  return 'here';
}

function emitEllipsis(ctx: WalkContext, x: number, rect: SceneRect): void {
  const block = ctx.ellipsis;
  if (!block?.paint) return;
  const { style } = block;
  emitLine(ctx, '…', { ...rect, x, width: textWidth('…', style) }, style, block.paint, 'start');
}

/** Whether a line's `…` takes the place of an icon or another inline box; the first one leaves it */
export function ellipsisHides(ctx: WalkContext, rect: SceneRect): boolean {
  const cut = ellipsisCut(ctx, rect);
  if (cut === 'here') emitEllipsis(ctx, rect.x, rect);
  return cut !== null;
}

/** The block's ellipsis, `null` when none of its lines overflow */
export function ellipsisOf(
  el: HTMLElement,
  cs: CSSStyleDeclaration,
  content: SceneRect,
  ctx: WalkContext
): WalkContext['ellipsis'] {
  if (!cs.textOverflow?.includes('ellipsis') || /flex|grid|^inline$/.test(cs.display)) return null;
  if (cs.direction === 'rtl') {
    warnUnsupported(el, 'a right-to-left ellipsis');
    return null;
  }
  const right = content.x + content.width;
  const range = document.createRange();
  range.selectNodeContents(el);
  const lines: { top: number; bottom: number; right: number; done: boolean }[] = [];
  for (const box of Array.from(range.getClientRects())) {
    const rect = ctx.toWorld(box);
    if (isEmpty(rect)) continue;
    const middle = rect.y + rect.height / 2;
    const line = lines.find(l => middle >= l.top && middle <= l.bottom);
    if (!line) {
      lines.push({
        top: rect.y,
        bottom: rect.y + rect.height,
        right: rect.x + rect.width,
        done: false,
      });
      continue;
    }
    line.top = Math.min(line.top, rect.y);
    line.bottom = Math.max(line.bottom, rect.y + rect.height);
    line.right = Math.max(line.right, rect.x + rect.width);
  }
  const over = lines.filter(line => line.right > right + 0.02);
  if (over.length === 0) return null;
  const style = textStyle(cs);
  return { el, limit: right - textWidth('…', style), style, paint: toPaint(cs.color), lines: over };
}

// --- Inputs and text areas ---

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

const px = (cs: CSSStyleDeclaration, name: string) => cssPx(cs.getPropertyValue(name));

/** A control's text: its value as shown, or its placeholder in the placeholder's colour */
function controlText(
  control: HTMLInputElement | HTMLTextAreaElement,
  cs: CSSStyleDeclaration
): { text: string; fill: Paint | null; opacity: number } {
  if (control.value) {
    const masked = control instanceof HTMLInputElement && control.type === 'password';
    const text = masked ? '•'.repeat([...control.value].length) : control.value;
    return { text, fill: toPaint(cs.color), opacity: 1 };
  }
  const placeholder = getComputedStyle(control, '::placeholder');
  const opacity = parseFloat(placeholder.opacity);
  return {
    text: control.placeholder,
    fill: toPaint(placeholder.color),
    opacity: Number.isNaN(opacity) ? 1 : opacity,
  };
}

/** Run `content` at the opacity of a placeholder over the element's own */
function atOpacity(ctx: WalkContext, opacity: number, content: () => void): void {
  const own = ctx.opacity;
  ctx.opacity *= opacity;
  content();
  ctx.opacity = own;
}

/** `data-export-text`: what a picture has in the place of all that an element holds: in its
 * middle, or with `data-export-text-start` from the start of its line, inside its padding */
export function pushStandIn(
  el: HTMLElement,
  text: string,
  cs: CSSStyleDeclaration,
  ctx: WalkContext
) {
  const rect = ctx.toWorld(el.getBoundingClientRect());
  const fill = toPaint(cs.color);
  if (isEmpty(rect) || !fill) return;
  const style = textStyle(cs);
  if (el.dataset.exportTextStart === undefined) {
    emitLine(ctx, text, rect, style, fill, 'middle');
    return;
  }
  const line = { ...rect, x: rect.x + px(cs, 'padding-left'), width: textWidth(text, style) };
  emitLine(ctx, text, line, style, fill, 'start');
}

/** An input's value, placed in its content box by its `text-align`, centred vertically */
export function pushInputValue(
  input: HTMLInputElement,
  cs: CSSStyleDeclaration,
  ctx: WalkContext
): void {
  if (NON_TEXT_INPUTS.has(input.type)) {
    if (input.type !== 'hidden') warnUnsupported(input, `an input of type ${input.type}`);
    return;
  }
  const { text: value, fill, opacity } = controlText(input, cs);
  if (!value || !fill || opacity === 0) return;
  const rect = ctx.toWorld(input.getBoundingClientRect());
  if (isEmpty(rect)) return;

  const left = rect.x + px(cs, 'border-left-width') + px(cs, 'padding-left');
  const right = rect.x + rect.width - px(cs, 'border-right-width') - px(cs, 'padding-right');
  const content = { x: left, y: rect.y, width: right - left, height: rect.height };
  const style = textStyle(cs);
  const text = applyTextTransform(value, cs.textTransform);
  const width = textWidth(text, style);

  atOpacity(ctx, opacity, () => {
    if (width <= content.width + 0.5) {
      const anchor = textAnchor(cs.textAlign);
      const at = anchorX(content, anchor);
      const start = anchor === 'middle' ? at - width / 2 : anchor === 'end' ? at - width : at;
      const line = { ...content, x: start, width };
      // Placed by its anchor, not by the measured width
      emitLine(ctx, text, anchor === 'start' ? line : content, style, fill, anchor);
      return;
    }
    // Longer than the field: from the field's left edge as scrolled, cut at its sides
    if (cs.textOverflow?.includes('ellipsis') && document.activeElement !== input) {
      const limit = content.width - textWidth('…', style);
      const characters = [...text];
      const count = firstWhere(
        0,
        characters.length,
        i => textWidth(characters.slice(0, i + 1).join(''), style) > limit
      );
      const shown = characters.slice(0, count).join('') + '…';
      emitLine(ctx, shown, { ...content, width: textWidth(shown, style) }, style, fill, 'start');
      return;
    }
    const line = { ...content, x: content.x - input.scrollLeft, width };
    walkClipped(ctx, input, content, [0, 0, 0, 0], () =>
      emitLine(ctx, text, line, style, fill, 'start')
    );
  });
}

/** What a text area and its stand-in must share for the lines to wrap alike */
const TEXT_AREA_STYLES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-variant-numeric',
  'font-variant-ligatures',
  'font-feature-settings',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-align',
  'text-indent',
  'text-transform',
  'tab-size',
  'white-space',
  'word-break',
  'overflow-wrap',
  'line-break',
  'hyphens',
  'direction',
] as const;

/**
 * A text area's text: the DOM doesn't say where its lines break, so a stand-in of the same width and
 * type lays the text out for a moment, outside the sheet and its zoom, and its lines are read as any
 * other text's. They're placed where the text area is scrolled, and cut at its edges.
 */
export function pushTextArea(
  area: HTMLTextAreaElement,
  cs: CSSStyleDeclaration,
  ctx: WalkContext
): void {
  const { text, fill, opacity } = controlText(area, cs);
  if (!text.trim() || !fill || opacity === 0) return;
  const rect = ctx.toWorld(area.getBoundingClientRect());
  if (isEmpty(rect) || cutAway(ctx, rect)) return;

  const border = { left: px(cs, 'border-left-width'), top: px(cs, 'border-top-width') };
  const padding = { left: px(cs, 'padding-left'), top: px(cs, 'padding-top') };
  const right = px(cs, 'border-right-width');
  // A scrollbar takes its width from the text
  const scrollbar = Math.max(0, area.offsetWidth - area.clientWidth - border.left - right);
  const width =
    rect.width - border.left - right - scrollbar - padding.left - px(cs, 'padding-right');
  if (width <= 0) return;

  const standIn = document.createElement('div');
  for (const name of TEXT_AREA_STYLES) {
    standIn.style.setProperty(name, cs.getPropertyValue(name));
  }
  standIn.style.cssText +=
    `;position:fixed;left:0;top:0;width:${width}px;margin:0;padding:0;border:0;` +
    'visibility:hidden;pointer-events:none;contain:layout style';
  standIn.textContent = text;
  const toWorld = ctx.toWorld;
  document.body.append(standIn);
  try {
    const origin = standIn.getBoundingClientRect();
    const x = rect.x + border.left + padding.left - area.scrollLeft;
    const y = rect.y + border.top + padding.top - area.scrollTop;
    const box = {
      x: rect.x + border.left,
      y: rect.y + border.top,
      width: rect.width - border.left - right - scrollbar,
      height: rect.height - border.top - px(cs, 'border-bottom-width'),
    };
    ctx.toWorld = r => ({
      x: x + r.left - origin.left,
      y: y + r.top - origin.top,
      width: r.width,
      height: r.height,
    });
    atOpacity(ctx, opacity, () =>
      walkClipped(ctx, area, box, [0, 0, 0, 0], () =>
        pushText(standIn.firstChild as Text, getComputedStyle(standIn), ctx, fill)
      )
    );
  } finally {
    ctx.toWorld = toWorld;
    standIn.remove();
  }
}
