import { findFreeNear, findFreePosition, Rect } from './placement';

// A 1000 × 600 visible area at the origin; the default padding (30), margin (20) and step (40)
const VISIBLE = { left: 0, top: 0, right: 1000, bottom: 600 };
const SIZE = { width: 200, height: 150 };
const PREFERRED = { x: 30, y: 30 };

/** Whether a node of SIZE at `at` keeps the margin from every rect */
function isClear(at: { x: number; y: number }, rects: Rect[], margin = 20) {
  return rects.every(
    r =>
      at.x >= r.x + r.width + margin ||
      at.x + SIZE.width + margin <= r.x ||
      at.y >= r.y + r.height + margin ||
      at.y + SIZE.height + margin <= r.y
  );
}

describe('findFreePosition', () => {
  it('takes the preferred spot (top-left of the visible area, inside its padding) when it is free', () => {
    expect(findFreePosition(SIZE, [], VISIBLE)).toEqual(PREFERRED);
    // Another node elsewhere doesn't matter
    expect(findFreePosition(SIZE, [{ x: 600, y: 300, width: 200, height: 150 }], VISIBLE)).toEqual(
      PREFERRED
    );
    // The visible area moved (panned): the spot moves with it
    expect(findFreePosition(SIZE, [], { left: -500, top: 200, right: 500, bottom: 800 })).toEqual({
      x: -470,
      y: 230,
    });
  });

  it('when the preferred spot is taken, the nearest free spot of the grid around it', () => {
    // A node on the preferred spot: 30..230 × 30..180. Clear of it (with the 20 px margin) is
    // y >= 200 (5 steps down: y = 230) or x >= 250 (6 steps right: x = 270); ring 5 comes first
    const taken = [{ x: 30, y: 30, width: 200, height: 150 }];
    const at = findFreePosition(SIZE, taken, VISIBLE);
    expect(at).toEqual({ x: 30, y: 230 });
    expect(isClear(at, taken)).toBe(true);
  });

  it('within a ring, the nearest spot first, then the higher one', () => {
    // A tall node on the preferred spot pushes right; a wide one pushes down. With both right and
    // down equally far, the higher (right) wins
    const wide = [{ x: 30, y: 30, width: 400, height: 60 }];
    expect(findFreePosition(SIZE, wide, VISIBLE)).toEqual({ x: 30, y: 110 });
    const square = [{ x: 30, y: 30, width: 60, height: 60 }];
    // Right (x 110) and down (y 110) are both 2 steps away: right is higher
    expect(findFreePosition(SIZE, square, VISIBLE)).toEqual({ x: 110, y: 30 });
  });

  it('in a crowded area, the first free spot that keeps the node visible and clear of every node', () => {
    // A row of nodes across the top, and a column down the left
    const crowded: Rect[] = [
      { x: 30, y: 30, width: 200, height: 150 },
      { x: 270, y: 30, width: 200, height: 150 },
      { x: 510, y: 30, width: 200, height: 150 },
      { x: 750, y: 30, width: 200, height: 150 },
      { x: 30, y: 220, width: 200, height: 150 },
      { x: 30, y: 410, width: 200, height: 150 },
    ];
    const at = findFreePosition(SIZE, crowded, VISIBLE);
    expect(isClear(at, crowded)).toBe(true);
    // Inside the visible area, less its padding
    expect(at.x).toBeGreaterThanOrEqual(30);
    expect(at.y).toBeGreaterThanOrEqual(30);
    expect(at.x + SIZE.width).toBeLessThanOrEqual(1000 - 30);
    expect(at.y + SIZE.height).toBeLessThanOrEqual(600 - 30);
    // The nearest such spot: just right of the column and below the row
    expect(at).toEqual({ x: 270, y: 230 });
  });

  it('when nothing in view is free, below the lowest node', () => {
    const full: Rect[] = [{ x: -100, y: -100, width: 1200, height: 800 }];
    expect(findFreePosition(SIZE, full, VISIBLE)).toEqual({ x: 30, y: 720 });
  });

  it('a node larger than the visible area still gets the preferred spot when it is free', () => {
    expect(findFreePosition({ width: 2000, height: 2000 }, [], VISIBLE)).toEqual(PREFERRED);
  });
});

describe('findFreeNear', () => {
  it('takes the preferred spot when it is free', () => {
    expect(findFreeNear(SIZE, [{ x: 400, y: 0, width: 100, height: 100 }], { x: 0, y: 0 })).toEqual(
      {
        x: 0,
        y: 0,
      }
    );
  });

  it('else the nearest spot clear of every node, in any direction (no visible area)', () => {
    const rects: Rect[] = [
      { x: 0, y: 0, width: 200, height: 150 },
      { x: 240, y: -200, width: 200, height: 400 },
    ];
    const at = findFreeNear(SIZE, rects, { x: 0, y: 0 });
    expect(isClear(at, rects)).toBe(true);
    // A ring's spots are tried nearest first: nothing nearer is clear
    const distance = Math.hypot(at.x, at.y);
    for (let i = -10; i <= 10; i++) {
      for (let j = -10; j <= 10; j++) {
        const spot = { x: i * 40, y: j * 40 };
        if (Math.hypot(spot.x, spot.y) < distance - 1e-9) expect(isClear(spot, rects)).toBe(false);
      }
    }
  });

  it('moves straight down past overlapping nodes and keeps the margin', () => {
    const rects = [
      { x: 0, y: 185, width: 200, height: 75.5 },
      { x: 0, y: 0, width: 200, height: 140 },
      { x: 220, y: 0, width: 200, height: 900 },
    ];
    expect(findFreeNear(SIZE, rects, { x: 0, y: 0 }, { direction: 'down' })).toEqual({
      x: 0,
      y: 280.5,
    });
  });

  it('a spot inside the visible area first, when one is free', () => {
    const rects: Rect[] = [{ x: 0, y: 0, width: 200, height: 150 }];
    const within = { left: -20, top: -20, right: 1000, bottom: 600 };
    const at = findFreeNear(SIZE, rects, { x: 0, y: 0 }, { within });
    expect(isClear(at, rects)).toBe(true);
    expect(at.x >= within.left && at.y >= within.top).toBe(true);
    expect(at.x + SIZE.width <= within.right && at.y + SIZE.height <= within.bottom).toBe(true);
  });

  it('takes the nearest free spot that suits, and any free one where none near does', () => {
    const right = (x: number) => x >= 100;
    expect(findFreeNear(SIZE, [], { x: 0, y: 0 }, { suits: right })).toEqual({ x: 120, y: 0 });
    expect(findFreeNear(SIZE, [], { x: 0, y: 0 }, { suits: () => false })).toEqual({ x: 0, y: 0 });
  });
});
