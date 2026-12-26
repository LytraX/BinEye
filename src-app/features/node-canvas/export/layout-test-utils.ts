/**
 * A page laid out by hand, for the export walker's tests: jsdom has styles and a DOM but no layout.
 * An element says where it is and what its computed style is; its text is a grid of characters of
 * 10×20 px (the baseline 15 px down) from its content's top left corner, wrapped at `cols`.
 */
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { measureScene } from './measure-scene';
import type { ScenePrimitive } from './scene';

export const CHAR = 10;
export const LINE = 20;

type Box = [x: number, y: number, width: number, height: number];

interface Laid {
  at?: Box;
  css?: Record<string, string>;
  /** The computed style of its `::before`, `::after`, `::marker` or `::placeholder` */
  pseudo?: Record<string, Record<string, string>>;
  /** Where its text starts, when not at its corner, and the characters on a line */
  text?: [x: number, y: number];
  cols?: number;
  /** Where its line is cut for a `…`, for WebKit's boxes: a part of its text ends there at most */
  cutAt?: number;
  /** Where the box of the last character before that cut ends, as WebKit rounds it up */
  roundedTo?: number;
  attributes?: Record<string, string>;
}

const INITIAL: Record<string, string> = {
  display: 'block',
  position: 'static',
  visibility: 'visible',
  opacity: '1',
  color: 'rgb(255, 255, 255)',
  'background-color': 'rgba(0, 0, 0, 0)',
  'background-image': 'none',
  'background-size': 'auto',
  'background-position': '0% 0%',
  'background-repeat': 'repeat',
  'box-shadow': 'none',
  'border-collapse': 'separate',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  'text-overflow': 'clip',
  'text-align': 'start',
  'text-transform': 'none',
  'text-decoration-line': 'none',
  'text-decoration-style': 'solid',
  'text-decoration-color': 'rgb(255, 255, 255)',
  'text-decoration-thickness': 'auto',
  'text-underline-offset': 'auto',
  'text-shadow': 'none',
  'white-space': 'normal',
  'font-family': 'Inter',
  'font-size': '16px',
  'font-weight': '400',
  'font-style': 'normal',
  'font-variant-numeric': 'normal',
  'letter-spacing': 'normal',
  'word-spacing': '0px',
  'list-style-type': 'disc',
  'object-fit': 'fill',
  'object-position': '50% 50%',
  'color-scheme': 'dark',
  'writing-mode': 'horizontal-tb',
  'mix-blend-mode': 'normal',
  'box-sizing': 'border-box',
  direction: 'ltr',
  appearance: 'auto',
  float: 'none',
  filter: 'none',
  transform: 'none',
  clip: 'auto',
  'clip-path': 'none',
  'mask-image': 'none',
  'z-index': 'auto',
  width: 'auto',
  height: 'auto',
};
const INHERITED = new Set(
  [
    'color visibility white-space text-align text-transform list-style-type direction color-scheme',
    'font-family font-size font-weight font-style font-variant-numeric letter-spacing word-spacing',
  ].flatMap(names => names.split(' '))
);
const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

const laid = new WeakMap<Element, Laid>();

/** `overflow`, `border: 1px solid red` and other shorthands as the longhands the walker reads */
function longhands(css: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(css)) {
    const border = /^border(?:-(top|right|bottom|left))?$/.exec(name);
    if (name === 'overflow') {
      out['overflow-x'] = out['overflow-y'] = value;
    } else if (border) {
      const [, width, style, color] = /^(\S+) (\S+) (.+)$/.exec(value) ?? [];
      for (const side of border[1] ? [border[1]] : SIDES) {
        out[`border-${side}-width`] = width;
        out[`border-${side}-style`] = style;
        out[`border-${side}-color`] = color;
      }
    } else if (name === 'border-radius') {
      for (const corner of CORNERS) out[`border-${corner}-radius`] = value;
    } else if (name === 'padding') {
      for (const side of SIDES) out[`padding-${side}`] = value;
    } else {
      out[name] = value;
    }
  }
  return out;
}

function styleValue(el: Element, name: string, pseudo?: string | null): string {
  const own = laid.get(el);
  const css = longhands((pseudo ? own?.pseudo?.[pseudo] : own?.css) ?? {});
  if (css[name] !== undefined) return css[name];
  if (pseudo) {
    if (name === 'content') return 'none';
    return INHERITED.has(name) ? styleValue(el, name) : (INITIAL[name] ?? '');
  }
  const inline = el instanceof HTMLElement ? el.style.getPropertyValue(name) : '';
  if (inline) return inline;
  if (INHERITED.has(name) && el.parentElement) return styleValue(el.parentElement, name);
  return INITIAL[name] ?? '';
}

const kebab = (name: string) => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

function computedStyle(el: Element, pseudo?: string | null): CSSStyleDeclaration {
  return new Proxy({} as CSSStyleDeclaration, {
    get: (_target, name) => {
      if (name === 'getPropertyValue') return (n: string) => styleValue(el, n, pseudo);
      return typeof name === 'string' ? styleValue(el, kebab(name), pseudo) : undefined;
    },
  });
}

/** What a zoom and a pan do to the page */
let view = { zoom: 1, x: 0, y: 0 };

/** WebKitGTK: a wrapped line's first character has a box at the end of the line before too */
let boxesAtEnds = false;

const screenRect = ([x, y, width, height]: Box) =>
  new DOMRect(
    view.x + x * view.zoom,
    view.y + y * view.zoom,
    width * view.zoom,
    height * view.zoom
  );

const boxOf = (el: Element): Box => laid.get(el)?.at ?? [0, 0, 0, 0];

/** The boxes of a text node's characters, `null` for one that takes no room */
function characterBoxes(node: Text): (Box | null)[] {
  const parent = node.parentElement;
  if (!parent) return [];
  const own = laid.get(parent);
  const [left, top] = boxOf(parent);
  const [x, y] = own?.text ?? [left, top];
  const cols = own?.cols ?? (Math.floor(parseFloat(parent.style.width) / CHAR) || Infinity);
  const preserve = styleValue(parent, 'white-space').startsWith('pre');
  let column = 0;
  let line = 0;
  return Array.from(node.data.split(''), character => {
    if (preserve && character === '\n') {
      column = 0;
      line++;
      return null;
    }
    if (column >= cols) {
      column = 0;
      line++;
      if (character === ' ') return null;
    }
    return [x + column++ * CHAR, y + line * LINE, CHAR, LINE];
  });
}

/** The line boxes a range covers */
function rangeBoxes(range: Range): Box[] {
  const boxes: Box[] = [];
  const add = (node: Text, start: number, end: number) => {
    const { cutAt = Infinity, roundedTo } = laid.get(node.parentElement as Element) ?? {};
    const limit = start > 0 || end < node.data.length ? cutAt : Infinity;
    const characters = characterBoxes(node);
    if (boxesAtEnds) {
      const before = characters
        .slice(0, start)
        .filter(box => box !== null)
        .at(-1);
      const first = characters[start];
      if (before && first && first[1] > before[1]) {
        boxes.push([before[0] + CHAR, before[1], 0, LINE]);
      }
    }
    for (const whole of characters.slice(start, end)) {
      if (!whole) continue;
      const left = Math.min(whole[0], limit);
      const right = left < limit && limit < left + CHAR ? (roundedTo ?? limit) : limit;
      const box: Box = [left, whole[1], Math.min(CHAR, right - left), LINE];
      const last = boxes[boxes.length - 1];
      if (last && last[1] === box[1] && last[0] + last[2] === box[0]) last[2] += box[2];
      else boxes.push([...box]);
    }
  };
  if (range.startContainer instanceof Text) {
    add(range.startContainer, range.startOffset, range.endOffset);
    return boxes;
  }
  const walker = document.createTreeWalker(range.startContainer, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    add(node, 0, node.data.length);
  }
  return boxes;
}

/** A canvas context that measures text as the page lays it out */
const measurer = {
  font: '',
  measureText: (text: string) => ({
    width: [...text].length * CHAR,
    fontBoundingBoxAscent: 15,
    fontBoundingBoxDescent: 5,
    actualBoundingBoxAscent: 12,
    actualBoundingBoxDescent: 0,
  }),
};

/** A layout property of every element, on the prototype that has it */
function stubSize(prototype: object, name: string, read: (el: HTMLElement) => unknown): void {
  Object.defineProperty(prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return read(this);
    },
  });
}

function positionedParent(el: HTMLElement): HTMLElement | null {
  for (let block = el.parentElement; block; block = block.parentElement) {
    if (styleValue(block, 'position') !== 'static') return block;
  }
  return null;
}

/** Put the hand-made layout in jsdom's place, for the whole test file */
export function stubLayout(): void {
  window.getComputedStyle = computedStyle;
  Element.prototype.getBoundingClientRect = function () {
    return screenRect(boxOf(this));
  };
  stubSize(HTMLElement.prototype, 'offsetWidth', el => boxOf(el)[2]);
  stubSize(HTMLElement.prototype, 'offsetHeight', el => boxOf(el)[3]);
  stubSize(Element.prototype, 'clientWidth', el => boxOf(el)[2]);
  stubSize(HTMLElement.prototype, 'offsetParent', positionedParent);
  Range.prototype.getClientRects = function () {
    return rangeBoxes(this).map(screenRect) as unknown as DOMRectList;
  };
  Range.prototype.getBoundingClientRect = function () {
    const boxes = rangeBoxes(this);
    if (boxes.length === 0) return new DOMRect();
    const x = Math.min(...boxes.map(b => b[0]));
    const y = Math.min(...boxes.map(b => b[1]));
    const right = Math.max(...boxes.map(b => b[0] + b[2]));
    const bottom = Math.max(...boxes.map(b => b[1] + b[3]));
    return screenRect([x, y, right - x, bottom - y]);
  };
  HTMLCanvasElement.prototype.getContext = (() =>
    measurer) as unknown as HTMLCanvasElement['getContext'];
}

/** An element where `options` says, with its children */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: Laid,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  laid.set(element, options);
  for (const [name, value] of Object.entries(options.attributes ?? {})) {
    element.setAttribute(name, value);
  }
  element.append(...children);
  return element;
}

/** An icon as a component draws one, with this markup in it */
export function icon(options: Laid, markup: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.innerHTML = markup;
  laid.set(svg, options);
  return svg;
}

/** What the walker makes of a node of 400×300 at the sheet's (0, 0) that holds `children` */
export function walked(
  children: (Node | string)[],
  at = { zoom: 1, x: 0, y: 0 },
  webkitGtk = false
): ScenePrimitive[] {
  view = at;
  boxesAtEnds = webkitGtk;
  const node = el(
    'div',
    {
      at: [0, 0, 400, 300],
      css: { position: 'absolute' },
      attributes: { 'data-node-canvas-node': 'n' },
    },
    ...children
  );
  const container = el('div', { css: { 'background-color': 'rgb(0, 0, 0)' } }, node);
  document.body.replaceChildren(container);
  const engine = {
    getContainer: () => container,
    getNodeRect: () => ({ x: 0, y: 0, width: 400, height: 300 }),
    getFrameRects: () => [],
    getViewport: () => at,
  } as unknown as NodeCanvasEngine;
  return measureScene(engine, ['n']).nodes[0].primitives;
}
