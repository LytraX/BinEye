/**
 * A value: the text of one box of the interface, such as the size in a bar, a row's result or the
 * lines of a message. What is inline in it, such as coloured parts, belongs to it; a box in it
 * (a chip, a button) is its own.
 */
import { ownerWindowOf } from '@ui/owner-window';
import { caretAt } from './caret-at';

/**
 * Where a value is looked for beside a point, in CSS px: a press that close to its letters is
 * still meant for it. Several places, as a text can be narrower than the whole way
 */
const BESIDE = [-16, -8, -4, 4, 8, 16];
const REACH = Math.max(...BESIDE);

const styleOf = (element: Element) => ownerWindowOf(element).getComputedStyle(element);

export function isUnselectable(element: Element): boolean {
  const style = styleOf(element);
  // WebKit knows the prefixed name alone
  const select =
    style.getPropertyValue('-webkit-user-select') || style.getPropertyValue('user-select');
  return select === 'none';
}

const isWritten = (node: Node) => node.nodeType === Node.TEXT_NODE && !!node.nodeValue?.trim();
export const hasOwnText = (element: Element) => [...element.childNodes].some(isWritten);

function boxOf(element: Element): Element {
  let box = element;
  while (box.parentElement && styleOf(box).display === 'inline') box = box.parentElement;
  return box;
}

/** The value a text's element is in: its texts, in their order */
export function textsOf(element: Element): Text[] {
  const box = boxOf(element);
  const walk = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement;
    if (parent && isWritten(node) && boxOf(parent) === box && !isUnselectable(parent))
      texts.push(node as Text);
  }
  return texts;
}

/** Where a value's lines are drawn: a rectangle for each part of a line */
function linesOf(value: Text[]): DOMRect[] {
  return value.flatMap(text => {
    const range = text.ownerDocument.createRange();
    range.selectNodeContents(text);
    return [...range.getClientRects()].filter(line => line.width > 0);
  });
}

function distanceTo(value: Text[], x: number, y: number): number {
  const away = linesOf(value)
    .filter(line => y >= line.top && y < line.bottom)
    .map(line => Math.max(line.left - x, x - line.right, 0));
  return Math.min(Infinity, ...away);
}

/** The value closest beside a point in a box, on its line, when it's within reach */
export function valueBeside(box: Element, x: number, y: number, not: string): Text[] | null {
  let nearest: Text[] | null = null;
  let least = REACH;
  for (const by of BESIDE) {
    const near = box.ownerDocument.elementFromPoint(x + by, y);
    if (!near || near === box || !box.contains(near) || near.closest(not)) continue;
    if (!hasOwnText(near) || isUnselectable(near)) continue;
    const value = textsOf(near);
    const away = distanceTo(value, x, y);
    if (away > least) continue;
    least = away;
    nearest = value;
  }
  return nearest;
}

/** The place in a value closest to a point anywhere */
export function caretIn(value: Text[], x: number, y: number): [Text, number] {
  const last = value[value.length - 1];
  const start: [Text, number] = [value[0], 0];
  const end: [Text, number] = [last, last.length];
  const lines = linesOf(value);
  if (lines.length === 0) return start;

  const away = (line: DOMRect) => Math.max(line.top - y, y - line.bottom, 0);
  const closest = lines.reduce((a, b) => (away(b) < away(a) ? b : a));
  const middle = (closest.top + closest.bottom) / 2;
  const row = lines.filter(line => line.top <= middle && line.bottom >= middle);
  const left = Math.min(...row.map(line => line.left));
  // A text cut with an ellipsis is drawn on past its box
  const box = boxOf(last.parentElement as Element).getBoundingClientRect();
  const right = Math.min(Math.max(...row.map(line => line.right)), box.right);
  if (x <= left && !lines.some(line => line.bottom <= closest.top)) return start;
  if (x >= right && !lines.some(line => line.top >= closest.bottom)) return end;

  const caret = caretAt(last.ownerDocument, Math.max(left + 0.5, Math.min(right - 0.5, x)), middle);
  const text = value.find(one => one === caret?.node);
  if (caret && text) return [text, caret.offset];
  return x < (left + right) / 2 ? start : end;
}
