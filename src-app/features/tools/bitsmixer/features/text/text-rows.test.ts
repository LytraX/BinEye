import type { BlockLayout, TextRow } from './text-layout';
import { moveAnchor, rowsFrom } from './text-rows';

/** Blocks of n rows each, row r of block b at offset b * 1000 + r */
function blocks(...counts: number[]) {
  const ls: BlockLayout[] = counts.map((n, b) => ({
    block: b,
    rows: Array.from(
      { length: n },
      (_, r): TextRow => ({
        start: b * 1000 + r,
        end: b * 1000 + r + 1,
        cells: [],
        lineStart: true,
        newlinesBefore: r,
      })
    ),
    start: b * 1000,
    end: b * 1000 + n,
    newlines: n,
    provisional: false,
  }));
  return (b: number) => ls[b] ?? null;
}

describe("the text monitor's scroll position", () => {
  it('moves by rows across blocks, and stops at the ends', () => {
    const of = blocks(3, 2, 4);
    expect(moveAnchor({ block: 0, row: 1 }, 3, of, 2)).toEqual({ block: 1, row: 1 });
    expect(moveAnchor({ block: 0, row: 0 }, 100, of, 2)).toEqual({ block: 2, row: 3 });
    expect(moveAnchor({ block: 2, row: 1 }, -4, of, 2)).toEqual({ block: 0, row: 2 });
    expect(moveAnchor({ block: 1, row: 0 }, -100, of, 2)).toEqual({ block: 0, row: 0 });
  });

  it("stops where a block's layout isn't here yet", () => {
    const ls = blocks(3, 2, 4);
    const of = (b: number) => (b === 1 ? null : ls(b));
    expect(moveAnchor({ block: 0, row: 0 }, 10, of, 2)).toEqual({ block: 0, row: 2 });
    expect(moveAnchor({ block: 2, row: 0 }, -5, of, 2)).toEqual({ block: 2, row: 0 });
  });

  it('gathers the rows shown from blocks in turn', () => {
    const r = rowsFrom({ block: 0, row: 2 }, 4, blocks(3, 2, 4), 2);
    expect(r.rows.map(x => [x.block, x.index])).toEqual([
      [0, 2],
      [1, 0],
      [1, 1],
      [2, 0],
    ]);
  });

  it('fills the view at the end: the anchor moves up', () => {
    const r = rowsFrom({ block: 2, row: 3 }, 4, blocks(3, 2, 4), 2);
    expect(r.anchor).toEqual({ block: 2, row: 0 });
    expect(r.rows).toHaveLength(4);
    const end = rowsFrom({ block: 2, row: Infinity }, 5, blocks(3, 2, 4), 2);
    expect(end.anchor).toEqual({ block: 1, row: 1 });
    expect(end.rows.map(x => [x.block, x.index])[4]).toEqual([2, 3]);
  });

  it('shows what there is when the value is shorter than the view', () => {
    const r = rowsFrom({ block: 0, row: 0 }, 10, blocks(3), 0);
    expect(r.rows).toHaveLength(3);
    expect(r.anchor).toEqual({ block: 0, row: 0 });
  });
});
