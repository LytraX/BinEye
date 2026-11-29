/**
 * A pin on a list's row: its path is the item's index in brackets, `[8]`; a
 * negative one counts from the end (`[-1]`, the last), as Item at's index does. Its hidden op is
 * Item at (`list.shape.item-at`), and its port gives the list's item type
 */
const LIST_INDEX = /^\s*\[\s*(-?\d{1,8})\s*\]\s*$/;

/** A list pin's index, or null when the path isn't one */
export function listIndexOf(path: string): number | null {
  const m = LIST_INDEX.exec(path);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) ? n : null;
}
