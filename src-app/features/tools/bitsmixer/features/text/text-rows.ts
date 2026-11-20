/**
 * The text monitor's scroll position (UI.md, "The text monitor"): an anchor, the first row shown
 * as a block and a row of that block's layout. Scrolling moves it by rows, across blocks, as far
 * as the layouts that are here go; the rows shown are gathered from it. Pure: tested in Jest.
 */
import type { BlockLayout, TextRow } from './text-layout';

export interface Anchor {
  block: number;
  /** A row of the block's layout; Infinity: the block's last rows (End) */
  row: number;
}

export interface ShownRow {
  block: number;
  /** Its index in its block's layout */
  index: number;
  row: TextRow;
}

export type LayoutOf = (block: number) => BlockLayout | null;

/** The anchor moved by `by` rows (negative: up), stopping where a layout isn't here yet */
export function moveAnchor(a: Anchor, by: number, layoutOf: LayoutOf, lastBlock: number): Anchor {
  let { block, row } = a;
  const here = layoutOf(block);
  if (!here) return a;
  row = Math.min(row, here.rows.length - 1);
  while (by > 0) {
    const l = layoutOf(block);
    if (!l) break;
    const left = l.rows.length - 1 - row;
    if (by <= left) {
      row += by;
      by = 0;
    } else if (block < lastBlock && layoutOf(block + 1)) {
      by -= left + 1;
      block++;
      row = 0;
    } else {
      row = l.rows.length - 1;
      by = 0;
    }
  }
  while (by < 0) {
    if (row >= -by) {
      row += by;
      by = 0;
    } else {
      const prev = block > 0 ? layoutOf(block - 1) : null;
      if (!prev) {
        row = 0;
        by = 0;
      } else {
        by += row + 1;
        block--;
        row = prev.rows.length - 1;
      }
    }
  }
  return { block, row };
}

/**
 * The rows to show from an anchor: `count` of them, or fewer at the value's end, where the anchor
 * moves up so the last rows fill the view (as far as the layouts before are here). The anchor
 * returned is the one the rows start at.
 */
export function rowsFrom(
  a: Anchor,
  count: number,
  layoutOf: LayoutOf,
  lastBlock: number
): { anchor: Anchor; rows: ShownRow[] } {
  const first = layoutOf(a.block);
  if (!first) return { anchor: a, rows: [] };
  let anchor: Anchor = {
    block: a.block,
    row:
      a.row === Infinity
        ? Math.max(0, first.rows.length - count)
        : Math.min(a.row, first.rows.length - 1),
  };
  const gather = (from: Anchor) => {
    const out: ShownRow[] = [];
    let block = from.block;
    let index = from.row;
    let reachedEnd = false;
    while (out.length < count) {
      const l = layoutOf(block);
      if (!l) break;
      if (index >= l.rows.length) {
        if (block >= lastBlock) {
          reachedEnd = true;
          break;
        }
        block++;
        index = 0;
        continue;
      }
      out.push({ block, index, row: l.rows[index] });
      index++;
      if (index >= l.rows.length && block >= lastBlock) reachedEnd = out.length < count;
    }
    return { out, reachedEnd };
  };
  let g = gather(anchor);
  if (g.reachedEnd && g.out.length < count) {
    const up = moveAnchor(anchor, -(count - g.out.length), layoutOf, lastBlock);
    if (up.block !== anchor.block || up.row !== anchor.row) {
      anchor = up;
      g = gather(anchor);
    }
  }
  return { anchor, rows: g.out };
}
