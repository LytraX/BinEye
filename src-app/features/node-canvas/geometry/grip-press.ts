/**
 * A press on a row's grip, followed until its release. The hand is closed from the press on: a grip
 * has no click of its own. The list scrolls under the wheel, and by itself while the pointer is held
 * near its top or bottom edge.
 */
import { flushSync } from 'react-dom';
import type { Point } from '@shared/domain/geometry';
import { dragCover } from '@ui/drag-cover';
import { isHTMLElement, ownerWindowOf } from '@ui/owner-window';
import { ignoreClick, trackPointer } from '@ui/pointer-session';

/** How near an edge the pointer scrolls the list, and how fast at the edge itself, on the screen */
const EDGE = 24;
const SCROLL_SPEED = 0.6;
/** A pointer that moved less than this from its press doesn't scroll: the row may be at the edge */
const SLIP = 4;
/** How long the list takes to follow a notch of the wheel, in ms: most of it is done in this time */
const WHEEL_EASE = 50;
const LINE = 33;

export interface GripPress {
  /** The pointer moved, or the list scrolled under it */
  look: (at: Point) => void;
  /** Before each frame is drawn */
  frame?: () => void;
  /** Over: `drop` for a release in the window. Not called by `cancel` */
  end: (drop: boolean) => void;
}

/** How much of the sheet's zoom a list is drawn with */
export const zoomOf = (list: HTMLElement): number =>
  list.getBoundingClientRect().height / list.offsetHeight || 1;

/**
 * Follows it. Takes the cover away by `uncover`, which the caller does when the rows are at rest;
 * `cancel` ends it before
 */
export function followGrip(
  list: HTMLElement,
  press: Point,
  { look, frame, end }: GripPress
): { cancel: () => void; uncover: () => void } {
  const win = ownerWindowOf(list);
  const active = list.ownerDocument.activeElement;
  // What is being typed in a row is written before the rows are looked at
  if (isHTMLElement(active) && list.contains(active) && active.matches('input, textarea'))
    flushSync(() => active.blur());

  const cover = dragCover(list, 'grabbing');
  let at = press;
  let before = 0;
  let wheel = 0;
  let next = 0;
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    wheel += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * LINE : e.deltaY;
  };
  cover.addEventListener('wheel', onWheel);

  const edgeSpeed = (): number => {
    const { top, bottom } = list.getBoundingClientRect();
    const up = Math.min(1, (top + EDGE - at.y) / EDGE);
    const down = Math.min(1, (at.y - bottom + EDGE) / EDGE);
    if (up > 0 && at.y < press.y - SLIP) return -up * SCROLL_SPEED;
    return down > 0 && at.y > press.y + SLIP ? down * SCROLL_SPEED : 0;
  };
  const tick = (now: number) => {
    const passed = before ? now - before : 0;
    before = now;
    next = win.requestAnimationFrame(tick);
    const eased = Math.abs(wheel) < 1 ? wheel : wheel * (1 - Math.exp(-passed / WHEEL_EASE));
    wheel -= eased;
    const by = eased + edgeSpeed() * passed;
    const was = list.scrollTop;
    if (by) list.scrollTop += by / zoomOf(list);
    frame?.();
    if (list.scrollTop !== was) look(at);
  };
  next = win.requestAnimationFrame(tick);

  const stopTracking = trackPointer(
    {
      onMove(e) {
        at = { x: e.clientX, y: e.clientY };
        look(at);
      },
      onEnd(event) {
        const release = event.type === 'mouseup' ? (event as MouseEvent) : undefined;
        const { clientX: x = -1, clientY: y = -1 } = release ?? {};
        const drop =
          release?.button === 0 && x >= 0 && y >= 0 && x < win.innerWidth && y < win.innerHeight;
        // A flick can come without a move of its own
        if (drop) look({ x, y });
        end(drop);
      },
      onEscape() {
        end(false);
        return true;
      },
    },
    () => {
      win.cancelAnimationFrame(next);
      ignoreClick(win);
    },
    win
  );
  return { cancel: stopTracking, uncover: () => cover.remove() };
}
