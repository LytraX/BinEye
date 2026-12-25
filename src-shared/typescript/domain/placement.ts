/**
 * Where a node created by a click goes: a free spot near the top-left corner of the visible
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

export const DEFAULT_MARGIN = 20;
const DEFAULT_PADDING = 30;
const DEFAULT_STEP = 40;
/** How far from the preferred spot one that suits is looked for */
const SUITS_RINGS = 25;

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

/** Whether a rectangle lies over another, any part of it */
export const rectsOverlap = (a: Rect, b: Rect): boolean => overlaps(a.x, a.y, a, b, 0);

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

/**
 * The spot nearest `preferred` (a top-left corner) where a node of `size` overlaps none of
 * `existing` (with `margin`): the preferred spot itself, else the spots of a `step` grid around it,
 * in square rings, the nearest first, then the higher, then the one further left. Spots with the
 * whole node inside `within` (the visible area) come first; when none is free, any spot.
 * With `direction: 'down'`, keep the preferred x and move below each overlapping rectangle
 * until the node fits with the requested margin. With `suits`, a free spot it accepts comes before a
 * nearer one it doesn't, where there is one within `SUITS_RINGS` rings.
 */
export function findFreeNear(
  size: { width: number; height: number },
  existing: readonly Rect[],
  preferred: { x: number; y: number },
  {
    margin = DEFAULT_MARGIN,
    step = DEFAULT_STEP,
    within,
    direction,
    suits,
  }: PlacementOptions &
    (
      | { direction?: undefined; within?: Bounds; suits?: (x: number, y: number) => boolean }
      | { direction: 'down'; within?: never; suits?: never }
    ) = {}
): { x: number; y: number } {
  const isFree = (x: number, y: number) =>
    !existing.some(rect => overlaps(x, y, size, rect, margin));
  if (direction === 'down') {
    const { x } = preferred;
    let { y } = preferred;
    for (const rect of [...existing].sort((a, b) => a.y - b.y)) {
      if (overlaps(x, y, size, rect, margin)) y = rect.y + rect.height + margin;
    }
    return { x, y };
  }
  const inside = (x: number, y: number) =>
    !within ||
    (x >= within.left &&
      y >= within.top &&
      x + size.width <= within.right &&
      y + size.height <= within.bottom);
  const passes = (within ? [true, false] : [false]).map(seen => ({ seen, suited: false }));
  if (suits) passes.unshift(...passes.map(({ seen }) => ({ seen, suited: true })));
  for (const { seen, suited } of passes) {
    const ok = (x: number, y: number) =>
      isFree(x, y) && (!seen || inside(x, y)) && (!suited || !!suits?.(x, y));
    if (ok(preferred.x, preferred.y)) return preferred;
    for (let ring = 1; ring <= (suited ? SUITS_RINGS : 60); ring++) {
      const spots: { x: number; y: number; distance: number }[] = [];
      for (let j = -ring; j <= ring; j++) {
        const columns = Math.abs(j) === ring ? range(-ring, ring) : [-ring, ring];
        for (const i of columns) {
          spots.push({
            x: preferred.x + i * step,
            y: preferred.y + j * step,
            distance: Math.hypot(i, j),
          });
        }
      }
      spots.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
      const free = spots.find(spot => ok(spot.x, spot.y));
      if (free) return { x: free.x, y: free.y };
    }
  }
  const bottom = Math.max(preferred.y, ...existing.map(rect => rect.y + rect.height + margin));
  return { x: preferred.x, y: bottom };
}

/** The room an agent's node is given beside the node it is wired to */
export const BESIDE_GAP = 80;

/**
 * Where a node would go for its wires: right of the node that feeds it, or left of the one it
 * feeds; with neither, right of everything, `apart` too
 */
export function besideWired(
  id: string,
  size: { width: number; height: number },
  others: ReadonlyMap<string, Rect>,
  edges: readonly { from: { node: string }; to: { node: string } }[],
  apart: readonly Rect[] = []
): { x: number; y: number } {
  const feeder = edges.find(e => e.to.node === id && others.has(e.from.node));
  if (feeder) {
    const from = others.get(feeder.from.node) as Rect;
    return { x: from.x + from.width + BESIDE_GAP, y: from.y };
  }
  const fed = edges.find(e => e.from.node === id && others.has(e.to.node));
  if (fed) {
    const to = others.get(fed.to.node) as Rect;
    return { x: to.x - size.width - BESIDE_GAP, y: to.y };
  }
  const rects = [...others.values(), ...apart];
  if (!rects.length) return { x: 0, y: 0 };
  return {
    x: Math.max(0, ...rects.map(r => r.x + r.width)) + BESIDE_GAP,
    y: Math.min(...rects.map(r => r.y)),
  };
}
