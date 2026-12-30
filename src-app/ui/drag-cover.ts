import { layers } from './layers';
import { isHTMLElement, ownerDocumentOf } from './owner-window';

/**
 * Keeps one cursor over the whole page while something is dragged, also where the pointer leaves
 * it. Returns what takes the cover away. The page gets no presses until then, so the caller also
 * ends its drag at a move without the button: a release outside the window is never reported.
 */
export function coverForDrag(el: Element, cursor: string): () => void {
  const cover = dragCover(el, cursor);
  return () => cover.remove();
}

/**
 * The same cover itself, for a drag that changes its cursor on the way: the caller removes it. It's
 * put into `host`, which hears the wheel over the whole page then
 */
export function dragCover(
  el: Element,
  cursor: string,
  host: Element = ownerDocumentOf(el).body
): HTMLElement {
  const doc = ownerDocumentOf(el);
  const cover = doc.createElement('div');
  cover.dataset.dragCover = '';
  Object.assign(cover.style, { position: 'fixed', inset: '0', zIndex: layers.dragCover, cursor });
  // The sheet under it doesn't hear the wheel, and with Ctrl the browser would zoom the page
  cover.addEventListener('wheel', e => e.preventDefault(), { passive: false });
  host.append(cover);
  return cover;
}

/** What is at a mouse event's place, under the cover too */
export const targetUnder = (e: MouseEvent): EventTarget | null =>
  isCover(e.target)
    ? (ownerDocumentOf(e.target as Element)
        .elementsFromPoint(e.clientX, e.clientY)
        .find(el => !isCover(el)) ?? null)
    : e.target;

export const isCover = (target: EventTarget | null): boolean =>
  isHTMLElement(target) && target.dataset.dragCover !== undefined;
