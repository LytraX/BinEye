/**
 * What a drag selects. A browser starts to select at any press and goes on over all of the page
 * that the pointer passes; WebKit does so from an element with `user-select: none` too, such as a
 * tab. And a press over what is selected drags the selection itself, which takes the moves from
 * the app's own drag. It's decided here once for all windows, at the press: what starts a drag has
 * nothing to do for it.
 *
 * On a sheet and in the sidebar a drag selects within the value it started on or close beside
 * (`text-value.ts`), and nothing from the room between. A field, a text outside of them and what
 * has `data-selects-text`, a text to read, whose margins belong to it, are the browser's.
 * `user-select: text` can't say that: in WebKit it's the value of all that says nothing.
 */
import { everyWindow, isElement } from '@ui/owner-window';
import { isField } from '@utils/typing-target';
import { caretIn, hasOwnText, isUnselectable, valueBeside, textsOf } from './text-value';

/** What nodes and views are drawn on */
const SURFACE = '[data-node-canvas-container], [data-monitor-sidebar-body]';
const READ = '[data-selects-text]';
/** What the browser itself drags */
const DRAGGED = '[draggable="true"], a[href], img';
const BUTTON = 'button, a, [role="button"]';

/** Follow a press until its release, with what the browser would do of its own meanwhile */
function follow(
  win: Window,
  onMove: (e: MouseEvent) => void,
  onBrowser: (e: Event) => void,
  onOver?: () => void
): () => void {
  // A release outside the window isn't always told
  const move = (e: MouseEvent) => (e.buttons & 1 ? onMove(e) : over());
  const over = () => {
    win.removeEventListener('selectstart', onBrowser, true);
    win.removeEventListener('dragstart', onBrowser, true);
    win.removeEventListener('mousemove', move, true);
    win.removeEventListener('mouseup', over, true);
    onOver?.();
  };
  win.addEventListener('selectstart', onBrowser, true);
  win.addEventListener('dragstart', onBrowser, true);
  win.addEventListener('mousemove', move, true);
  win.addEventListener('mouseup', over, true);
  return over;
}

function isSelectedAt(selection: Selection, { clientX, clientY }: MouseEvent): boolean {
  if (selection.isCollapsed) return false;
  return [...selection.getRangeAt(0).getClientRects()].some(
    box => clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom
  );
}

/** A value can get shorter while it's pressed, and a place past its end throws */
const within = ([text, offset]: [Text, number]) => [text, Math.min(offset, text.length)] as const;

export function noDragSelect(): () => void {
  return everyWindow(win => {
    let over: (() => void) | undefined;

    const selectWithin = (value: Text[], down: MouseEvent, selection: Selection) => {
      const anchor = caretIn(value, down.clientX, down.clientY);
      let [focus, frame, held] = [anchor, 0, true];
      // The browser goes on by itself from a selection set here too, whatever was refused: after
      // each move, and in each frame where it scrolls. So what is selected is set in each frame,
      // before it's drawn, and once more after the release
      const select = () => {
        if (held) frame = win.requestAnimationFrame(select);
        // The press can have been taken for a drag of the app's own
        if (!down.defaultPrevented) selection.setBaseAndExtent(...within(anchor), ...within(focus));
      };
      frame = win.requestAnimationFrame(select);
      const stop = follow(
        win,
        e => void (focus = caretIn(value, e.clientX, e.clientY)),
        e => e.preventDefault(),
        () => void (held = false)
      );
      over = () => {
        stop();
        win.cancelAnimationFrame(frame);
      };
    };

    const selectNothing = (pressed: Element, onSurface: boolean, selection: Selection) => {
      // What starts a drag refuses the browser's own part of the press, which would clear it
      if (onSurface && !pressed.closest(BUTTON) && !selection.isCollapsed)
        selection.removeAllRanges();
      over = follow(
        win,
        () => undefined,
        e => {
          if (e.type === 'dragstart' && pressed.closest(DRAGGED)) return;
          e.preventDefault();
          e.stopPropagation();
        }
      );
    };

    const press = (e: MouseEvent) => {
      over?.();
      const [pressed, selection] = [e.target, win.getSelection()];
      if (e.button !== 0 || !selection || !isElement(pressed) || isField(pressed)) return;

      const onSurface = pressed.closest(SURFACE) !== null;
      if (isUnselectable(pressed)) return selectNothing(pressed, onSurface, selection);
      if (!onSurface || pressed.closest(READ)) return;
      const written = hasOwnText(pressed);
      if (written && pressed.closest(`${BUTTON}, ${DRAGGED}`)) return;
      const value = written ? textsOf(pressed) : valueBeside(pressed, e.clientX, e.clientY, BUTTON);
      if (!value) return selectNothing(pressed, onSurface, selection);
      // By words, on from what is selected, or a drag of it: the browser's
      if (e.detail > 1 || e.shiftKey || isSelectedAt(selection, e)) return;
      selectWithin(value, e, selection);
    };

    win.addEventListener('mousedown', press, true);
    return () => {
      over?.();
      win.removeEventListener('mousedown', press, true);
    };
  });
}
