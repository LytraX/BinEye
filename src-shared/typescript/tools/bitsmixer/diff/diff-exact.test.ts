import { differenceOf, equalPairs, pairsDifference } from './diff-exact';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('differenceOf', () => {
  it.each([
    ['a\n', 'a\n', []],
    ['a\r\n', 'a\n', ['lineEndings']],
    ['a', 'a\n', ['lineEndings']],
    ['a b\n', 'ab\n', ['whitespace']],
    ['a\u00a0b\n', 'a\tb\n', ['whitespace']],
    ['Ab\n', 'aB\n', ['case']],
    ['A b\r\n', 'ab\n', ['lineEndings', 'whitespace', 'case']],
    ['a\n', 'b\n', null],
    ['a\r\n', 'b\n', null],
  ])('%j and %j differ in %j', (a, b, found) => {
    expect(differenceOf(bytes(a), bytes(b))).toEqual(found);
  });
});

describe('equalPairs', () => {
  it('gives the pairs around and between the hunks', () => {
    const hunks = [
      { a: 1, an: 1, b: 1, bn: 2 },
      { a: 3, an: 1, b: 4, bn: 0 },
    ];
    expect([...equalPairs(hunks, { a: 5, b: 5 })]).toEqual([
      [0, 0],
      [2, 3],
      [4, 4],
    ]);
  });

  it('gives none when a hunk covers both sides', () => {
    expect([...equalPairs([{ a: 0, an: 2, b: 0, bn: 1 }], { a: 2, b: 1 })]).toEqual([]);
  });
});

describe('pairsDifference', () => {
  function reader(a: string[], b: string[]) {
    const read: string[] = [];
    const line = (side: 'a' | 'b', n: number) => {
      read.push(`${side}${n}`);
      return Promise.resolve(bytes((side === 'a' ? a : b)[n]));
    };
    return { read, line };
  }

  it('finds no difference when the pairs are byte for byte the same', async () => {
    const { line } = reader(['a\n', 'x\n', 'c\n'], ['a\n', 'c\n']);
    const hunks = [{ a: 1, an: 1, b: 1, bn: 0 }];
    expect(await pairsDifference(hunks, { a: 3, b: 2 }, line, ['lineEndings'])).toEqual([]);
  });

  it('stops at the first pair once it found all that is ignored', async () => {
    const { read, line } = reader(['a\r\n', 'b\r\n', 'c\r\n'], ['a\n', 'b\n', 'c\n']);
    expect(await pairsDifference([], { a: 3, b: 3 }, line, ['lineEndings'])).toEqual([
      'lineEndings',
    ]);
    expect(read).toEqual(['a0', 'b0']);
  });

  it('reads on to find each kind', async () => {
    const { line } = reader(['a\n', 'B\n', 'c d\n'], ['a\n', 'b\n', 'cd\n']);
    expect(await pairsDifference([], { a: 3, b: 3 }, line, ['case', 'whitespace'])).toEqual([
      'case',
      'whitespace',
    ]);
  });

  it('gives null for a pair that differs in what a Diff does not ignore', async () => {
    const { line } = reader(['a\n', 'b\n'], ['a\n', 'c\n']);
    expect(await pairsDifference([], { a: 2, b: 2 }, line, ['case'])).toBeNull();
  });
});
