import { partnerOf, patchLines, withEndsMatched, withFirstLines, withPair } from './diff-text';

// The first lines the diff kept equal become a change of both; worked out by hand
describe('withFirstLines', () => {
  it('adds the two first lines when no hunk has them', () => {
    expect(withFirstLines([{ a: 4, an: 1, b: 4, bn: 1 }])).toEqual([
      { a: 0, an: 1, b: 0, bn: 1 },
      { a: 4, an: 1, b: 4, bn: 1 },
    ]);
  });

  it('keeps a first hunk that already changes both first lines', () => {
    expect(withFirstLines([{ a: 0, an: 2, b: 0, bn: 1 }])).toEqual([{ a: 0, an: 2, b: 0, bn: 1 }]);
  });

  it('takes in the line kept equal after lines added at the start', () => {
    // B's lines 0 and 1 added before A's 0, which the diff paired with B's 2
    expect(withFirstLines([{ a: 0, an: 0, b: 0, bn: 2 }])).toEqual([{ a: 0, an: 1, b: 0, bn: 3 }]);
  });

  it('takes in the line kept equal after lines removed at the start', () => {
    expect(withFirstLines([{ a: 0, an: 3, b: 0, bn: 0 }])).toEqual([{ a: 0, an: 4, b: 0, bn: 1 }]);
  });

  it('joins a hunk that the widened one reaches, and leaves one next to it', () => {
    expect(
      withFirstLines([
        { a: 0, an: 0, b: 0, bn: 1 },
        { a: 1, an: 1, b: 2, bn: 1 },
      ])
    ).toEqual([
      { a: 0, an: 1, b: 0, bn: 2 },
      { a: 1, an: 1, b: 2, bn: 1 },
    ]);
    expect(
      withFirstLines([
        { a: 0, an: 0, b: 0, bn: 1 },
        { a: 0, an: 1, b: 1, bn: 0 },
      ])
    ).toEqual([{ a: 0, an: 1, b: 0, bn: 2 }]);
  });
});

// A BOM is part of its side's first line; worked out by hand
describe('patchLines', () => {
  const lines = { a: 3, b: 3 };

  it('keeps first lines with a BOM each, or none, as the diff paired them', () => {
    const hunks = [{ a: 1, an: 1, b: 1, bn: 1 }];
    expect(patchLines(hunks, lines, { a: 'bom', b: 'bom' }).hunks).toEqual(hunks);
    expect(patchLines(hunks, lines, { a: 'none', b: 'none' }).hunks).toEqual(hunks);
  });

  it('takes in first lines paired when only one has a BOM', () => {
    expect(patchLines([], lines, { a: 'bom', b: 'none' }).hunks).toEqual([
      { a: 0, an: 1, b: 0, bn: 1 },
    ]);
  });

  it('takes in a first line with a BOM that the diff paired with a later line', () => {
    // A's line 0 removed, its line 1 kept equal with B's line 0, which has the BOM
    expect(patchLines([{ a: 0, an: 1, b: 0, bn: 0 }], lines, { a: 'bom', b: 'bom' }).hunks).toEqual(
      [{ a: 0, an: 2, b: 0, bn: 1 }]
    );
    // B's first line is added with its BOM; A's, without one, is kept equal with B's line 1
    expect(
      patchLines([{ a: 0, an: 0, b: 0, bn: 1 }], lines, { a: 'none', b: 'bom' }).hunks
    ).toEqual([{ a: 0, an: 0, b: 0, bn: 1 }]);
  });

  it('gives a side that is a BOM alone one line, changed unless the other is one too', () => {
    expect(
      patchLines([{ a: 0, an: 3, b: 0, bn: 0 }], { a: 3, b: 0 }, { a: 'bom', b: 'alone' })
    ).toEqual({
      hunks: [{ a: 0, an: 3, b: 0, bn: 1 }],
      lines: { a: 3, b: 1 },
    });
    expect(patchLines([], { a: 0, b: 0 }, { a: 'none', b: 'alone' })).toEqual({
      hunks: [{ a: 0, an: 0, b: 0, bn: 1 }],
      lines: { a: 0, b: 1 },
    });
    expect(patchLines([], { a: 0, b: 0 }, { a: 'alone', b: 'alone' })).toEqual({
      hunks: [],
      lines: { a: 1, b: 1 },
    });
  });
});

describe('partnerOf', () => {
  // A's lines 1 and 2 removed; B's line 3 added before A's line 5 (lines from 0)
  const hunks = [
    { a: 1, an: 2, b: 1, bn: 0 },
    { a: 5, an: 0, b: 3, bn: 1 },
  ];

  it.each([
    ['a', 0, 0],
    ['a', 1, null],
    ['a', 2, null],
    ['a', 3, 1],
    ['a', 4, 2],
    ['a', 5, 4],
    ['b', 0, 0],
    ['b', 1, 3],
    ['b', 2, 4],
    ['b', 3, null],
    ['b', 4, 5],
  ] as const)('%s line %i pairs with %p', (side, n, partner) => {
    expect(partnerOf(hunks, side, n)).toBe(partner);
  });
});

describe('withPair', () => {
  it('adds a pair apart from the hunks as its own hunk, in order', () => {
    expect(withPair([{ a: 0, an: 1, b: 0, bn: 1 }], 2, 2)).toEqual([
      { a: 0, an: 1, b: 0, bn: 1 },
      { a: 2, an: 1, b: 2, bn: 1 },
    ]);
  });

  it('joins a pair right after a hunk to it', () => {
    expect(withPair([{ a: 0, an: 1, b: 0, bn: 1 }], 1, 1)).toEqual([{ a: 0, an: 2, b: 0, bn: 2 }]);
  });

  it('joins a pair right before an insertion to it', () => {
    expect(withPair([{ a: 2, an: 0, b: 2, bn: 1 }], 1, 1)).toEqual([{ a: 1, an: 1, b: 1, bn: 2 }]);
  });

  it('joins a pair between two hunks to both', () => {
    const hunks = [
      { a: 0, an: 1, b: 0, bn: 0 },
      { a: 2, an: 0, b: 1, bn: 1 },
    ];
    expect(withPair(hunks, 1, 0)).toEqual([{ a: 0, an: 2, b: 0, bn: 2 }]);
  });
});

describe('withEndsMatched', () => {
  it('leaves a pair of last lines both without a line break as context', () => {
    // "a\nb" and "A\nb"
    const hunks = [{ a: 0, an: 1, b: 0, bn: 1 }];
    expect(withEndsMatched(hunks, { a: 2, b: 2 }, { a: true, b: true })).toEqual(hunks);
  });

  it('takes in a pair whose B line has no line break and A line has one', () => {
    // "a\nb\n" and "a\nb", kept equal by a Diff that ignores line endings
    expect(withEndsMatched([], { a: 2, b: 2 }, { a: false, b: true })).toEqual([
      { a: 1, an: 1, b: 1, bn: 1 },
    ]);
  });

  it("takes A's last line without a line break into the insertion after it", () => {
    // "a\nx" and "a\nx\ny\n": "x" is removed and "x\n", "y\n" added
    const hunks = [{ a: 2, an: 0, b: 2, bn: 1 }];
    expect(withEndsMatched(hunks, { a: 2, b: 3 }, { a: true, b: false })).toEqual([
      { a: 1, an: 1, b: 1, bn: 2 },
    ]);
  });

  it('takes in a pair whose A line is the last and B line is not', () => {
    // "a\nb" and "a\nb\nc": B's "b\n" ends with a line break, A's "b" without
    const hunks = [{ a: 2, an: 0, b: 2, bn: 1 }];
    expect(withEndsMatched(hunks, { a: 2, b: 3 }, { a: true, b: true })).toEqual([
      { a: 1, an: 1, b: 1, bn: 2 },
    ]);
  });

  it('changes nothing when the last line is in a hunk already', () => {
    // "a\nb" and "a\nc\n"
    const hunks = [{ a: 1, an: 1, b: 1, bn: 1 }];
    expect(withEndsMatched(hunks, { a: 2, b: 2 }, { a: true, b: false })).toEqual(hunks);
  });

  it('changes nothing for an empty side', () => {
    expect(
      withEndsMatched([{ a: 0, an: 0, b: 0, bn: 1 }], { a: 0, b: 1 }, { a: true, b: true })
    ).toEqual([{ a: 0, an: 0, b: 0, bn: 1 }]);
  });
});
