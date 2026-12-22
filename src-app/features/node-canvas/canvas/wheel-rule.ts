/**
 * What the canvas does with a wheel event (node-canvas README, "The wheel"):
 * scroll what's under the pointer when it can scroll that way, else zoom the canvas.
 *
 * - **The walk:** from the event's target up to the canvas's container, the first element that
 *   can scroll in the wheel's direction (its `overflow` auto, scroll or overlay on that axis, and
 *   not already at that end) gets the wheel: the browser scrolls it, the canvas does nothing.
 *   `deltaY` is checked on the y axis, `deltaX` (a horizontal wheel, Shift+wheel) on the x axis.
 * - **Ctrl+wheel always zooms** (a trackpad's pinch arrives as one too), and Cmd+wheel on a Mac,
 *   even over a scroller.
 * - **An element can opt out** with `data-canvas-wheel="zoom"`: the walk stops there and the
 *   canvas zooms.
 * - **The end of a scroll isn't a zoom:** while a wheel gesture that scrolled goes on (wheel events
 *   less than GESTURE_GAP_MS apart), a wheel with nothing left to scroll does nothing (the page
 *   doesn't scroll either). Only a new gesture, after a gap, zooms.
 *
 * Elements with their own wheel handler (the Hex, Text and Tree views: virtual, never scrolled by
 * the browser) stop the event before it reaches the canvas.
 */

/** A pause this long between wheel events starts a new gesture */
export const GESTURE_GAP_MS = 300;

export type WheelAction = 'scroll' | 'zoom' | 'hold';

/** The few properties the walk reads, so it can be tested without a layout */
export interface WheelNode {
  parentElement: WheelNode | null;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  getAttribute(name: string): string | null;
}

const SCROLLS = /^(auto|scroll|overlay)$/;

function canScroll(
  el: WheelNode,
  style: { overflowX: string; overflowY: string },
  dx: number,
  dy: number
): boolean {
  if (dy !== 0 && SCROLLS.test(style.overflowY)) {
    const max = el.scrollHeight - el.clientHeight;
    // A pixel's slack: zoomed layouts round scrollTop
    if (dy > 0 ? el.scrollTop < max - 1 : el.scrollTop > 0) return true;
  }
  if (dx !== 0 && SCROLLS.test(style.overflowX)) {
    const max = el.scrollWidth - el.clientWidth;
    if (dx > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 0) return true;
  }
  return false;
}

/**
 * The element on the way from `target` to `container` (not included) that would scroll for this
 * wheel; null when there's none, or an element asks for the zoom
 */
export function scrollerFor(
  target: WheelNode | null,
  container: WheelNode,
  dx: number,
  dy: number,
  styleOf: (el: WheelNode) => { overflowX: string; overflowY: string }
): WheelNode | null {
  for (let el = target; el && el !== container; el = el.parentElement) {
    if (el.getAttribute('data-canvas-wheel') === 'zoom') return null;
    if (canScroll(el, styleOf(el), dx, dy)) return el;
  }
  return null;
}

/** The gesture the last wheel events were: when, and whether one of them scrolled */
export interface WheelGesture {
  last: number;
  scrolled: boolean;
}

/**
 * What to do with a wheel: `scroll` (leave it to the browser), `zoom`, or `hold` (swallow it: the
 * end of a scroll, in the same gesture). Updates `gesture`
 */
export function wheelAction(
  gesture: WheelGesture,
  now: number,
  zooms: boolean,
  hasScroller: boolean
): WheelAction {
  const same = now - gesture.last < GESTURE_GAP_MS;
  gesture.last = now;
  if (!same) gesture.scrolled = false;
  if (zooms) return 'zoom';
  if (hasScroller) {
    gesture.scrolled = true;
    return 'scroll';
  }
  return gesture.scrolled ? 'hold' : 'zoom';
}
