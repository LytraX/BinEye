/** The stored form of the recent documents: what is read, what is damaged, what is newer */
import { adding, clearing, keeping, readRecent, RECENT_MOST, removing } from './recent-list';

const entry = { id: 'a1', path: 'C:\\Work\\a.bineye', tool: 'words', at: 1_797_000_000_000 };
const stored = (more: object) => JSON.stringify({ version: 1, keep: true, cleared: 0, ...more });
const add = (text: string | null, path: string, at: number, file?: string) =>
  adding(`id of ${path} at ${at}`, { path, ...(file ? { file } : {}), tool: 'words', at })(text);

describe('the stored list', () => {
  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['no JSON', '{"version":1,'],
    ['null', 'null'],
    ['a list', '[1]'],
    ['a number', '7'],
    ['documents that are no list', stored({ documents: { a: 1 } })],
    ['a newer version', stored({ version: 2, documents: [entry] })],
  ])('%s reads as an empty list', (_, text) => {
    expect(readRecent(text)).toEqual({ keep: true, cleared: 0, documents: [] });
  });

  it('keeps the entries it can read, each id once, and no more than the most', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...entry, id: `n${i}`, path: `/w/${i}` }));
    const damaged = [null, 7, {}, { ...entry, tool: 'paint' }, { ...entry, at: 'now' }];
    const { documents } = readRecent(stored({ documents: [...damaged, entry, entry, ...many] }));
    expect(documents).toHaveLength(RECENT_MOST);
    expect(documents.slice(0, 2).map(({ id }) => id)).toEqual(['a1', 'n0']);
  });

  it('a newer version’s list takes no document, and is replaced by the user’s clear only', () => {
    const newer = stored({ version: 2, documents: [entry] });
    expect(add(newer, '/w/b.bineye', entry.at + 1)).toBe(newer);
    expect(removing({ ...entry, tool: 'words' }, entry.at)(newer)).toBe(newer);
    expect(readRecent(clearing(entry.at + 1)(newer)).documents).toEqual([]);
  });

  it('a switch that is off keeps nothing, whatever is stored beside it', () => {
    expect(readRecent(stored({ keep: false, documents: [entry] })).documents).toEqual([]);
    const off = keeping(false, entry.at)(stored({ documents: [entry] }));
    expect(off).not.toContain('Work');
    expect(add(off, '/w/b.bineye', entry.at + 5)).toBe(off);
    const on = keeping(true, entry.at + 9)(off);
    expect(readRecent(add(on, '/w/b.bineye', entry.at + 10)).documents).toHaveLength(1);
  });
});

describe('one file', () => {
  it('is in the list once, by where its path leads, with its id and the last path', () => {
    let text = add(null, 'C:\\Work\\a.bineye', 1000);
    text = add(text, 'C:\\Work\\b.bineye', 2000);
    text = add(text, 'c:/WORK/A.bineye', 3000, 'C:\\Work\\a.bineye');
    expect(readRecent(text).documents).toEqual([
      {
        id: 'id of C:\\Work\\a.bineye at 1000',
        path: 'c:/WORK/A.bineye',
        file: 'C:\\Work\\a.bineye',
        tool: 'words',
        at: 3000,
      },
      {
        id: 'id of C:\\Work\\b.bineye at 2000',
        path: 'C:\\Work\\b.bineye',
        tool: 'words',
        at: 2000,
      },
    ]);
  });

  it('opened before a clear stays out when it comes after it, and a clock set back does no harm', () => {
    const cleared = clearing(5_000_000)(null);
    expect(readRecent(add(cleared, '/w/a', 4_999_000)).documents).toEqual([]);
    expect(readRecent(add(cleared, '/w/a', 1000)).documents).toHaveLength(1);
  });

  it('dated in the future goes with a clear and a removal, and what came just after them stays', () => {
    const ahead = { id: 'ahead', path: '/w/ahead', tool: 'words' as const, at: 9_000_000 };
    const just = { ...ahead, id: 'just', path: '/w/just', at: 1_030_000 };
    const list = stored({ documents: [ahead, just] });
    const left = (text: string | null) => readRecent(text).documents.map(({ path }) => path);
    expect(left(clearing(1_000_000)(list))).toEqual(['/w/just']);
    expect(left(removing(ahead, 1_000_000)(list))).toEqual(['/w/just']);
    expect(left(removing(just, 1_000_000)(list))).toEqual(['/w/ahead', '/w/just']);
  });

  it('opened after the clock was put right is the first', () => {
    const list = add(add(null, '/w/ahead', 9_000_000), '/w/other', 8_000_000);
    const { documents } = readRecent(add(list, '/w/now', 1_000_000));
    expect(documents.map(({ path }) => path)).toEqual(['/w/now', '/w/other', '/w/ahead']);
    expect(readRecent(add(list, '/w/ahead', 1_000_000)).documents[0].path).toBe('/w/ahead');
  });
});
