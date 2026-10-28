/**
 * Horizontal windowing of a row of blocks: which blocks a row renders, and the spacers that stand
 * for the others. Pure functions; the row reads only its scroller's `scrollLeft` and width.
 * Spec: docs/en/architecture/sheets/bits/BITS_SHEET.md ("What is rendered").
 *
 * A row that scrolls has every block at its minimum width, so block `i` starts at `i × pitch`. A
 * row that fits grows its blocks to share the width (fractional px): it renders all of them.
 */
import { BlockType } from '@shared/tools/words/domain/blocks';
import { BYTE_MIN_WIDTH, blockMinWidth } from '../bitnum/block-widths';

/** Blocks rendered beyond each edge of the visible part */
export const ROW_OVERSCAN = 1;

/** Blocks `first` to `last` (inclusive) are rendered */
export interface RowWindow {
  first: number;
  last: number;
}

/** A run of blocks, `from` to `to - 1`, that isn't rendered: one spacer */
export interface RowGap {
  from: number;
  to: number;
}

/** What a row renders, left to right: a block (its index) or a spacer */
export type RowPart = number | RowGap;

/**
 * The px from one block's start to the next in a row that scrolls. Integer blocks have their right
 * border inside their minimum width; a colour block (four byte columns) has it outside, and the
 * last block has none.
 */
export function blockPitch(type: BlockType, bits: number): number {
  return type === 'color32' ? 4 * BYTE_MIN_WIDTH + 1 : blockMinWidth(bits);
}

/** The width of the blocks `from` to `to - 1` of a row of `count` blocks that scrolls */
export function blocksWidth(
  type: BlockType,
  bits: number,
  count: number,
  from: number,
  to: number
): number {
  const lastWithoutBorder = type === 'color32' && to === count && to > from ? 1 : 0;
  return (to - from) * blockPitch(type, bits) - lastWithoutBorder;
}

/** The row's minimum width: the content width of a row that scrolls */
export function rowMinWidth(type: BlockType, bits: number, count: number): number {
  return blocksWidth(type, bits, count, 0, count);
}

/**
 * The blocks to render for a scroll position and the scroller's width: those in view plus
 * `ROW_OVERSCAN` either side, or all when the row fits
 */
export function rowWindow(
  type: BlockType,
  bits: number,
  count: number,
  scrollLeft: number,
  clientWidth: number
): RowWindow {
  const last = count - 1;

  if (count <= 0 || clientWidth >= rowMinWidth(type, bits, count)) {
    return { first: 0, last };
  }

  const pitch = blockPitch(type, bits);
  const left = Math.max(0, scrollLeft);
  const firstInView = Math.floor(left / pitch);
  const lastInView = Math.ceil((left + clientWidth) / pitch) - 1;
  const clamp = (i: number) => Math.min(last, Math.max(0, i));

  return {
    first: clamp(firstInView - ROW_OVERSCAN),
    last: clamp(Math.max(firstInView, lastInView) + ROW_OVERSCAN),
  };
}

export function sameWindow(a: RowWindow, b: RowWindow): boolean {
  return a.first === b.first && a.last === b.last;
}

/**
 * The row's parts: the window's blocks, plus `keep` (the focused block, so it keeps its DOM focus
 * and typed text) wherever it is, with a spacer for each run of blocks in between
 */
export function rowParts(
  count: number,
  { first, last }: RowWindow,
  keep?: number | null
): RowPart[] {
  const shown = new Set<number>();

  for (let i = Math.max(0, first); i <= Math.min(last, count - 1); i++) {
    shown.add(i);
  }
  if (keep !== undefined && keep !== null && keep >= 0 && keep < count) {
    shown.add(keep);
  }

  const parts: RowPart[] = [];
  let gapFrom: number | null = null;

  for (let i = 0; i < count; i++) {
    if (shown.has(i)) {
      if (gapFrom !== null) {
        parts.push({ from: gapFrom, to: i });
        gapFrom = null;
      }
      parts.push(i);
    } else if (gapFrom === null) {
      gapFrom = i;
    }
  }
  if (gapFrom !== null) {
    parts.push({ from: gapFrom, to: count });
  }

  return parts;
}
