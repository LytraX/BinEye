/**
 * The wire's curve (ports.ts, task 120 fix 3): the path drawn, its midpoint (where a chip sits), the
 * handles' lengths, and the shapes it keeps.
 */
import {
  CURVE,
  cubicAt,
  curveSegments,
  getCurvedPath,
  getCurveMidpoint,
  type Cubic,
} from './ports';

const OUT = 1; // relativeX of a port on a node's right edge (an output)
const IN = 0; // ... on its left edge (an input)

/** The cubics of a `d` string `getCurvedPath` writes: M x y C ... [C ...] */
function parse(d: string): Cubic[] {
  const n = (d.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);
  const cubics: Cubic[] = [];
  let at = { x: n[0], y: n[1] };
  for (let i = 2; i + 5 < n.length; i += 6) {
    const c: Cubic = [
      at,
      { x: n[i], y: n[i + 1] },
      { x: n[i + 2], y: n[i + 3] },
      { x: n[i + 4], y: n[i + 5] },
    ];
    cubics.push(c);
    at = c[3];
  }
  return cubics;
}

/** Points along the drawn path */
function sample(d: string, per = 2000) {
  return parse(d).flatMap(c => Array.from({ length: per + 1 }, (_, i) => cubicAt(c, i / per)));
}

const near = (p: { x: number; y: number }, points: { x: number; y: number }[]) =>
  Math.min(...points.map(q => Math.hypot(p.x - q.x, p.y - q.y)));

const CASES = {
  forward: [
    { x: 0, y: 0, relativeX: OUT },
    { x: 400, y: 200, relativeX: IN },
  ],
  backward: [
    { x: 400, y: 0, relativeX: OUT },
    { x: 60, y: 190, relativeX: IN },
  ],
  steep: [
    { x: 0, y: 0, relativeX: OUT },
    { x: 110, y: 300, relativeX: IN },
  ],
  almostStraight: [
    { x: 0, y: 100, relativeX: OUT },
    { x: 360, y: 106, relativeX: IN },
  ],
  preview: [
    { x: 300, y: 0, relativeX: OUT },
    { x: 80, y: 200 },
  ],
} as const;

describe('the wire’s curve', () => {
  it.each(Object.entries(CASES))('%s: the midpoint lies on the drawn path', (_, [from, to]) => {
    const d = getCurvedPath(from, to);
    expect(near(getCurveMidpoint(from, to), sample(d))).toBeLessThan(0.5);
  });

  it('a forward wire is one cubic; a backward one (and the preview behind) an S of two', () => {
    expect(curveSegments(...CASES.forward)).toHaveLength(1);
    expect(curveSegments(...CASES.steep)).toHaveLength(1);
    expect(curveSegments(...CASES.backward)).toHaveLength(2);
    expect(curveSegments(...CASES.preview)).toHaveLength(2);
    expect(getCurvedPath(...CASES.backward).match(/C/g)).toHaveLength(2);
  });

  it('the S has no corner at its join: the handles there are opposite and equal', () => {
    const [a, b] = curveSegments(...CASES.backward);
    const join = a[3];
    expect(b[0]).toEqual(join);
    expect(join.x - a[2].x).toBeCloseTo(b[1].x - join.x, 9);
    expect(join.y - a[2].y).toBeCloseTo(b[1].y - join.y, 9);
  });

  it('the port handles stay within the floor and the cap, horizontal, on the ports’ sides', () => {
    const shapes = [
      ...Object.values(CASES),
      [
        { x: 0, y: 0, relativeX: OUT },
        { x: 20, y: 5, relativeX: IN },
      ],
      [
        { x: 0, y: 0, relativeX: OUT },
        { x: 3000, y: 2000, relativeX: IN },
      ],
      [
        { x: 2000, y: 0, relativeX: OUT },
        { x: 0, y: 1500, relativeX: IN },
      ],
    ] as const;
    for (const [from, to] of shapes) {
      const segments = curveSegments(from, to);
      const first = segments[0];
      const last = segments[segments.length - 1];
      const start = first[1].x - first[0].x;
      const end = last[2].x - last[3].x;
      expect(first[1].y).toBe(first[0].y);
      expect(last[2].y).toBe(last[3].y);
      expect(start).toBeGreaterThanOrEqual(CURVE.min);
      expect(start).toBeLessThanOrEqual(CURVE.max);
      expect(-end).toBeGreaterThanOrEqual(CURVE.min);
      expect(-end).toBeLessThanOrEqual(CURVE.max);
    }
  });

  it('a long steep wire leaves its port in a wide arc, not a stub', () => {
    const [[p0, p1]] = curveSegments(
      { x: 0, y: 0, relativeX: OUT },
      { x: 60, y: 500, relativeX: IN }
    );
    // The horizontal distance alone gave 30 px
    expect(p1.x - p0.x).toBeGreaterThan(200);
  });

  it('a short forward wire keeps its shape: no bulge, as before', () => {
    const from = { x: 0, y: 0, relativeX: OUT };
    const to = { x: 90, y: 15, relativeX: IN };
    // The curve before task 120 fix 3: handles of min(|dx| / 2, 100)
    const old: Cubic = [
      { x: 0, y: 0 },
      { x: 45, y: 0 },
      { x: 45, y: 15 },
      { x: 90, y: 15 },
    ];
    const was = Array.from({ length: 201 }, (_, i) => cubicAt(old, i / 200));
    for (const p of sample(getCurvedPath(from, to), 200)) {
      expect(near(p, was)).toBeLessThan(1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(15);
    }
  });

  it('an almost straight wire stays between its ends’ heights', () => {
    for (const p of sample(getCurvedPath(...CASES.almostStraight), 400)) {
      expect(p.y).toBeGreaterThanOrEqual(100);
      expect(p.y).toBeLessThanOrEqual(106);
    }
  });

  it('a port on the left edge sends its handle left; the preview’s pointer faces the start', () => {
    const [[, p1]] = curveSegments(
      { x: 100, y: 0, relativeX: IN },
      { x: 0, y: 100, relativeX: OUT }
    );
    expect(p1.x).toBeLessThan(100);
    const [[, q1, q2, q3]] = curveSegments({ x: 0, y: 0, relativeX: OUT }, { x: 300, y: 50 });
    expect(q1.x).toBeGreaterThan(0);
    expect(q2.x).toBeLessThan(q3.x);
  });
});
