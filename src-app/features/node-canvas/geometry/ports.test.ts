/**
 * The curve's sides (task 160): the master's single cubic and its handle length rule
 * (`min(|dx| × 0.5, 100)`) are unchanged; the sides only point the handles. Left and right —
 * every port that says no side — draw exactly what the canvas drew before.
 */
import {
  PORT_SIDES,
  defaultSide,
  getCurvedPath,
  getCurveMidpoint,
  sideNormal,
  turnSide,
} from './ports';

describe('sides (task 160)', () => {
  it('turn a quarter clockwise: left to top to right to bottom', () => {
    expect(PORT_SIDES.map(turnSide)).toEqual(['top', 'right', 'bottom', 'left']);
    expect(sideNormal('bottom')).toEqual({ x: 0, y: 1 });
    expect(sideNormal('top')).toEqual({ x: 0, y: -1 });
  });

  it('default to left and right by the port’s own x', () => {
    expect(defaultSide(0)).toBe('left');
    expect(defaultSide(1)).toBe('right');
  });
});

describe('the cubic with sides (task 160)', () => {
  it('draws what it always did when both ends are left and right', () => {
    // rule kept literally: min(|dx| × 0.5, 100)
    expect(getCurvedPath({ x: 0, y: 0, side: 'right' }, { x: 200, y: 50, side: 'left' })).toBe(
      'M 0 0 C 100 0, 100 50, 200 50'
    );
    expect(getCurvedPath({ x: 0, y: 0, side: 'right' }, { x: 400, y: 0, side: 'left' })).toBe(
      'M 0 0 C 100 0, 300 0, 400 0'
    );
    // without sides at all: right by the from's relative x, left by the to's, the same curve
    expect(getCurvedPath({ x: 0, y: 0, relativeX: 1 }, { x: 200, y: 50, relativeX: 0 })).toBe(
      'M 0 0 C 100 0, 100 50, 200 50'
    );
  });

  it('points the handles along the sides: down from a bottom, up into a top', () => {
    // the length rule unchanged: |dx| is 100 here, so the handles are 50 long
    expect(getCurvedPath({ x: 0, y: 0, side: 'bottom' }, { x: 100, y: 200, side: 'top' })).toBe(
      'M 0 0 C 0 50, 100 150, 100 200'
    );
    // up out of a top side, back into a right one
    expect(getCurvedPath({ x: 0, y: 100, side: 'top' }, { x: 100, y: 0, side: 'right' })).toBe(
      'M 0 100 C 0 50, 150 0, 100 0'
    );
  });

  it('hooks a backward wire the way master does, the sides or no sides', () => {
    expect(getCurvedPath({ x: 200, y: 0, side: 'right' }, { x: 0, y: 50, side: 'left' })).toBe(
      'M 200 0 C 300 0, -100 50, 0 50'
    );
  });

  it('keeps a dragged wire’s free end opposite the start’s side', () => {
    // start on a bottom side, free end: the mirror of its normal, same length
    expect(getCurvedPath({ x: 0, y: 0, side: 'bottom' }, { x: 100, y: 200 })).toBe(
      'M 0 0 C 0 50, 100 150, 100 200'
    );
    // both ends free: the old horizontal rule
    expect(getCurvedPath({ x: 0, y: 0 }, { x: 200, y: 50 })).toBe('M 0 0 C 100 0, 100 50, 200 50');
  });

  it('still gives the midpoint of the very curve it draws', () => {
    const from = { x: 0, y: 0, side: 'bottom' as const };
    const to = { x: 100, y: 200, side: 'top' as const };
    // (from + 3·c1 + 3·c2 + to) / 8 for the handles above
    expect(getCurveMidpoint(from, to)).toEqual({ x: 50, y: 100 });
  });
});
