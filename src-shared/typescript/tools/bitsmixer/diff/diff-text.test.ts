import { withFirstLines } from './diff-text';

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
