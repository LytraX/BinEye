import { ENCODINGS } from '@shared/tools/bitsmixer/encodings/encodings';
import { COMMON_ENCODINGS, grouped, matchingRows, step } from './encoding-search';

const names = (g: string) => g.toUpperCase();

describe("the encoding picker's list", () => {
  it('has every encoding, in ten groups, in the table order', () => {
    const rows = matchingRows('', names);
    expect(rows.map(r => r.encoding.id)).toEqual(ENCODINGS.map(e => e.id));
    expect(grouped(rows).map(g => [g.group, g.rows.length])).toEqual([
      ['unicode', 5],
      ['iso-8859', 15],
      ['windows', 9],
      ['mac', 3],
      ['dos', 6],
      ['koi8', 2],
      ['japanese', 3],
      ['chinese', 3],
      ['korean', 1],
      ['thai', 1],
    ]);
  });

  it('finds by name, chip name, id and group, ignoring case, spaces and dashes', () => {
    const ids = (q: string) => matchingRows(q, names).map(r => r.encoding.id);
    expect(ids('greek')).toEqual(['iso-8859-7', 'windows-1253', 'x-mac-greek', 'ibm737', 'ibm869']);
    expect(ids('cp 866')).toEqual(['ibm866']);
    expect(ids('UTF16')).toEqual(['utf-16le', 'utf-16be']);
    expect(ids('windows 1251')).toEqual(['windows-1251']);
    expect(ids('koi8')).toEqual(['koi8-r', 'koi8-u']);
    expect(ids('nothing like it')).toEqual([]);
    // WHATWG's labels (task 135)
    expect(ids('sjis')).toEqual(['shift_jis']);
    expect(ids('windows-949')).toEqual(['euc-kr']);
    expect(ids('gb2312')).toEqual(['gbk']);
    expect(ids('tis-620')).toEqual(['windows-874']);
  });

  it('chips name encodings of the table', () => {
    for (const id of COMMON_ENCODINGS) expect(ENCODINGS.some(e => e.id === id)).toBe(true);
  });

  it('steps through the rows, wrapping', () => {
    expect(step(-1, 5, 1)).toBe(0);
    expect(step(-1, 5, -1)).toBe(4);
    expect(step(4, 5, 1)).toBe(0);
    expect(step(0, 5, -1)).toBe(4);
    expect(step(0, 0, 1)).toBe(-1);
  });
});
