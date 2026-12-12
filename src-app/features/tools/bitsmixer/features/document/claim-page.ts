/**
 * One document to a page.
 */
import type { Documents } from './document';

/** The document a page started last: a second one retires the first */
const LIVE = Symbol.for('bineye.bitsmixer.documents');

/**
 * The page's document is this one from now on: one started before it in this page
 * (a hot update ran the document's module again) retires, so it never writes its sheets again
 */
export function claimPage(doc: Documents): void {
  const g = globalThis as unknown as Record<symbol, Documents | undefined>;
  const older = g[LIVE];
  if (older && older !== doc) older.retire();
  g[LIVE] = doc;
}
