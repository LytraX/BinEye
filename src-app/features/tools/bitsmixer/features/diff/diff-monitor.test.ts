import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { nodeSchemaOf } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import {
  diffGraph,
  diffHiddenIds,
  diffParams,
  diffPlan,
  type DiffSideInput,
} from '@shared/tools/bitsmixer/projection/diff';
import type {
  BmSheet,
  CheckMonitorNode,
  DiffMonitorNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { summaryId } from '@shared/tools/bitsmixer/projection/check';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { portsOf } from '@/bitsmixer/stores/ports';
import {
  alignPairs,
  byteRows,
  charMarks,
  pairsByLikeness,
  placePairs,
  endingCells,
  endingMarks,
  endingsOnly,
  lineCells,
  lineRows,
  nextChange,
  parseHunks,
  parseLinesSummary,
  previousChange,
  splitEnding,
  topFor,
  type ByteRow,
  type BytesSummary,
  type Hunk,
  type LineRow,
  type LinesSummary,
} from './diff-model';
import { hunkGroups, joinText, rangesText, unifiedText, type SideSource } from './diff-text';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';

const node = (over: Partial<DiffMonitorNode> = {}): DiffMonitorNode => ({
  id: 'd',
  x: 0,
  y: 0,
  kind: 'monitor.diff',
  width: 840,
  height: 380,
  ignoreWhitespace: false,
  ignoreCase: false,
  compareLineEndings: false,
  ...over,
});

const summary = (over: Partial<LinesSummary>): LinesSummary => ({
  linesA: 0,
  linesB: 0,
  hunks: 0,
  removed: 0,
  added: 0,
  stopped: false,
  stopA: 0,
  stopB: 0,
  ...over,
});

const all = <T>(rows: { count: number; at: (i: number) => T | undefined }) =>
  Array.from({ length: rows.count }, (_, i) => rows.at(i));

describe('the Diff monitor’s line rows', () => {
  it('keeps 3 lines of context around each change and folds the rest', () => {
    // 20 lines; line 10 changed
    const hunks: Hunk[] = [{ a: 10, an: 1, b: 10, bn: 1 }];
    const { rows, changes } = lineRows(
      hunks,
      summary({ linesA: 20, linesB: 20, hunks: 1 }),
      new Set()
    );
    const shown = all<LineRow>(rows);
    expect(shown[0]).toEqual({ kind: 'fold', a: 0, b: 0, lines: 7 });
    expect(shown.slice(1, 4).map(r => r?.kind)).toEqual(['same', 'same', 'same']);
    expect(shown[4]).toEqual({ kind: 'del', a: 10, hunk: 0, k: 0, pair: null });
    expect(shown[5]).toEqual({ kind: 'add', b: 10, hunk: 0, k: 0, pair: null });
    expect(shown.slice(6, 9).map(r => r?.kind)).toEqual(['same', 'same', 'same']);
    expect(shown[9]).toEqual({ kind: 'fold', a: 14, b: 14, lines: 6 });
    expect(rows.count).toBe(10);
    expect(changes).toEqual([4]);
  });

  it('unfolds a fold by its first line, and never folds a single line', () => {
    const hunks: Hunk[] = [{ a: 10, an: 1, b: 10, bn: 1 }];
    const s = summary({ linesA: 20, linesB: 20, hunks: 1 });
    const { rows } = lineRows(hunks, s, new Set([0]));
    // 10 lines shown, the change, 3 of context, the fold after
    expect(rows.count).toBe(10 + 2 + 3 + 1);
    expect(rows.at(0)).toEqual({ kind: 'same', a: 0, b: 0 });
    // 7 unchanged lines between two changes: 3 and 3 of context, the 1 between shown
    const two: Hunk[] = [
      { a: 2, an: 1, b: 2, bn: 1 },
      { a: 10, an: 1, b: 10, bn: 1 },
    ];
    const r = all<LineRow>(
      lineRows(two, summary({ linesA: 11, linesB: 11, hunks: 2 }), new Set()).rows
    );
    expect(r.some(x => x?.kind === 'fold' && x.a === 3)).toBe(false);
    expect(r.filter(x => x?.kind === 'same').length).toBe(2 + 7);
  });

  it('gives each removed and added line its hunk and its place in it', () => {
    const { rows } = lineRows(
      [{ a: 0, an: 1, b: 0, bn: 3 }],
      summary({ linesA: 1, linesB: 3, hunks: 1 }),
      new Set()
    );
    expect(all<LineRow>(rows)).toEqual([
      { kind: 'del', a: 0, hunk: 0, k: 0, pair: null },
      { kind: 'add', b: 0, hunk: 0, k: 0, pair: null },
      { kind: 'add', b: 1, hunk: 0, k: 1, pair: null },
      { kind: 'add', b: 2, hunk: 0, k: 2, pair: null },
    ]);
  });

  it('ends with the budget’s stop, and folds nothing past it', () => {
    const s = summary({ linesA: 50, linesB: 50, hunks: 1, stopped: true, stopA: 5, stopB: 6 });
    const r = all<LineRow>(lineRows([{ a: 4, an: 1, b: 4, bn: 2 }], s, new Set()).rows);
    expect(r[r.length - 1]).toEqual({ kind: 'stop', a: 5, b: 6 });
    expect(r.some(x => x?.kind === 'same' && x.a >= 5)).toBe(false);
  });

  it('folds two equal values into one row', () => {
    const r = all<LineRow>(lineRows([], summary({ linesA: 9, linesB: 9 }), new Set()).rows);
    expect(r).toEqual([{ kind: 'fold', a: 0, b: 0, lines: 9 }]);
  });

  it('reads the engine’s hunks and summary', () => {
    const b = new Uint8Array(32);
    const v = new DataView(b.buffer);
    [3, 1, 4, 2].forEach((n, i) => v.setBigUint64(i * 8, BigInt(n), true));
    expect(parseHunks(b)).toEqual([{ a: 3, an: 1, b: 4, bn: 2 }]);
    const s = new Uint8Array(64);
    const w = new DataView(s.buffer);
    [10, 11, 1, 1, 2, 1, 7, 8].forEach((n, i) => w.setBigUint64(i * 8, BigInt(n), true));
    expect(parseLinesSummary(s)).toEqual({
      linesA: 10,
      linesB: 11,
      hunks: 1,
      removed: 1,
      added: 2,
      stopped: true,
      stopA: 7,
      stopB: 8,
    });
    expect(parseLinesSummary(s.subarray(0, 8))).toBeNull();
  });
});

describe('the Diff monitor’s byte rows', () => {
  const sizes = (a: number, b: number, ranges: number): BytesSummary => ({
    sizeA: a,
    sizeB: b,
    ranges,
    differing: 0,
  });

  it('shows each differing row as A over B, folds identical rows, and notes a longer side', () => {
    const { rows, changes } = byteRows(
      [
        { start: 0x10, end: 0x12 },
        { start: 0x81, end: 0x82 },
      ],
      sizes(256, 268, 2),
      16,
      new Set()
    );
    expect(all<ByteRow>(rows)).toEqual([
      { kind: 'same', row: 0 },
      { kind: 'a', row: 1 },
      { kind: 'b', row: 1 },
      { kind: 'fold', row: 2, rows: 6 },
      { kind: 'a', row: 8 },
      { kind: 'b', row: 8 },
      { kind: 'fold', row: 9, rows: 7 },
      { kind: 'note', note: 'longer' },
    ]);
    expect(changes).toEqual([1, 4, 7]);
  });

  it('joins the rows of ranges that touch, and unfolds identical rows', () => {
    const r = all<ByteRow>(
      byteRows(
        [
          { start: 0, end: 20 },
          { start: 40, end: 41 },
        ],
        sizes(64, 64, 2),
        16,
        new Set([3])
      ).rows
    );
    expect(r.map(x => x?.kind)).toEqual(['a', 'b', 'a', 'b', 'a', 'b', 'same']);
  });

  it('says when it shows fewer ranges than differ', () => {
    const r = all<ByteRow>(
      byteRows([{ start: 0, end: 1 }], sizes(32, 32, 9), 16, new Set(), true).rows
    );
    expect(r[r.length - 1]).toEqual({ kind: 'note', note: 'cut' });
  });
});

describe('moving between changes', () => {
  it('brings a change into view with its context over it', () => {
    const changes = [4, 40, 90];
    expect(topFor(4)).toBe(1);
    expect(nextChange(changes, 0)).toBe(4);
    expect(nextChange(changes, 1)).toBe(40);
    expect(nextChange(changes, 87)).toBeNull();
    expect(previousChange(changes, 87)).toBe(40);
    expect(previousChange(changes, 1)).toBeNull();
  });

  it('has no next change when the ones left are on screen: the view can’t move down to them', () => {
    const changes = [4, 40, 90];
    // 100 rows, 20 shown: the view's top is at most 80
    expect(nextChange(changes, 1, 80)).toBe(40);
    expect(nextChange(changes, 37, 80)).toBe(90);
    expect(nextChange(changes, 80, 80)).toBeNull();
    // A short value, all on screen: no next at all
    expect(nextChange(changes, 0, 0)).toBeNull();
  });
});

describe('the changed characters of a pair', () => {
  const chars = (s: string) => Array.from(s);

  it('marks what differs between a removed line and its added line', () => {
    expect(charMarks(chars('"version": "4.2.0",'), chars('"version": "4.3.0",'))).toEqual({
      a: [[14, 15]],
      b: [[14, 15]],
    });
    // No character in common between the middles: they're marked whole
    expect(charMarks(chars('wrap: false'), chars('wrap: true'))).toEqual({
      a: [[6, 10]],
      b: [[6, 9]],
    });
    expect(charMarks(chars('amount: 500.50'), chars('amount: 999.99'))).toEqual({
      a: [
        [8, 11],
        [12, 14],
      ],
      b: [
        [8, 11],
        [12, 14],
      ],
    });
  });

  it('marks nothing on lines with little in common, and an insertion on one side only', () => {
    expect(charMarks(chars('abcdefgh'), chars('stuvwxyz'))).toEqual({ a: [], b: [] });
    expect(charMarks(chars('abc'), chars('abXc'))).toEqual({ a: [], b: [[2, 3]] });
  });

  it('lays a line out as the Text view does: tabs, controls, wide characters, invalid bytes', () => {
    const bytes = new Uint8Array([0x61, 0x09, 0x01, 0xe4, 0xb8, 0xad, 0xff]);
    const cells = lineCells(encodingOrDefault('utf-8').decode(bytes).segments, bytes);
    expect(cells.map(c => [c.text, c.col, c.width])).toEqual([
      ['a', 0, 1],
      ['', 1, 3],
      ['␁', 4, 1],
      ['中', 5, 2],
      ['\\xff', 7, 4],
    ]);
  });

  it('draws the endings of a pair that differs only there', () => {
    const crlf = new TextEncoder().encode('one\r\n');
    const lf = new TextEncoder().encode('one\n');
    expect(endingsOnly(crlf, lf)).toBe(true);
    expect(endingsOnly(crlf, new TextEncoder().encode('two\n'))).toBe(false);
    expect(splitEnding(crlf).ending).toBe('\r\n');
    const body = lineCells(
      encodingOrDefault('utf-8').decode(splitEnding(crlf).body).segments,
      crlf
    );
    expect(endingCells(body, '\r\n').map(c => [c.text, c.col])).toEqual([
      ['␍', 3],
      ['␊', 4],
    ]);
  });
});

/** A side's lines from a string, for the texts */
function side(text: string): SideSource {
  const bytes = new TextEncoder().encode(text);
  const starts = [0];
  bytes.forEach((b, i) => b === 0x0a && i + 1 < bytes.length && starts.push(i + 1));
  return {
    line: n => {
      const end = n + 1 < starts.length ? starts[n + 1] : bytes.length;
      return Promise.resolve({ bytes: bytes.subarray(starts[n], end), cut: false });
    },
    bytes: (s, e) => Promise.resolve(bytes.subarray(s, e)),
  };
}

const words = {
  stopped: (a: number, b: number) => `stopped at ${a} and ${b}`,
  cut: (s: number, a: number) => `${s} of ${a}`,
  longer: (s: 'a' | 'b', by: number) => `${s} +${by}`,
  more: (n: number) => `${n} more`,
};

// A package.json with CRLF endings, and the same one through Parse JSON, Delete at path
// $.scripts.build and Format JSON (2 spaces, LF): the build line gone, the jest array spread
const PACKAGE_A = [
  '{',
  '  "name": "sample-app",',
  '  "version": "2.1.0",',
  '  "private": true,',
  '  "scripts": {',
  '    "build": "vite build",',
  '    "dev": "vite",',
  '    "lint": "eslint src",',
  '    "test": "jest"',
  '  },',
  '  "jest": {',
  '    "testEnvironment": "jsdom",',
  '    "setupFilesAfterEnv": ["<rootDir>/jest.setup.js"],',
  '    "roots": ["<rootDir>/src"]',
  '  },',
  '  "dependencies": {',
  '    "react": "^19.0.0",',
  '    "react-dom": "^19.0.0"',
  '  }',
  '}',
]
  .map(l => l + '\r\n')
  .join('');
const PACKAGE_B = [
  '{',
  '  "name": "sample-app",',
  '  "version": "2.1.0",',
  '  "private": true,',
  '  "scripts": {',
  '    "dev": "vite",',
  '    "lint": "eslint src",',
  '    "test": "jest"',
  '  },',
  '  "jest": {',
  '    "testEnvironment": "jsdom",',
  '    "setupFilesAfterEnv": [',
  '      "<rootDir>/jest.setup.js"',
  '    ],',
  '    "roots": [',
  '      "<rootDir>/src"',
  '    ]',
  '  },',
  '  "dependencies": {',
  '    "react": "^19.0.0",',
  '    "react-dom": "^19.0.0"',
  '  }',
  '}',
]
  .map(l => l + '\n')
  .join('');

/** A text's lines, each with its ending */
const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** The fewest-edits hunks of two lists of keys, by their longest common subsequence */
function hunksOf(a: readonly string[], b: readonly string[]): Hunk[] {
  const w = b.length + 1;
  const t = new Int32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      t[i * w + j] =
        a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  let open: Hunk | null = null;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { a: i, an: 0, b: j, bn: 0 };
      hunks.push(open);
    }
    if (j >= b.length || (i < a.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) {
      open.an++;
      i++;
    } else {
      open.bn++;
      j++;
    }
  }
  return hunks;
}

describe('pairing a hunk’s lines', () => {
  const utf8 = encodingOrDefault('utf-8');
  const keys = (line: string) => {
    const bytes = new TextEncoder().encode(line);
    const { body } = splitEnding(bytes);
    return lineCells(utf8.decode(body).segments, body).map(c => c.key);
  };
  const a = linesOf(PACKAGE_A);
  const b = linesOf(PACKAGE_B);
  const body = (l: string) => l.replace(/\r?\n$/, '');

  it('with line endings ignored, shows the deleted line and the spread array as small hunks', () => {
    const hunks = hunksOf(a.map(body), b.map(body));
    expect(hunks).toEqual([
      { a: 5, an: 1, b: 5, bn: 0 },
      { a: 12, an: 2, b: 11, bn: 6 },
    ]);
    // The array lines pair with the added lines most like them, and nothing crosses
    const h = hunks[1];
    const p = alignPairs(a.slice(h.a, h.a + h.an).map(keys), b.slice(h.b, h.b + h.bn).map(keys));
    const paired = [...p.del].map((j, k) => [k, j]).filter(([, j]) => j >= 0);
    expect(paired.every(([, j], n) => n === 0 || j > paired[n - 1][1])).toBe(true);
    for (const [k, j] of paired) expect(p.add[j]).toBe(k);
    // A pair is marked only when it is mostly alike
    for (const [k, j] of paired) {
      const x = keys(a[h.a + k]);
      const y = keys(b[h.b + j]);
      const m = charMarks(x, y);
      const marked = m.a.reduce((n, [s, e]) => n + e - s, 0);
      if (marked)
        expect(x.length - marked).toBeGreaterThanOrEqual(Math.max(x.length, y.length) / 2);
    }
  });

  it('with line endings compared, pairs each line with its own and marks only its ending', () => {
    const hunks = hunksOf(a, b);
    // Every line differs by its ending: one hunk of all of A and all of B
    expect(hunks).toEqual([{ a: 0, an: a.length, b: 0, bn: b.length }]);
    const p = alignPairs(a.map(keys), b.map(keys));
    let j = -1;
    for (let k = 0; k < a.length; k++) {
      const same = b.findIndex((l, n) => n > j && body(l) === body(a[k]));
      if (same < 0) continue;
      // A line that's in B pairs with its own copy there, so its marks are its ending only
      expect(p.del[k]).toBe(same);
      j = same;
      const x = [...keys(a[k]), ...endingCells([], '\r\n').map(c => c.key)];
      const y = [...keys(b[same]), ...endingCells([], '\n').map(c => c.key)];
      expect(charMarks(x, y)).toEqual({ a: [[x.length - 2, x.length - 1]], b: [] });
    }
    // The pairs never cross
    const order = [...p.del].filter(x => x >= 0);
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it('pairs a hunk too large to compare by place', () => {
    expect(pairsByLikeness({ a: 0, an: 20, b: 0, bn: 20 })).toBe(true);
    expect(pairsByLikeness({ a: 0, an: 300, b: 0, bn: 300 })).toBe(false);
    const p = placePairs({ a: 0, an: 2, b: 0, bn: 3 });
    expect([...p.del]).toEqual([0, 1]);
    expect([...p.add]).toEqual([0, 1, -1]);
  });

  it('marks the ending a pair differs in, a short line or a last one without its newline too', () => {
    const cells = (line: string, ending: '' | '\n' | '\r\n') => {
      const own = lineCells(utf8.decode(new TextEncoder().encode(line)).segments, new Uint8Array());
      return [...own, ...endingCells(own, ending)];
    };
    expect(endingMarks(cells('}', '\r\n'), '\r\n', '')).toEqual([[1, 3]]);
    expect(endingMarks(cells('}', '\r\n'), '\r\n', '\n')).toEqual([[1, 2]]);
    expect(endingMarks(cells('}', '\n'), '\n', '\r\n')).toEqual([]);
    expect(endingMarks(cells('}', '\n'), '\n', '')).toEqual([[1, 2]]);
    expect(endingMarks(cells('}', ''), '', '\r\n')).toEqual([]);
  });

  it('leaves lines with little in common unpaired', () => {
    const p = alignPairs([keys('"build": "vite build",')], [keys('}')]);
    expect([...p.del]).toEqual([-1]);
  });
});

async function text(pieces: AsyncGenerator<Uint8Array>) {
  return joinText(pieces, 1 << 20, () => new Error('too large'));
}

describe('the Diff monitor’s copy and save text', () => {
  it('writes the unified diff as diff -u does', async () => {
    const a = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';
    const b = 'a\nb\nc\nD\ne\nf\ng\nh\ni\nj\nk';
    const hunks: Hunk[] = [
      { a: 3, an: 1, b: 3, bn: 1 },
      { a: 10, an: 0, b: 10, bn: 1 },
    ];
    const s = summary({ linesA: 10, linesB: 11, hunks: 2 });
    const out = await text(
      unifiedText(hunks, s, { a: side(a), b: side(b) }, { a: 'A', b: 'B' }, words)
    );
    expect(out).toBe(
      [
        '--- A',
        '+++ B',
        '@@ -1,10 +1,11 @@',
        ' a',
        ' b',
        ' c',
        '-d',
        '+D',
        ' e',
        ' f',
        ' g',
        ' h',
        ' i',
        ' j',
        '+k',
        '\\ No newline at end of file',
        '',
      ].join('\n')
    );
  });

  it('groups changes more than twice the context apart into separate hunks', () => {
    const far = [
      { a: 1, an: 1, b: 1, bn: 1 },
      { a: 9, an: 1, b: 9, bn: 1 },
    ];
    expect(hunkGroups(far)).toHaveLength(2);
    expect(hunkGroups([far[0], { a: 8, an: 1, b: 8, bn: 1 }])).toHaveLength(1);
  });

  it('names an empty range by the line before it', async () => {
    const out = await text(
      unifiedText(
        [{ a: 1, an: 0, b: 1, bn: 1 }],
        summary({ linesA: 1, linesB: 2, hunks: 1 }),
        { a: side('x\n'), b: side('x\ny\n') },
        { a: 'A', b: 'B' },
        words
      )
    );
    expect(out.split('\n')[2]).toBe('@@ -1,1 +1,2 @@');
    const empty = await text(
      unifiedText(
        [{ a: 0, an: 0, b: 0, bn: 1 }],
        summary({ linesA: 0, linesB: 1, hunks: 1 }),
        { a: side(''), b: side('y\n') },
        { a: 'A', b: 'B' },
        words
      )
    );
    expect(empty.split('\n')[2]).toBe('@@ -0,0 +1,1 @@');
  });

  it('ends with the budget’s note when it stopped', async () => {
    const out = await text(
      unifiedText(
        [{ a: 0, an: 1, b: 0, bn: 1 }],
        summary({ linesA: 3, linesB: 3, hunks: 1, stopped: true, stopA: 1, stopB: 1 }),
        { a: side('a\nb\nc\n'), b: side('x\nb\nc\n') },
        { a: 'A', b: 'B' },
        words
      )
    );
    expect(out.endsWith('stopped at 2 and 2\n')).toBe(true);
    expect(out).toContain('@@ -1,1 +1,1 @@');
  });

  it('writes the differing ranges with both sides’ bytes and the size difference', async () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    const b = new Uint8Array([1, 9, 3, 4, 5]);
    const src = (x: Uint8Array): SideSource => ({
      line: () => Promise.resolve({ bytes: x, cut: false }),
      bytes: (s, e) => Promise.resolve(x.subarray(s, e)),
    });
    const out = await text(
      rangesText(
        [{ start: 1, end: 2 }],
        { sizeA: 4, sizeB: 5, ranges: 1, differing: 1 },
        false,
        { a: src(a), b: src(b) },
        { a: 'A', b: 'B' },
        words
      )
    );
    expect(out).toBe(
      '--- A\n+++ B\n@@ 0x00000001-0x00000001 (1) @@\n-0x00000001  02\n+0x00000001  09\nb +1\n'
    );
  });

  it('writes the bytes and the offsets in lowercase, as the Hex view and its copy do', async () => {
    const a = new Uint8Array(0x1c).fill(0xab);
    const b = a.slice();
    b[0x1b] = 0xcd;
    const src = (x: Uint8Array): SideSource => ({
      line: () => Promise.resolve({ bytes: x, cut: false }),
      bytes: (s, e) => Promise.resolve(x.subarray(s, e)),
    });
    const out = await text(
      rangesText(
        [{ start: 0x1b, end: 0x1c }],
        { sizeA: 0x1c, sizeB: 0x1c, ranges: 1, differing: 1 },
        false,
        { a: src(a), b: src(b) },
        { a: 'A', b: 'B' },
        words
      )
    );
    expect(out).toBe(
      '--- A\n+++ B\n@@ 0x0000001b-0x0000001b (1) @@\n-0x0000001b  ab\n+0x0000001b  cd\n'
    );
  });

  it('refuses a copy past its limit', async () => {
    const big = unifiedText(
      [{ a: 0, an: 1, b: 0, bn: 1 }],
      summary({ linesA: 1, linesB: 1, hunks: 1 }),
      { a: side('a'.repeat(100) + '\n'), b: side('b\n') },
      { a: 'A', b: 'B' },
      words
    );
    await expect(joinText(big, 50, () => new Error('too large'))).rejects.toThrow('too large');
  });
});

const VALUES: Record<string, BmInputValue> = { s1: { file: 'f1' }, s2: { file: 'f2' } };
const projectGraph = (s: BmSheet) =>
  project(s, id => (id ? (VALUES[id] ?? null) : null), {}, {}, {}, {}, {}, undefined, {});

function sheet(over: Partial<DiffMonitorNode> = {}): BmSheet {
  return {
    nodes: [
      { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
      { id: 'g', x: 0, y: 0, kind: 'file', source: 's2' },
      node(over),
    ],
    edges: [
      { from: { node: 'f', port: 'out' }, to: { node: 'd', port: 'a' } },
      { from: { node: 'g', port: 'out' }, to: { node: 'd', port: 'b' } },
    ],
  };
}

describe('the Diff monitor in the engine’s graph', () => {
  it('runs the byte diff when Bytes is chosen, with nothing to detect first', () => {
    const g = projectGraph(sheet({ mode: 'bytes' }));
    expect(g.nodes['d~diff']).toMatchObject({ op: 'bytes.diff.ranges', params: {} });
    expect(g.wires).toContainEqual({ from: 'f.out', to: 'd~diff.a' });
    expect(g.wires).toContainEqual({ from: 'g.out', to: 'd~diff.b' });
    expect(g.nodes['d~a~lines']).toBeUndefined();
    expect(Object.keys(g.nodes).some(id => id.includes('autoDetect'))).toBe(false);
  });

  it('runs the line diff on bytes in Auto, each side decoded on Detect, with a line index', () => {
    const g = projectGraph(sheet({ ignoreCase: true }));
    expect(g.nodes['d~diff']).toMatchObject({
      op: 'text.diff.lines',
      params: { unit: 'byte', ignoreCase: true, ignoreWhitespace: false, budget: 10000 },
    });
    expect(g.nodes['d~a~decode']).toMatchObject({
      op: 'text.encoding.decode',
      params: { encoding: 'detect' },
    });
    expect(g.wires).toContainEqual({ from: 'f.out', to: 'd~a~decode.in' });
    expect(g.wires).toContainEqual({ from: 'd~a~decode.out', to: 'd~diff.a' });
    expect(g.wires).toContainEqual({ from: 'd~a~decode.out', to: 'd~a~lines.in' });
    expect(g.nodes['d~a~lines']).toMatchObject({ op: 'text.lines.index' });
  });

  it('runs Lines in Auto whatever the sides are, nothing detected first; Bytes when chosen', () => {
    const of =
      (a: DiffSideInput['kind'], b: DiffSideInput['kind']) =>
      (s: 'a' | 'b'): DiffSideInput => ({ kind: s === 'a' ? a : b, end: `${s}.out` });
    for (const [a, b] of [
      ['bytes', 'bytes'],
      ['text', 'text'],
      ['bytes', 'text'],
      ['text', 'record'],
      ['record', 'bytes'],
    ] as const) {
      const plan = diffPlan(node(), of(a, b));
      expect(plan.mode).toBe('lines');
      // Only a side of bytes is decoded
      expect(plan.sides.a?.decode).toBe(a === 'bytes');
      expect(plan.sides.b?.decode).toBe(b === 'bytes');
    }
    expect(diffPlan(node({ mode: 'bytes' }), of('text', 'text')).mode).toBe('bytes');
    expect(diffPlan(node({ mode: 'bytes' }), of('bytes', 'text')).sides.a?.decode).toBe(false);
  });

  it('compares neither a list nor a number, and waits for a missing side', () => {
    const input = (kind: DiffSideInput['kind'], end: string | null) => () => ({ kind, end });
    expect(diffPlan(node(), input('other', 'x.out'))).toEqual({
      mode: null,
      waiting: 'other',
      sides: {},
    });
    expect(
      diffPlan(node(), s =>
        s === 'a' ? { kind: 'text', end: 'x.out' } : { kind: 'text', end: null }
      )
    ).toMatchObject({ mode: null, waiting: 'missing' });
    // Two texts: Lines, nothing decoded
    const texts = diffPlan(node(), input('text', 'x.out'));
    expect(texts.mode).toBe('lines');
    expect(Object.keys(diffGraph(node(), texts, () => 1).nodes).sort()).toEqual([
      'd~a~lines',
      'd~b~lines',
      'd~diff',
    ]);
  });

  it('feeds its outputs to a Check and to an op', () => {
    const base = sheet();
    const check: CheckMonitorNode = {
      id: 'c1',
      x: 0,
      y: 0,
      kind: 'monitor.check',
      width: 500,
      height: 300,
      inputs: ['A'],
      rows: [
        {
          id: 'r1',
          what: { input: 'A', prop: 'value' },
          test: 'eq',
          against: { kind: 'typed', text: 'true', bool: true },
        },
      ],
    };
    const g = projectGraph({
      // The Check first: the sheet's order isn't the graph's
      nodes: [
        check,
        ...base.nodes,
        { id: 'cmp', x: 0, y: 0, kind: 'op', op: 'math.compare.compare', params: {} },
      ],
      edges: [
        ...base.edges,
        { from: { node: 'd', port: 'same' }, to: { node: 'c1', port: 'A' } },
        { from: { node: 'd', port: 'changes' }, to: { node: 'cmp', port: 'a' } },
      ],
    });
    // The row reads `same` through its own Nots, whose result is the row's
    expect(g.wires).toContainEqual({ from: 'd~diff.same', to: 'c1~row~r1~x.a' });
    expect(g.wires).toContainEqual({ from: 'c1~row~r1~T.out', to: `${summaryId('c1')}.row1` });
    expect(g.wires).toContainEqual({ from: 'd~diff.changes', to: 'cmp.a' });
  });

  it('keeps its hidden ops’ results while it’s there', () => {
    expect(diffHiddenIds('d')).toEqual([
      'd~diff',
      'd~a~decode',
      'd~a~lines',
      'd~b~decode',
      'd~b~lines',
    ]);
  });

  it('takes any value on A and B, and gives a bool and a number', () => {
    expect(portsOf(node())).toEqual([
      { id: 'a', direction: 'in', type: 'any' },
      { id: 'b', direction: 'in', type: 'any' },
      { id: 'same', direction: 'out', type: 'bool' },
      { id: 'changes', direction: 'out', type: 'number' },
    ]);
  });
});

describe('the Diff monitor in a document', () => {
  it('saves its mode and options only when set, and reads them back', () => {
    const plain = node();
    const doc = nodeToDoc(plain) as Record<string, unknown>;
    expect(doc).toEqual({
      id: 'd',
      type: 'monitor',
      monitorType: 'diff',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 840,
      height: 380,
    });
    expect(nodeSchemaOf(doc)?.safeParse(doc).success).toBe(true);
    expect(nodeFromDoc(doc as never)).toEqual(plain);
    const set = node({ mode: 'bytes', ignoreWhitespace: true, compareLineEndings: true });
    const doc2 = nodeToDoc(set) as Record<string, unknown>;
    expect(doc2).toMatchObject({ mode: 'bytes', ignoreWhitespace: true, compareLineEndings: true });
    expect(doc2.ignoreCase).toBeUndefined();
    expect(nodeSchemaOf(doc2)?.safeParse(doc2).success).toBe(true);
    expect(nodeFromDoc(doc2 as never)).toEqual(set);
  });

  it('ignores line endings unless told to compare them, an older field read as the default', () => {
    expect(diffParams(node(), 'lines').ignoreLineEndings).toBe(true);
    expect(diffParams(node({ compareLineEndings: true }), 'lines').ignoreLineEndings).toBe(false);
    for (const old of [true, false]) {
      const doc = { ...(nodeToDoc(node()) as object), ignoreLineEndings: old };
      expect(nodeSchemaOf(doc)?.safeParse(doc).success).toBe(true);
      expect(nodeFromDoc(doc as never)).toEqual(node());
    }
  });

  it('reads an unknown mode as chosen for it, and keeps a newer kind opaque', () => {
    const doc = { ...(nodeToDoc(node()) as object), mode: 'words' };
    expect(nodeFromDoc(doc as never)).toEqual(node());
    expect(nodeSchemaOf({ type: 'monitor', monitorType: 'diff', kindVersion: 2 })).toBeNull();
  });
});
