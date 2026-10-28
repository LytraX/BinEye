import {
  boxesFromExtents,
  MIN_THUMB_SIZE,
  pxToRatio,
  ratioToPx,
  sameBoxes,
  scrollRange,
  thumbGeometry,
  thumbOffsetToPx,
  trackPointToPx,
  uniformBoxes,
} from './geometry';

describe('uniformBoxes', () => {
  it('shares the row equally between its blocks', () => {
    expect(uniformBoxes('integer', 16, 4)).toEqual([
      { type: 'integer', bits: 16, position: 0, size: 0.25 },
      { type: 'integer', bits: 16, position: 0.25, size: 0.25 },
      { type: 'integer', bits: 16, position: 0.5, size: 0.25 },
      { type: 'integer', bits: 16, position: 0.75, size: 0.25 },
    ]);
  });

  it('covers the row at 1024 bits (128 blocks of 8 bits)', () => {
    const boxes = uniformBoxes('integer', 8, 128);
    expect(boxes).toHaveLength(128);
    expect(boxes[127].position + boxes[127].size).toBeCloseTo(1, 10);
  });

  it('has no boxes for an empty row', () => {
    expect(uniformBoxes('color32', 32, 0)).toEqual([]);
  });
});

describe('boxesFromExtents', () => {
  it('extends each box to the next start and the last one to the end', () => {
    // Rows at 8 px padding: 100, 60 and 40 px high with 8 px margins, content 232 px
    const boxes = boxesFromExtents(
      [
        { type: 'integer', bits: 64, start: 8 },
        { type: 'integer', bits: 32, start: 116 },
        { type: 'color32', bits: 32, start: 184 },
      ],
      232
    );
    expect(boxes.map(b => [b.type, b.bits])).toEqual([
      ['integer', 64],
      ['integer', 32],
      ['color32', 32],
    ]);
    expect(boxes[0].position).toBe(0);
    expect(boxes[0].size).toBeCloseTo(108 / 232);
    expect(boxes[1].position).toBeCloseTo(108 / 232);
    expect(boxes[1].size).toBeCloseTo(68 / 232);
    expect(boxes[2].position).toBeCloseTo(176 / 232);
    expect(boxes[2].size).toBeCloseTo((232 - 176) / 232);
  });

  it('is empty without children or length', () => {
    expect(boxesFromExtents([], 100)).toEqual([]);
    expect(boxesFromExtents([{ type: 'integer', bits: 8, start: 0 }], 0)).toEqual([]);
  });
});

describe('sameBoxes', () => {
  it('compares type, bits, position and size', () => {
    const a = uniformBoxes('integer', 8, 8);
    expect(sameBoxes(a, uniformBoxes('integer', 8, 8))).toBe(true);
    expect(sameBoxes(a, uniformBoxes('integer', 8, 4))).toBe(false);
    expect(sameBoxes(a, uniformBoxes('integer', 16, 8))).toBe(false);
    expect(
      sameBoxes(
        a,
        a.map(b => ({ ...b, size: b.size + 0.01 }))
      )
    ).toBe(false);
  });
});

describe('scroll positions', () => {
  it('has no range when the content fits', () => {
    expect(scrollRange(1000, 1200)).toBe(0);
    expect(scrollRange(17920, 1500)).toBe(16420);
  });

  it('converts px and ratios of the range both ways', () => {
    expect(pxToRatio(8210, 16420)).toBe(0.5);
    expect(ratioToPx(0.5, 16420)).toBe(8210);
    for (const ratio of [0, 0.123, 0.5, 0.999, 1]) {
      expect(pxToRatio(ratioToPx(ratio, 3000), 3000)).toBeCloseTo(ratio, 10);
    }
  });

  it('clamps to the range', () => {
    expect(pxToRatio(-10, 100)).toBe(0);
    expect(pxToRatio(150, 100)).toBe(1);
    expect(ratioToPx(1.5, 100)).toBe(100);
    expect(ratioToPx(-1, 100)).toBe(0);
  });

  it('has no ratio without a range; a missing ratio is the start', () => {
    expect(pxToRatio(0, 0)).toBeNull();
    expect(ratioToPx(0.7, 0)).toBe(0);
    expect(ratioToPx(null, 100)).toBe(0);
    expect(ratioToPx(Number.NaN, 100)).toBe(0);
  });
});

describe('thumbGeometry', () => {
  it('is the visible part of the content, offset by the scroll ratio', () => {
    // 1,000 px visible of 4,000, on a 400 px track: a 100 px thumb over 300 px of free track
    expect(thumbGeometry(0, 4000, 1000, 400)).toEqual({ size: 100, offset: 0 });
    expect(thumbGeometry(1500, 4000, 1000, 400)).toEqual({ size: 100, offset: 150 });
    expect(thumbGeometry(3000, 4000, 1000, 400)).toEqual({ size: 100, offset: 300 });
  });

  it('keeps a minimum size', () => {
    expect(thumbGeometry(0, 17920, 300, 300).size).toBe(MIN_THUMB_SIZE);
  });

  it('fills the track when the content fits', () => {
    expect(thumbGeometry(0, 800, 1000, 400)).toEqual({ size: 400, offset: 0 });
  });
});

describe('track input', () => {
  it('maps a thumb offset back to the scroll position', () => {
    expect(thumbOffsetToPx(150, 100, 400, 3000)).toBe(1500);
    expect(thumbOffsetToPx(0, 400, 400, 3000)).toBe(0);
  });

  it('jumps to the clicked ratio of the track', () => {
    expect(trackPointToPx(100, 400, 3000)).toBe(750);
    expect(trackPointToPx(100, 0, 3000)).toBe(0);
  });
});
