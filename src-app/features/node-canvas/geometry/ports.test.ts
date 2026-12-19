import { defaultPortAngle, getCurvedPath, getCurveMidpoint } from '@shared/domain/wire-curve';

describe('the cubic with port angles', () => {
  it('draws what it always did when both ends are left and right', () => {
    // rule kept literally: min(|dx| × 0.5)
    expect(getCurvedPath({ x: 0, y: 0, angle: 0 }, { x: 200, y: 50, angle: 180 })).toBe(
      'M 0 0 C 100 0, 100 50, 200 50'
    );
    expect(getCurvedPath({ x: 0, y: 0, angle: 0 }, { x: 400, y: 0, angle: 180 })).toBe(
      'M 0 0 C 100 0, 300 0, 400 0'
    );
    expect(defaultPortAngle(1)).toBe(0);
    expect(defaultPortAngle(0)).toBe(180);
    expect(getCurvedPath({ x: 0, y: 0, relativeX: 1 }, { x: 200, y: 50, relativeX: 0 })).toBe(
      'M 0 0 C 100 0, 100 50, 200 50'
    );
  });

  it('points the handles along the sides: down from a bottom, up into a top', () => {
    // the length rule unchanged: |dx| is 100 here, so the handles are 50 long
    expect(getCurvedPath({ x: 0, y: 0, angle: 90 }, { x: 100, y: 200, angle: 270 })).toBe(
      'M 0 0 C 0 50, 100 150, 100 200'
    );
    // up out of a top side, back into a right one
    expect(getCurvedPath({ x: 0, y: 100, angle: 270 }, { x: 100, y: 0, angle: 0 })).toBe(
      'M 0 100 C 0 50, 150 0, 100 0'
    );
  });

  it('hooks a backward wire the way master does, the sides or no sides', () => {
    expect(getCurvedPath({ x: 200, y: 0, angle: 0 }, { x: 0, y: 50, angle: 180 })).toBe(
      'M 200 0 C 300 0, -100 50, 0 50'
    );
  });

  it('keeps a dragged wire’s free end opposite the start’s side', () => {
    // start on a bottom side, free end: the mirror of its normal, same length
    expect(getCurvedPath({ x: 0, y: 0, angle: 90 }, { x: 100, y: 200 })).toBe(
      'M 0 0 C 0 50, 100 150, 100 200'
    );
    expect(getCurvedPath({ x: 0, y: 0 }, { x: 200, y: 50 })).toBe('M 0 0 C 100 0, 100 50, 200 50');
  });

  it('still gives the midpoint of the very curve it draws', () => {
    const from = { x: 0, y: 0, angle: 90 as const };
    const to = { x: 100, y: 200, angle: 270 as const };
    // (from + 3·c1 + 3·c2 + to) / 8 for the handles above
    expect(getCurveMidpoint(from, to)).toEqual({ x: 50, y: 100 });
  });
});
