import { goesDown, sidesOf } from './wire-sides';

// Drawn 300 by 170 at 100, 100: its right edge is 400, its bottom 270
const FROM = { x: 100, y: 100, width: 300, height: 170 };
const to = (x: number, y: number, width = 300, height = 170) => ({ x, y, width, height });

describe('the sides a wire takes by where its nodes are', () => {
  it.each([
    ['right under it', to(100, 350), true],
    ['under it, a little to the right', to(300, 350), true],
    ['under it, its left edge at the sender’s right edge', to(400, 350), true],
    ['under it, its left edge past the sender’s right edge', to(401, 350), false],
    ['under it and to the left', to(-500, 350), true],
    ['one pixel under its bottom', to(100, 271), true],
    ['touching its bottom', to(100, 270), false],
    ['beside it, to the right', to(480, 100), false],
    ['beside it, half lower', to(480, 200), false],
    ['over it', to(100, -200), false],
    ['to its left', to(-400, 100), false],
    ['in the same place', to(100, 100), false],
  ])('%s', (_, receiver, down) => {
    expect(goesDown(FROM, receiver)).toBe(down);
  });
});

it('a wire’s sides are said only where they aren’t the usual ones', () => {
  expect(sidesOf({})).toEqual({});
  expect(sidesOf({ fromTwin: true })).toEqual({ fromSide: 'bottom' });
  expect(sidesOf({ toTwin: true })).toEqual({ toSide: 'top' });
  expect(sidesOf({ fromTwin: true, toTwin: true })).toEqual({ fromSide: 'bottom', toSide: 'top' });
});
