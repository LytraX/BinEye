/**
 * Where a node created from the toolbar goes: a free spot near the top-left corner of the visible
 * area. Pure (world coordinates in, a position out); a tool feeds it the engine's viewport and
 * measured node sizes (Words: `getOptimalNodePosition`, its calculator sheet's utils.ts).
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PlacementOptions {
  /** Space kept between the new node and the others */
  margin?: number;
  /** Space kept from the edges of the visible area */
  padding?: number;
  /** Distance between two candidate spots */
  step?: number;
}

const DEFAULT_MARGIN = 20;
const DEFAULT_PADDING = 30;
const DEFAULT_STEP = 40;

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, k) => from + k);
}

function overlaps(
  x: number,
  y: number,
  size: { width: number; height: number },
  rect: Rect,
  margin: number
) {
  return (
    x < rect.x + rect.width + margin &&
    x + size.width + margin > rect.x &&
    y < rect.y + rect.height + margin &&
    y + size.height + margin > rect.y
  );
}

/**
 * The top-left corner for a new node of `size`, not overlapping `existing` (with `margin`).
 *
 * - **Preferred spot:** the visible area's top-left corner, inside its padding.
 * - **When it is taken:** the spots of a `step` grid around it, in square rings (ring 1 is the 8
 *   spots one step away, ring 2 the 16 two steps away, ...); within a ring, the nearest first,
 *   then the higher, then the one further left. The first free spot wins. Only spots where the
 *   whole node is inside the visible area (less its padding) count.
 * - **When the visible area is full:** below the lowest node, at the preferred spot's `x`.
 */
export function findFreePosition(
  size: { width: number; height: number },
  existing: readonly Rect[],
  visible: Bounds,
  { margin = DEFAULT_MARGIN, padding = DEFAULT_PADDING, step = DEFAULT_STEP }: PlacementOptions = {}
): { x: number; y: number } {
  const left = visible.left + padding;
  const top = visible.top + padding;
  // The last spots that keep the whole node visible (the preferred spot when it doesn't fit)
  const right = Math.max(left, visible.right - padding - size.width);
  const bottom = Math.max(top, visible.bottom - padding - size.height);

  const isFree = (x: number, y: number) =>
    !existing.some(rect => overlaps(x, y, size, rect, margin));

  if (isFree(left, top)) return { x: left, y: top };

  // Rings around the preferred spot (it sits at the top-left corner, so only the steps right and
  // down are inside; the search is written for any preferred spot)
  const maxRing = Math.ceil(Math.max(right - left, bottom - top) / step);
  for (let ring = 1; ring <= maxRing; ring++) {
    const spots: { x: number; y: number; distance: number }[] = [];
    for (let j = -ring; j <= ring; j++) {
      // The top and bottom rows of the ring, and its two side spots in between
      const columns = Math.abs(j) === ring ? range(-ring, ring) : [-ring, ring];
      for (const i of columns) {
        const x = left + i * step;
        const y = top + j * step;
        if (x < left || x > right || y < top || y > bottom) continue;
        spots.push({ x, y, distance: Math.hypot(i, j) });
      }
    }
    spots.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
    const free = spots.find(spot => isFree(spot.x, spot.y));
    if (free) return { x: free.x, y: free.y };
  }

  // Nothing free in view: below every node, where there is always room
  const contentBottom = Math.max(top, ...existing.map(rect => rect.y + rect.height + margin));
  return { x: left, y: contentBottom };
}
