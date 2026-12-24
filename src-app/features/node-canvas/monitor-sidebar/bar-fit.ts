/**
 * A monitor's bar in the sidebar keeps its actions at any width the panel can have: when the bar
 * doesn't fit, its information gives way first. The information is every item before the actions
 * that has no control in it (the size chip, a count, the offset under the pointer), or says that
 * it's information all the same (`data-bar-info`: a file's name that opens where it was); the
 * actions (`data-monitor-tools`, Save last) and the controls (a list's stepper) stay.
 * - An item of information may shrink, cut with "…" (with its hover text), down to a readable
 *   width; past that it hides whole, never cut to a letter.
 * - The last items hide first: each bar puts its most useful information first (the size).
 * - A bar whose actions alone don't fit, in a pane narrower than the panel can be, closes up the
 *   space around them (`data-bar-tight`).
 * Hidden items carry `data-bar-hidden`; the bar is fitted again when its width or its content
 * changes.
 */
import { isHTMLElement, ownerWindowOf } from '@ui/owner-window';

/** The narrowest an item of information is shown cut, in CSS px */
export const READABLE_PX = 56;

const CONTROL = 'button, input, select, textarea, [role="button"], [role="spinbutton"]';

/** The bar's items of information, in order */
export function barInfo(bar: HTMLElement): HTMLElement[] {
  return [...bar.children].filter(
    (e): e is HTMLElement =>
      isHTMLElement(e) &&
      !e.hasAttribute('data-monitor-tools') &&
      (e.hasAttribute('data-bar-info') || (!e.matches(CONTROL) && !e.querySelector(CONTROL)))
  );
}

const cut = (e: HTMLElement) =>
  [e, ...e.children].some(part => part.scrollWidth > part.clientWidth + 1);

/** Shows all of a bar's information, then hides from the last until the bar fits */
export function fitBar(bar: HTMLElement): void {
  const info = barInfo(bar);
  for (const e of info) e.removeAttribute('data-bar-hidden');
  bar.removeAttribute('data-bar-tight');
  const fits = () =>
    bar.scrollWidth <= bar.clientWidth + 1 &&
    info.every(e => e.hasAttribute('data-bar-hidden') || !cut(e) || e.clientWidth >= READABLE_PX);
  for (let i = info.length - 1; i >= 0 && !fits(); i--) info[i].setAttribute('data-bar-hidden', '');
  bar.toggleAttribute('data-bar-tight', !fits());
}

/** Fits a bar now and whenever its width or its content changes; returns the stop */
export function watchBar(bar: HTMLElement): () => void {
  // The bar's own window: drawn in another window, it lays out and paints there
  const win = ownerWindowOf(bar);
  let frame = 0;
  const later = () => {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      fitBar(bar);
    });
  };
  fitBar(bar);
  const size = new win.ResizeObserver(later);
  size.observe(bar);
  // Its items' text and children (a count arriving, the offset under the pointer); not their
  // attributes, which the fitting itself sets
  const content = new win.MutationObserver(later);
  content.observe(bar, { childList: true, subtree: true, characterData: true });
  return () => {
    size.disconnect();
    content.disconnect();
    if (frame) win.cancelAnimationFrame(frame);
  };
}
