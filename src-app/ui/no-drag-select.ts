/**
 * A drag that doesn't start on a text selects nothing. A browser starts to select at any press and
 * goes on over all of the page that the pointer passes; WebKit does so from an element with
 * `user-select: none` too, such as a tab. And a press over what is selected drags the selection
 * itself, which takes the moves from the app's own drag. It's refused here once for all windows, at
 * the press: what starts a drag has nothing to do for it.
 *
 * Text is selected from a field and from any text that isn't `none`, also from close beside it on its
 * line. On a sheet and in the sidebar the rest of the room between the texts selects nothing, except
 * in what has `data-selects-text`: a text to read, whose margins belong to it. `user-select: text` can't say that: in WebKit it's the value of
 * all that says nothing.
 */
import { everyWindow, isElement, ownerWindowOf } from '@ui/owner-window';
import { isField } from '@utils/typing-target';

/** What nodes and views are drawn on */
const SURFACE = '[data-node-canvas-container], [data-monitor-sidebar-column]';
const READ = '[data-selects-text]';
/** What the browser itself drags */
const DRAGGED = '[draggable="true"], a[href], img';
const BUTTON = 'button, a, [role="button"]';

/** How far beside a text, in CSS px, a press is still meant for it */
const BESIDE = 8;

const ownTexts = (element: Element) =>
  [...element.childNodes].filter(
    node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()
  );

/** Whether a text of the element itself has a line at `y` that ends or starts close to `x` */
function drawsTextNear(element: Element, x: number, y: number): boolean {
  const range = element.ownerDocument.createRange();
  return ownTexts(element).some(text => {
    range.selectNodeContents(text);
    return [...range.getClientRects()].some(
      line =>
        y >= line.top && y < line.bottom && x >= line.left - BESIDE && x <= line.right + BESIDE
    );
  });
}

function isNone(element: Element): boolean {
  const style = ownerWindowOf(element).getComputedStyle(element);
  // WebKit knows the prefixed name alone
  const select =
    style.getPropertyValue('-webkit-user-select') || style.getPropertyValue('user-select');
  return select === 'none';
}

function isBesideText(pressed: Element, { clientX, clientY }: MouseEvent): boolean {
  // Twice on each side: a text can be narrower than the whole way
  return [-BESIDE, -BESIDE / 2, BESIDE / 2, BESIDE].some(by => {
    const near = pressed.ownerDocument.elementFromPoint(clientX + by, clientY);
    return (
      near !== null &&
      near !== pressed &&
      pressed.contains(near) &&
      !near.closest(BUTTON) &&
      !isNone(near) &&
      drawsTextNear(near, clientX, clientY)
    );
  });
}

function startsNoText(pressed: Element, e: MouseEvent): boolean {
  if (isField(pressed)) return false;
  if (isNone(pressed)) return true;
  if (!pressed.closest(SURFACE) || pressed.closest(READ)) return false;
  if (ownTexts(pressed).length > 0) return false;
  return !isBesideText(pressed, e);
}

export function noDragSelect(): () => void {
  return everyWindow(win => {
    let release: (() => void) | undefined;

    const press = (e: MouseEvent) => {
      release?.();
      const pressed = e.target;
      if (e.button !== 0 || !isElement(pressed) || !startsNoText(pressed, e)) return;

      // What starts a drag refuses the browser's own part of the press, which would clear it
      if (pressed.closest(SURFACE) && !pressed.closest(BUTTON)) {
        const selection = win.getSelection();
        if (selection && !selection.isCollapsed) selection.removeAllRanges();
      }

      const refuse = (event: Event) => {
        if (event.type === 'dragstart' && pressed.closest(DRAGGED)) return;
        event.preventDefault();
        event.stopPropagation();
      };
      // A release outside the window isn't always told
      const move = (event: MouseEvent) => {
        if (!(event.buttons & 1)) release?.();
      };
      release = () => {
        release = undefined;
        win.removeEventListener('selectstart', refuse, true);
        win.removeEventListener('dragstart', refuse, true);
        win.removeEventListener('mousemove', move, true);
        win.removeEventListener('mouseup', move, true);
      };
      win.addEventListener('selectstart', refuse, true);
      win.addEventListener('dragstart', refuse, true);
      win.addEventListener('mousemove', move, true);
      win.addEventListener('mouseup', move, true);
    };

    win.addEventListener('mousedown', press, true);
    return () => {
      release?.();
      win.removeEventListener('mousedown', press, true);
    };
  });
}
