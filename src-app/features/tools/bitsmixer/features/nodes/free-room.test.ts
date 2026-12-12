import { FREE_ROOM_GAP, freeRoomBelow } from './free-room';

const self = { x: 100, y: 100, width: 600, height: 150 };

describe('freeRoomBelow', () => {
  it('is unbounded with nothing below', () => {
    expect(freeRoomBelow(self, [])).toBe(Infinity);
  });

  it('is the distance to the nearest node below, less the gap', () => {
    const near = { x: 120, y: 400, width: 300, height: 100 };
    const far = { x: 120, y: 700, width: 300, height: 100 };
    expect(freeRoomBelow(self, [far, near])).toBe(400 - FREE_ROOM_GAP - 250);
  });

  it('ignores nodes beside it, above it and level with its top', () => {
    const beside = { x: 720, y: 260, width: 300, height: 100 };
    const above = { x: 100, y: 0, width: 300, height: 50 };
    const level = { x: 300, y: 100, width: 100, height: 400 };
    expect(freeRoomBelow(self, [beside, above, level])).toBe(Infinity);
  });

  it('counts a node that overlaps only a little across', () => {
    const edge = { x: 690, y: 300, width: 300, height: 100 };
    expect(freeRoomBelow(self, [edge], 0)).toBe(50);
  });

  it('is negative when a node below already reaches into it', () => {
    const under = { x: 100, y: 200, width: 300, height: 100 };
    expect(freeRoomBelow(self, [under], 0)).toBe(-50);
  });
});
