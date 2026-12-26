/**
 * The wheel of what scrolls or steps by itself on a sheet (node-canvas/README.md, "The wheel rule").
 * The listeners are native: React's are passive, and can't keep the browser from scrolling.
 */
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { shownOnMac } from '@ui/menu/utils';

const zooms = (e: WheelEvent) => isShortcut(e, 'canvas.zoom', shownOnMac);

/**
 * Every wheel over the element but the zoom's, which goes on to the canvas around it. Gives the
 * function that ends it
 */
export function onOwnWheel(el: HTMLElement, own: (e: WheelEvent) => void): () => void {
  const listen = (e: WheelEvent) => {
    if (!zooms(e)) own(e);
  };
  el.addEventListener('wheel', listen, { passive: false });
  return () => el.removeEventListener('wheel', listen);
}

const drop = (e: Event) => {
  if (!zooms(e as WheelEvent)) return;
  e.preventDefault();
  e.stopPropagation();
};

/**
 * Where there's no sheet, the zoom's wheel does nothing: nothing scrolls, and the page keeps its
 * size. Asked again for the same place, it's still one listener
 */
export function dropZoomWheel(place: HTMLElement | Document): () => void {
  const options = { passive: false, capture: true };
  place.addEventListener('wheel', drop, options);
  return () => place.removeEventListener('wheel', drop, options);
}
