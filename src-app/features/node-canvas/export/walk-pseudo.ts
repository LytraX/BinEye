/**
 * The export walker's generated boxes: `::before`, `::after` and list markers. The DOM gives no
 * rects for them, so their places come from their computed style and from what is beside them.
 */
import { cssPx } from '@utils/graphics/css-px';
import { toPaint, type SceneRect } from './scene';
import { emit, escapeClips, opacityOf, warnUnsupported, type WalkContext } from './walk-context';
import { applyTextTransform, emitLine, fontMetrics, textStyle, textWidth } from './walk-text';

type Pseudo = '::before' | '::after';

/** The text of a computed `content`, `null` for what it can't read (an image, a counter) */
function contentText(content: string, el: Element): string | null {
  let text = '';
  for (const part of content.match(/"(?:[^"\\]|\\.)*"|attr\([^)]*\)|\S+/g) ?? []) {
    const attribute = /^attr\(\s*([\w-]+)/.exec(part);
    if (attribute) text += el.getAttribute(attribute[1]) ?? '';
    else if (part.startsWith('"')) text += part.slice(1, -1).replace(/\\(.)/g, '$1');
    else return null;
  }
  return text;
}

/** The element's border box less its borders, and the content box in it */
export function innerBoxes(rect: SceneRect, cs: CSSStyleDeclaration) {
  const inset = (box: SceneRect, part: 'padding' | 'border', suffix: '' | '-width') => {
    const side = (name: string) => cssPx(cs.getPropertyValue(`${part}-${name}${suffix}`));
    const [top, right, bottom, left] = ['top', 'right', 'bottom', 'left'].map(side);
    return {
      x: box.x + left,
      y: box.y + top,
      width: box.width - left - right,
      height: box.height - top - bottom,
    };
  };
  const padding = inset(rect, 'border', '-width');
  return { padding, content: inset(padding, 'padding', '') };
}

/** A translation, the only transform read here */
function translation(transform: string): [number, number] | null {
  if (transform === 'none') return [0, 0];
  const m = /^matrix\(1, 0, 0, 1, (-?[\d.e-]+), (-?[\d.e-]+)\)$/.exec(transform);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** The border box's size; an inline one has its text's */
function boxSize(cs: CSSStyleDeclaration, text: string): { width: number; height: number } {
  const own = (size: string, sides: [string, string]) => {
    if (size.endsWith('px') && cs.boxSizing === 'border-box') return cssPx(size);
    const around = sides.reduce(
      (sum, side) =>
        sum +
        cssPx(cs.getPropertyValue(`padding-${side}`)) +
        cssPx(cs.getPropertyValue(`border-${side}-width`)),
      0
    );
    const { ascent, descent } = fontMetrics(textStyle(cs).font);
    const content = size.endsWith('px')
      ? cssPx(size)
      : sides[0] === 'left'
        ? textWidth(text, textStyle(cs))
        : ascent + descent;
    return content + around;
  };
  return { width: own(cs.width, ['left', 'right']), height: own(cs.height, ['top', 'bottom']) };
}

/** The rect of the text or element beside the pseudo-element in its parent's flow */
function neighbourRect(el: Element, pseudo: Pseudo, ctx: WalkContext): SceneRect | null {
  const range = document.createRange();
  range.selectNodeContents(el);
  const boxes = Array.from(range.getClientRects()).filter(box => box.width > 0 && box.height > 0);
  const box = pseudo === '::before' ? boxes[0] : boxes[boxes.length - 1];
  return box ? ctx.toWorld(box) : null;
}

/** The containing block of an element's absolute pseudo-element */
function blockOf(el: HTMLElement): HTMLElement | null {
  return getComputedStyle(el).position === 'static' ? (el.offsetParent as HTMLElement | null) : el;
}

/** Where a pseudo-element's border box is; `null` when it can't tell */
function pseudoRect(
  el: HTMLElement,
  pseudo: Pseudo,
  cs: CSSStyleDeclaration,
  text: string,
  ctx: WalkContext
): SceneRect | null {
  const moved = translation(cs.transform);
  if (!moved) return null;
  const size = boxSize(cs, text);
  const own = getComputedStyle(el);

  if (cs.position === 'absolute') {
    // Its used offsets are in px from the containing block's padding box
    const block = blockOf(el);
    if (!block) return null;
    const blockStyle = block === el ? own : getComputedStyle(block);
    const { padding } = innerBoxes(ctx.toWorld(block.getBoundingClientRect()), blockStyle);
    return {
      x: padding.x + cssPx(cs.left) + cssPx(cs.marginLeft) + moved[0],
      y: padding.y + cssPx(cs.top) + cssPx(cs.marginTop) + moved[1],
      ...size,
    };
  }
  if (cs.position !== 'static' && cs.position !== 'relative') return null;

  const { content } = innerBoxes(ctx.toWorld(el.getBoundingClientRect()), own);
  const beside = neighbourRect(el, pseudo, ctx);
  const flex = /flex/.test(own.display);
  let x: number;
  if (pseudo === '::before') {
    const gap = flex ? cssPx(own.columnGap) : 0;
    x = beside
      ? beside.x - gap - cssPx(cs.marginRight) - size.width
      : content.x + cssPx(cs.marginLeft);
  } else {
    x = beside ? beside.x + beside.width + cssPx(cs.marginLeft) : content.x + cssPx(cs.marginLeft);
    if (beside && flex) x += cssPx(own.columnGap);
  }
  const line = flex || !beside ? content : beside;
  return { x: x + moved[0], y: line.y + (line.height - size.height) / 2 + moved[1], ...size };
}

/**
 * A `::before` or `::after`: its box through `pushBox` (the walker's own), then its text. In the
 * order the screen paints them, a `::before` comes before the element's content.
 */
export function pushPseudo(
  el: HTMLElement,
  pseudo: Pseudo,
  ctx: WalkContext,
  pushBox: (cs: CSSStyleDeclaration, rect: SceneRect) => void
): void {
  const cs = getComputedStyle(el, pseudo);
  if (!cs.content || cs.content === 'none' || cs.content === 'normal') return;
  const opacity = parseFloat(cs.opacity);
  if (cs.display === 'none' || cs.visibility !== 'visible' || opacity === 0) return;
  const again = () => pushPseudo(el, pseudo, ctx, pushBox);
  if (escapeClips(ctx, blockOf(el), cs.position, again)) return;

  const text = contentText(cs.content, el);
  const rect = text === null ? null : pseudoRect(el, pseudo, cs, text, ctx);
  if (text === null || !rect) {
    warnUnsupported(el, `${pseudo} (content ${cs.content}, position ${cs.position})`);
    return;
  }
  const own = ctx.opacity;
  if (opacity < 1) ctx.opacity *= opacity;
  pushBox(cs, rect);
  const fill = toPaint(cs.color);
  if (text.trim() && fill) {
    const style = textStyle(cs);
    emitLine(
      ctx,
      applyTextTransform(text, cs.textTransform),
      innerBoxes(rect, cs).content,
      style,
      fill,
      'start'
    );
  }
  ctx.opacity = own;
}

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

/** A list item's number in its `list-style-type`, `null` for a type it doesn't know */
export function listNumber(n: number, type: string): string | null {
  switch (type) {
    case 'decimal':
      return String(n);
    case 'lower-alpha':
    case 'lower-latin':
    case 'upper-alpha':
    case 'upper-latin': {
      let text = '';
      for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) {
        text = String.fromCharCode(97 + ((rest - 1) % 26)) + text;
      }
      return type.startsWith('upper') ? text.toUpperCase() : text;
    }
    case 'lower-roman':
    case 'upper-roman': {
      let rest = n;
      let text = '';
      for (const [value, letters] of ROMAN) {
        for (; rest >= value; rest -= value) text += letters;
      }
      return type.startsWith('upper') ? text.toUpperCase() : text;
    }
    default:
      return null;
  }
}

/** The item's number in its list: `value`, or counted from the list's `start` */
function itemNumber(item: Element): number {
  const list = item.parentElement;
  let n = list instanceof HTMLOListElement ? list.start : 1;
  for (const other of Array.from(list?.children ?? [])) {
    if (other instanceof HTMLLIElement && other.hasAttribute('value')) n = other.value;
    if (other === item) break;
    if (other instanceof HTMLLIElement) n++;
  }
  return n;
}

/** The marker of a list item, outside its box: a bullet as Chromium draws it, or its number */
export function pushListMarker(el: HTMLElement, cs: CSSStyleDeclaration, ctx: WalkContext): void {
  const type = cs.listStyleType;
  if (cs.display !== 'list-item' || type === 'none') return;
  const paint = toPaint(getComputedStyle(el, '::marker').color || cs.color);
  if (!paint) return;
  const style = textStyle(cs);
  const { ascent, descent } = fontMetrics(style.font);
  const { content } = innerBoxes(ctx.toWorld(el.getBoundingClientRect()), cs);
  const beside = neighbourRect(el, '::before', ctx);
  const height = ascent + descent;
  // On the first line's baseline
  const top = beside ? beside.y + (beside.height - height) / 2 : content.y;

  if (type === 'disc' || type === 'circle' || type === 'square') {
    const side = Math.floor((ascent * 2) / 3 + 1) / 2;
    const x = content.x - Math.floor((ascent * 2) / 3) - 8;
    const y = top + (3 * (ascent - (ascent * 2) / 3)) / 2;
    const rect = { x, y, width: side, height: side };
    const r = type === 'square' ? 0 : side / 2;
    const hollow = type === 'circle';
    emit(
      ctx,
      {
        type: 'box',
        rect,
        radius: [r, r, r, r],
        fill: hollow ? null : paint,
        border: hollow ? { width: 1, paint } : null,
        ...opacityOf(ctx),
      },
      rect
    );
    return;
  }
  const number = listNumber(itemNumber(el), type);
  if (number === null) {
    warnUnsupported(el, `list-style-type ${type}`);
    return;
  }
  const text = `${number}. `;
  const width = textWidth(text, style);
  emitLine(ctx, text, { x: content.x - width, y: top, width, height }, style, paint, 'start');
}
