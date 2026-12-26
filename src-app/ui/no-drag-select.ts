/**
 * A drag that doesn't start on a text selects nothing. A browser starts to select at any press and
 * goes on over all of the page that the pointer passes; WebKit does so from an element with
 * `user-select: none` too, such as a tab. And a press over what is selected drags the selection
 * itself, which takes the moves from the app's own drag. It's refused here once for all windows, at
 * the press: what starts a drag has nothing to do for it.
 *
 * Text is selected from a field and from any text that isn't `none`. On a sheet and in the sidebar
 * the room between the texts selects nothing, except in what has `data-selects-text`: a text to
 * read, whose margins belong to it. `user-select: text` can't say that: in WebKit it's the value of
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

const hasOwnText = (element: Element) =>
  [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim());

function startsNoText(pressed: Element): boolean {
  if (isField(pressed)) return false;
  const style = ownerWindowOf(pressed).getComputedStyle(pressed);
  // WebKit knows the prefixed name alone
  const select =
    style.getPropertyValue('-webkit-user-select') || style.getPropertyValue('user-select');
  if (select === 'none') return true;
  return pressed.closest(SURFACE) !== null && !pressed.closest(READ) && !hasOwnText(pressed);
}

export function noDragSelect(): () => void {
  return everyWindow(win => {
    let release: (() => void) | undefined;

    const press = (e: MouseEvent) => {
      release?.();
      const pressed = e.target;
      if (e.button !== 0 || !isElement(pressed) || !startsNoText(pressed)) return;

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
