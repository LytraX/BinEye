import { encodingOrDefault, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { BLOCK } from '@shared/tools/bitsmixer/line-index';
import { layoutBlock, offsetAtColumn, rowAt, type BlockLayout } from './text-layout';

const utf8 = (s: string) => new TextEncoder().encode(s);
const rowText = (l: BlockLayout) => l.rows.map(r => r.cells.map(c => c.text).join(''));

function blocksOf(enc: string, bytes: Uint8Array, cols = 80): BlockLayout[] {
  const e = encodingOrDefault(enc);
  const n = Math.max(1, Math.ceil(bytes.length / BLOCK));
  const out: BlockLayout[] = [];
  for (let b = 0; b < n; b++) {
    const w = bytes.subarray(b * BLOCK, (b + 1) * BLOCK);
    const prev = b > 0 ? bytes.subarray((b - 1) * BLOCK, b * BLOCK) : null;
    const next =
      (b + 1) * BLOCK < bytes.length ? bytes.subarray((b + 1) * BLOCK, (b + 2) * BLOCK) : null;
    out.push(layoutBlock({ enc: e, block: b, bytes: w, prevTail: prev, next, cols }));
  }
  return out;
}

describe("the text monitor's layout", () => {
  it('reads a CJK value block by block as a whole: characters across every edge', async () => {
    for (const id of ['shift_jis', 'gb18030', 'iso-2022-jp', 'euc-jp']) {
      const e = await loadEncoding(id);
      if (!e) throw new Error(id);
      // Lines of mixed text, so characters fall across the blocks' edges at different offsets
      const line = id === 'gb18030' ? '中文𠀀😀 ab\u00e9 c\n' : '日本語のテキスト ｶﾅ ab\n';
      const r = e.encode(line.repeat(Math.ceil((3 * BLOCK) / (line.length * 2))));
      if (!r.ok) throw new Error('unencodable');
      const blocks = blocksOf(id, r.bytes, 200);
      expect(blocks.length).toBeGreaterThan(2);
      // Every byte in a block's characters once: the blocks meet without a gap or an overlap
      for (let b = 1; b < blocks.length; b++) expect(blocks[b].start).toBe(blocks[b - 1].end);
      expect(blocks[blocks.length - 1].end).toBe(r.bytes.length);
      // The cells, block after block, are the whole value's text (its newlines end rows)
      const cells = blocks.flatMap(l => l.rows.flatMap(row => row.cells));
      expect(cells.some(c => c.bad)).toBe(false);
      expect(cells.map(c => c.text).join('')).toBe(e.decode(r.bytes).text.replace(/\n/g, ''));
    }
  });

  it('ends a row at each newline, a CRLF too, and numbers the rows that start lines', () => {
    const [l] = blocksOf('utf-8', utf8('one\r\ntwo\nthree\n'));
    expect(rowText(l)).toEqual(['one', 'two', 'three', '']);
    expect(l.rows.map(r => [r.lineStart, r.newlinesBefore])).toEqual([
      [true, 0],
      [true, 1],
      [true, 2],
      [true, 3],
    ]);
    expect(l.newlines).toBe(3);
    // Each row's bytes, its newline included
    expect(l.rows.map(r => [r.start, r.end])).toEqual([
      [0, 5],
      [5, 9],
      [9, 15],
      [15, 15],
    ]);
  });

  it('wraps a long line, the rows after the first continuing it', () => {
    const [l] = blocksOf('utf-8', utf8('abcdefghijklmnopqrstuvwxyz'), 10);
    expect(rowText(l)).toEqual(['abcdefghij', 'klmnopqrst', 'uvwxyz']);
    expect(l.rows.map(r => r.lineStart)).toEqual([true, false, false]);
  });

  it('gives wide characters two columns, a tab its stop, controls their pictures', () => {
    const [l] = blocksOf('utf-8', utf8('中a\tb\u0001'));
    expect(l.rows[0].cells.map(c => [c.text, c.col, c.width])).toEqual([
      ['中', 0, 2],
      ['a', 2, 1],
      ['', 3, 1],
      ['b', 4, 1],
      ['␁', 5, 1],
    ]);
  });

  it('marks each byte of an invalid sequence as \\xNN', () => {
    const [l] = blocksOf('utf-8', Uint8Array.of(0x41, 0xe2, 0x82, 0x42, 0xff));
    expect(l.rows[0].cells.map(c => [c.text, !!c.bad, c.start])).toEqual([
      ['A', false, 0],
      ['\\xe2', true, 1],
      ['\\x82', true, 2],
      ['B', false, 3],
      ['\\xff', true, 4],
    ]);
  });

  it('decodes a UTF-8 character split by the windows once, in the block it starts in', () => {
    // A 3-byte € at the last byte of block 0
    const bytes = new Uint8Array(BLOCK + 10).fill(0x61);
    bytes.set(utf8('€'), BLOCK - 1);
    const [a, b] = blocksOf('utf-8', bytes, 1 << 20);
    const lastA = a.rows[a.rows.length - 1].cells;
    expect(lastA[lastA.length - 1]).toMatchObject({ text: '€', start: BLOCK - 1, end: BLOCK + 2 });
    expect(b.start).toBe(BLOCK + 2);
    expect(b.rows[0].cells[0]).toMatchObject({ text: 'a', start: BLOCK + 2 });
    expect(b.rows[0].lineStart).toBe(false);
    expect(b.rows[0].cells.every(c => !c.bad)).toBe(true);
  });

  it('decodes a UTF-16 surrogate pair split by the windows once', () => {
    const units = new Uint8Array(BLOCK + 8);
    for (let i = 0; i < units.length; i += 2) units[i] = 0x62; // b
    // 😀 = D83D DE00, its high surrogate the last unit of block 0
    units.set([0x3d, 0xd8, 0x00, 0xde], BLOCK - 2);
    const [a, b] = blocksOf('utf-16le', units, 1 << 20);
    const lastA = a.rows[a.rows.length - 1].cells;
    expect(lastA[lastA.length - 1]).toMatchObject({ text: '😀', start: BLOCK - 2, end: BLOCK + 2 });
    expect(b.start).toBe(BLOCK + 2);
    expect(b.rows[0].cells[0]).toMatchObject({ text: 'b', start: BLOCK + 2 });
  });

  it('starts a block with a line when the one before ended with a newline', () => {
    const bytes = new Uint8Array(BLOCK + 4).fill(0x61);
    bytes[BLOCK - 1] = 0x0a;
    const [a, b] = blocksOf('utf-8', bytes, 1 << 20);
    expect(a.newlines).toBe(1);
    expect(b.rows[0].lineStart).toBe(true);
  });

  it.each(['utf-8', 'utf-16le', 'shift_jis'])(
    'a line over a block’s edge is whole in the block it starts in, and numbered: %s',
    async id => {
      const enc = await loadEncoding(id);
      const line = (n: number) => `${String(n).padStart(6, '0')} a line of some length`;
      const count = Math.ceil((3 * BLOCK) / 30);
      const all = Array.from({ length: count }, (_, n) => line(n));
      const made = enc?.encode(all.map(text => `${text}\n`).join(''));
      if (!made?.ok) throw new Error(id);
      const blocks = blocksOf(id, made.bytes);
      expect(blocks.flatMap(rowText)).toEqual([...all, '']);
      let before = 0;
      const numbers = blocks.flatMap((l, b) => {
        const rows = l.rows.map(row => before + row.newlinesBefore);
        // As the engine counts them: those in the block's own bytes
        const own = made.bytes.subarray(b * BLOCK, (b + 1) * BLOCK);
        before += own.reduce((sum, byte) => sum + (byte === 0x0a ? 1 : 0), 0);
        return rows;
      });
      expect(numbers).toEqual(Array.from({ length: count + 1 }, (_, n) => n));
      for (let b = 1; b < blocks.length; b++) expect(blocks[b].start).toBe(blocks[b - 1].end);
    }
  );

  it('cuts a line at the edge when much of it is on a side, or when it has no end', () => {
    const cut = (before: number, after: number, end = '\n') => {
      const text = `${'a'.repeat(BLOCK - before - 1)}\n${'b'.repeat(before + after)}${end}c`;
      return blocksOf('utf-8', utf8(text), 1 << 20)[1].start - BLOCK;
    };
    expect(cut(10, 20)).toBe(21);
    expect(cut(5000, 20)).toBe(0);
    expect(cut(10, 5000)).toBe(0);
    expect(cut(10, 20, '')).toBe(0);
  });

  it('has the same rows before the block before it is here', () => {
    const bytes = utf8('a line of some length\n'.repeat(6000));
    const [, whole] = blocksOf('utf-8', bytes);
    const own = bytes.subarray(BLOCK, 2 * BLOCK);
    const enc = encodingOrDefault('utf-8');
    const alone = layoutBlock({
      ...{ enc, block: 1, bytes: own, cols: 80 },
      ...{ prevTail: undefined, next: null },
    });
    expect(alone.provisional).toBe(true);
    expect(rowText(alone).slice(0, 3)).toEqual(rowText(whole).slice(0, 3));
    expect(alone.start).toBe(whole.start);
  });

  it('reads a newline in UTF-16 BE and UTF-32 LE by its unit', () => {
    const be = Uint8Array.of(0, 0x41, 0, 0x0a, 0x0a, 0x00, 0, 0x42);
    expect(rowText(blocksOf('utf-16be', be)[0])).toEqual(['A', '਀B']);
    const le32 = Uint8Array.of(0x41, 0, 0, 0, 0x0a, 0, 0, 0, 0x42, 0, 0, 0);
    expect(rowText(blocksOf('utf-32le', le32)[0])).toEqual(['A', 'B']);
  });

  it('reads Windows-1253 Greek', () => {
    const [l] = blocksOf('windows-1253', Uint8Array.of(0xca, 0xe1, 0xeb, 0xe7, 0x0a, 0xd2));
    expect(rowText(l)).toEqual(['Καλη', '\\xd2']);
  });

  it('finds the row of an offset and the offset of a column', () => {
    const [l] = blocksOf('utf-8', utf8('ab\ncdef\n'));
    expect(rowAt(l, 0)).toBe(0);
    expect(rowAt(l, 4)).toBe(1);
    expect(offsetAtColumn(l.rows[1], 0)).toBe(3);
    expect(offsetAtColumn(l.rows[1], 2.6)).toBe(6);
    expect(offsetAtColumn(l.rows[1], 50)).toBe(7);
  });

  it('lays out an empty value as one empty line', () => {
    const [l] = blocksOf('utf-8', new Uint8Array(0));
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0].lineStart).toBe(true);
  });
});
