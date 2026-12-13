/** Views of the shown sheet whose last write to the stores still waits: a pan, a scroll position */
const pending = new Set<() => void>();

/**
 * Run `flush` whenever the stores need the latest view: before the session is written as the page
 * is hidden or closed, and before a sheet is closed or the history goes to another one. Returns the
 * unregister function.
 */
export function onBeforeSessionFlush(flush: () => void): () => void {
  pending.add(flush);
  return () => pending.delete(flush);
}

export function flushPendingViews(): void {
  pending.forEach(flush => flush());
}
