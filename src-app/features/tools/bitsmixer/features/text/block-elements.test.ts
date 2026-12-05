import { blockElementRects, fillBlockElement } from './block-elements';

describe('block elements drawn as their cells', () => {
  it('gives the halves, the eighths and the quadrants', () => {
    expect(blockElementRects('▀')).toEqual([[0, 0, 1, 0.5]]);
    expect(blockElementRects('▄')).toEqual([[0, 0.5, 1, 1]]);
    expect(blockElementRects('█')).toEqual([[0, 0, 1, 1]]);
    expect(blockElementRects('▁')).toEqual([[0, 7 / 8, 1, 1]]);
    expect(blockElementRects('▇')).toEqual([[0, 1 / 8, 1, 1]]);
    expect(blockElementRects('▉')).toEqual([[0, 0, 7 / 8, 1]]);
    expect(blockElementRects('▌')).toEqual([[0, 0, 0.5, 1]]);
    expect(blockElementRects('▏')).toEqual([[0, 0, 1 / 8, 1]]);
    expect(blockElementRects('▐')).toEqual([[0.5, 0, 1, 1]]);
    expect(blockElementRects('▔')).toEqual([[0, 0, 1, 1 / 8]]);
    expect(blockElementRects('▕')).toEqual([[7 / 8, 0, 1, 1]]);
    expect(blockElementRects('▖')).toEqual([[0, 0.5, 0.5, 1]]);
    expect(blockElementRects('▚')).toEqual([
      [0, 0, 0.5, 0.5],
      [0.5, 0.5, 1, 1],
    ]);
    expect(blockElementRects('▟')).toEqual([
      [0.5, 0, 1, 0.5],
      [0, 0.5, 0.5, 1],
      [0.5, 0.5, 1, 1],
    ]);
  });

  it('leaves the shades and every other character to the font', () => {
    for (const t of ['░', '▒', '▓', 'A', ' ', '■', '▀▀', ''])
      expect(blockElementRects(t)).toBeNull();
  });

  it('snaps each edge to a whole pixel, so neighbours meet with no seam', () => {
    const rects: number[][] = [];
    const ctx = { fillRect: (...r: number[]) => void rects.push(r) };
    // Two upper halves side by side at a fractional advance, on a 17 px line
    const cw = 7.23;
    expect(fillBlockElement(ctx, '▀', 10, 3, cw, 17)).toBe(true);
    expect(fillBlockElement(ctx, '▀', 10 + cw, 3, cw, 17)).toBe(true);
    expect(rects).toEqual([
      [10, 3, 7, 9],
      [17, 3, 7, 9],
    ]);
    // The lower half meets the upper one, and the next line's upper half meets it
    rects.length = 0;
    fillBlockElement(ctx, '▄', 10, 3, cw, 17);
    fillBlockElement(ctx, '▀', 10, 20, cw, 17);
    expect(rects).toEqual([
      [10, 12, 7, 8],
      [10, 20, 7, 9],
    ]);
    expect(fillBlockElement(ctx, 'x', 0, 0, cw, 17)).toBe(false);
  });
});
