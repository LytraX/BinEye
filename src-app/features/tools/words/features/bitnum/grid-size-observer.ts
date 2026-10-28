/**
 * One `ResizeObserver` for every bit grid of the app. A grid is sized from its entry (delivered
 * after layout, before paint), never by reading `clientWidth`, so mounting a sheet of grids forces
 * no layout. See docs/en/architecture/sheets/bits/BITS_SHEET.md#integer-block.
 */

/** Called with the element's border-box width in CSS px (what `clientWidth` reads, unrounded) */
export type GridSizeListener = (width: number) => void;

const listeners = new Map<Element, GridSizeListener>();
let observer: ResizeObserver | null = null;

/** Without ResizeObserver (tests) nothing is observed */
const noop = () => undefined;

function handleEntries(entries: ResizeObserverEntry[]) {
  for (const entry of entries) {
    const box = entry.borderBoxSize?.[0];
    listeners.get(entry.target)?.(box ? box.inlineSize : entry.contentRect.width);
  }
}

/**
 * Observe `element`'s width: `listener` is called once it is laid out, then on each change.
 * Returns the function that stops observing it.
 */
export function observeGridSize(element: Element, listener: GridSizeListener): () => void {
  if (typeof ResizeObserver === 'undefined') {
    return noop;
  }

  observer ??= new ResizeObserver(handleEntries);
  listeners.set(element, listener);
  observer.observe(element, { box: 'border-box' });

  return () => {
    listeners.delete(element);
    observer?.unobserve(element);
  };
}
