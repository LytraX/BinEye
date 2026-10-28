import {
  blockPitch,
  blocksWidth,
  rowMinWidth,
  rowParts,
  rowWindow,
  sameWindow,
} from './row-window';

describe('block widths', () => {
  it('gives every row of a sheet the same minimum width (the colour row: its borders more)', () => {
    // 1024 bits, as measured in the app: integer rows 17,920 px, the colour row 17,951 px
    for (const bits of [8, 16, 32, 64, 128, 256, 512, 1024]) {
      expect(rowMinWidth('integer', bits, 1024 / bits)).toBe(17920);
    }
    expect(rowMinWidth('color32', 32, 32)).toBe(17951);
    expect(blockPitch('integer', 8)).toBe(140);
    expect(blockPitch('color32', 32)).toBe(561);
  });

  it('measures runs of blocks; only the colour row last block has no border', () => {
    expect(blocksWidth('integer', 8, 128, 10, 20)).toBe(1400);
    expect(blocksWidth('integer', 8, 128, 120, 128)).toBe(1120);
    expect(blocksWidth('color32', 32, 32, 0, 4)).toBe(2244);
    expect(blocksWidth('color32', 32, 32, 28, 32)).toBe(2243);
    expect(blocksWidth('color32', 32, 32, 5, 5)).toBe(0);
  });
});

describe('rowWindow', () => {
  it('renders every block of a row that fits', () => {
    expect(rowWindow('integer', 8, 8, 0, 1490)).toEqual({ first: 0, last: 7 });
    expect(rowWindow('integer', 8, 8, 0, 1120)).toEqual({ first: 0, last: 7 });
    expect(rowWindow('integer', 1024, 1, 5000, 1490)).toEqual({ first: 0, last: 0 });
  });

  it('renders the blocks in view and one more either side', () => {
    // 8-bit row at 1024 bits: 140 px blocks, 1,490 px in view
    expect(rowWindow('integer', 8, 128, 0, 1490)).toEqual({ first: 0, last: 11 });
    expect(rowWindow('integer', 8, 128, 140, 1490)).toEqual({ first: 0, last: 12 });
    expect(rowWindow('integer', 8, 128, 141, 1490)).toEqual({ first: 0, last: 12 });
    expect(rowWindow('integer', 8, 128, 1400, 1490)).toEqual({ first: 9, last: 21 });
    // The end of the range
    expect(rowWindow('integer', 8, 128, 16430, 1490)).toEqual({ first: 116, last: 127 });
    // A block wider than the view
    expect(rowWindow('integer', 512, 2, 0, 1490)).toEqual({ first: 0, last: 1 });
    expect(rowWindow('integer', 256, 4, 9000, 1490)).toEqual({ first: 1, last: 3 });
    // Colour blocks, 561 px
    expect(rowWindow('color32', 32, 32, 561 * 10, 1490)).toEqual({ first: 9, last: 13 });
  });

  it('clamps positions outside the range', () => {
    expect(rowWindow('integer', 8, 128, -50, 1490)).toEqual({ first: 0, last: 11 });
    expect(rowWindow('integer', 8, 128, 99999, 1490)).toEqual({ first: 127, last: 127 });
  });

  it('compares windows', () => {
    expect(sameWindow({ first: 1, last: 3 }, { first: 1, last: 3 })).toBe(true);
    expect(sameWindow({ first: 1, last: 3 }, { first: 1, last: 4 })).toBe(false);
  });
});

describe('rowParts', () => {
  it('puts spacers around the window', () => {
    expect(rowParts(10, { first: 3, last: 5 })).toEqual([
      { from: 0, to: 3 },
      3,
      4,
      5,
      { from: 6, to: 10 },
    ]);
    expect(rowParts(4, { first: 0, last: 3 })).toEqual([0, 1, 2, 3]);
    expect(rowParts(4, { first: 0, last: 1 })).toEqual([0, 1, { from: 2, to: 4 }]);
  });

  it('keeps the focused block outside the window', () => {
    expect(rowParts(10, { first: 3, last: 4 }, 8)).toEqual([
      { from: 0, to: 3 },
      3,
      4,
      { from: 5, to: 8 },
      8,
      { from: 9, to: 10 },
    ]);
    expect(rowParts(10, { first: 3, last: 4 }, 0)).toEqual([
      0,
      { from: 1, to: 3 },
      3,
      4,
      { from: 5, to: 10 },
    ]);
    expect(rowParts(10, { first: 3, last: 4 }, 4)).toEqual([
      { from: 0, to: 3 },
      3,
      4,
      { from: 5, to: 10 },
    ]);
    expect(rowParts(10, { first: 3, last: 4 }, null)).toEqual([
      { from: 0, to: 3 },
      3,
      4,
      { from: 5, to: 10 },
    ]);
    expect(rowParts(10, { first: 3, last: 4 }, 12)).toEqual([
      { from: 0, to: 3 },
      3,
      4,
      { from: 5, to: 10 },
    ]);
  });
});
