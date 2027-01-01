import { ownerWindowOf } from '@ui/owner-window';

/** On a field's text while it takes more than one line: one line stands in the middle of its box */
export const SEVERAL_LINES = 'data-several-lines';

/**
 * Marks a field's text at rest, as often as its width or its text makes it take another number of
 * lines. Returns the end of it
 */
export function watchLines(text: HTMLElement): (() => void) | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  // Told before the first paint too, with the content's height, so nothing is laid out twice
  const observer = new ResizeObserver(([{ contentRect }]) => {
    const line = parseFloat(ownerWindowOf(text).getComputedStyle(text).lineHeight);
    text.toggleAttribute(SEVERAL_LINES, contentRect.height > line * 1.5);
  });
  observer.observe(text);
  return () => observer.disconnect();
}
