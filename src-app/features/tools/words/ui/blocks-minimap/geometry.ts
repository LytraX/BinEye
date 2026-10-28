/**
 * Minimap geometry: the boxes (as ratios of the content), the thumb, and scroll positions as
 * ratios of the scroll range. Pure functions, so the minimap reads the DOM only for the scroller's
 * own sizes and, for the vertical one, the rows' extents when their size changes.
 * Spec: docs/en/architecture/sheets/bits/BITS_SHEET.md ("Minimaps").
 */
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

/** One box of a minimap, as ratios 0–1 of the content's length */
export interface MinimapBox {
  type: BlockType;
  bits: BitIntResolution;
  position: number;
  size: number;
}

/** A child of the content, in px from the content's start */
export interface MinimapExtent {
  type: BlockType;
  bits: BitIntResolution;
  start: number;
}

/** The thumb's length and offset in px of the track */
export interface ThumbGeometry {
  size: number;
  offset: number;
}

export const MIN_THUMB_SIZE = 20;

/**
 * `count` boxes of the same size: a row's blocks all have `flex: 1` and the same minimum width,
 * so they share the row equally at any width
 */
export function uniformBoxes(type: BlockType, bits: BitIntResolution, count: number): MinimapBox[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => ({
    type,
    bits,
    position: index / count,
    size: 1 / count,
  }));
}

/**
 * Boxes from the children's starts (in order): each box reaches the next child's start, the last
 * one the end of the content (`length`). Positions are taken from the first child's start.
 */
export function boxesFromExtents(extents: readonly MinimapExtent[], length: number): MinimapBox[] {
  if (extents.length === 0 || length <= 0) {
    return [];
  }

  const origin = Math.min(...extents.map(({ start }) => start));

  return extents.map(({ type, bits, start }, i) => {
    const next = extents[i + 1];
    const position = start - origin;
    const size = next ? next.start - start : length - position;

    return { type, bits, position: position / length, size: size / length };
  });
}

/** Whether two box lists are the same boxes (so the old list can be kept) */
export function sameBoxes(a: readonly MinimapBox[], b: readonly MinimapBox[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (box, i) =>
        box.type === b[i].type &&
        box.bits === b[i].bits &&
        Math.abs(box.position - b[i].position) < 1e-6 &&
        Math.abs(box.size - b[i].size) < 1e-6
    )
  );
}

/** How far the content scrolls (px; 0 when it fits) */
export function scrollRange(scrollSize: number, clientSize: number): number {
  return Math.max(0, scrollSize - clientSize);
}

/** A scroll position as a ratio 0–1 of the range, or `null` when the content doesn't scroll */
export function pxToRatio(px: number, range: number): number | null {
  if (range <= 0) {
    return null;
  }
  return Math.min(1, Math.max(0, px / range));
}

/** A ratio of the range (`null`: the start) as a scroll position in px */
export function ratioToPx(ratio: number | null, range: number): number {
  if (ratio === null || range <= 0 || !Number.isFinite(ratio)) {
    return 0;
  }
  return Math.min(1, Math.max(0, ratio)) * range;
}

/**
 * The thumb: its length is the visible part of the content (at least `MIN_THUMB_SIZE`), its
 * offset the scroll position's ratio of the free track
 */
export function thumbGeometry(
  scrollPosition: number,
  scrollSize: number,
  clientSize: number,
  trackSize: number
): ThumbGeometry {
  const range = scrollRange(scrollSize, clientSize);

  if (range <= 0 || scrollSize <= 0) {
    return { size: trackSize, offset: 0 };
  }

  const size = Math.min(trackSize, Math.max(MIN_THUMB_SIZE, trackSize * (clientSize / scrollSize)));
  const offset = (pxToRatio(scrollPosition, range) ?? 0) * (trackSize - size);

  return { size, offset };
}

/** The scroll position for a thumb dragged to `offset` px of the track */
export function thumbOffsetToPx(
  offset: number,
  thumbSize: number,
  trackSize: number,
  range: number
): number {
  const free = trackSize - thumbSize;
  return free > 0 ? ratioToPx(offset / free, range) : 0;
}

/** The scroll position for a click at `point` px of the track */
export function trackPointToPx(point: number, trackSize: number, range: number): number {
  return trackSize > 0 ? ratioToPx(point / trackSize, range) : 0;
}
