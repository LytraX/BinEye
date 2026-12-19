import { curveBetween, curveCrosses, type Curve } from './wire-curve';

// A level line from 0, 100 to 300, 100
const LEVEL: Curve = [
  { x: 0, y: 100 },
  { x: 100, y: 100 },
  { x: 200, y: 100 },
  { x: 300, y: 100 },
];
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('a curve inside a rectangle', () => {
  it.each([
    ['one it goes through', rect(100, 50, 50, 100), true],
    ['one narrower than any of its steps', rect(147, 50, 2, 100), true],
    ['one it ends in', rect(290, 90, 50, 50), true],
    ['one above it', rect(100, 0, 50, 90), false],
    ['one whose edge it runs along', rect(100, 100, 50, 50), false],
    ['one past its end', rect(301, 50, 50, 100), false],
  ])('%s', (_, on, crosses) => {
    expect(curveCrosses(LEVEL, on)).toBe(crosses);
  });

  it('goes by the curve, not the square around it', () => {
    // From the bottom left to the top right: in the middle at 100, 100, never near a corner
    const rising: Curve = [
      { x: 0, y: 200 },
      { x: 100, y: 200 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
    ];
    expect(curveCrosses(rising, rect(90, 90, 20, 20))).toBe(true);
    expect(curveCrosses(rising, rect(0, 0, 60, 60))).toBe(false);
    expect(curveCrosses(rising, rect(140, 140, 60, 60))).toBe(false);
  });

  it('a wire between two ports begins and ends at them', () => {
    const [a, , , d] = curveBetween({ x: 10, y: 20, angle: 0 }, { x: 400, y: 90, angle: 180 });
    expect([a, d]).toEqual([
      { x: 10, y: 20 },
      { x: 400, y: 90 },
    ]);
  });
});
