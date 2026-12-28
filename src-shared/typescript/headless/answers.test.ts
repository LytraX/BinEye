/**
 * @jest-environment node
 */
import { parseManifest } from '../format/bitsmixer';
import { isEffectOp, registerOpTexts } from '../tools/bitsmixer/ops';
import type { CheckGraph } from '../tools/bitsmixer/projection/check';
import { fromManifest, projectGraph } from './bitsmixer/specs';
import { outOfTime } from './main';
import type { RunResult } from './output';
import { installHost } from './test-host';
import type { StandInValue } from './test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  dataSource,
  inputNode,
  opNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
  wire,
} from './test-documents';

const u64s = (...values: number[]) => u64Array(values);
function u64Array(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setBigUint64(i * 8, BigInt(v), true));
  return bytes;
}
const u32 = (value: number) => new Uint8Array(new Uint32Array([value]).buffer);
/** An 8-bit unsigned integer, as the number value holds it */
const byteNumber = (value: number) => new Uint8Array([0, 0, 8, 0, value]);
const float = (value: number) => {
  const bytes = new Uint8Array(12);
  bytes.set([1, 1, 64, 0]);
  new DataView(bytes.buffer).setFloat64(4, value, true);
  return bytes;
};
const newlines = (text: string) => [...text].filter(c => c === '\n').length;

// ---- Diff ----------------------------------------------------------------------------------------

const diffView = (mode: 'lines' | 'bytes', options: object = {}) => ({
  ...viewNode('node', 'diff', 'Changes'),
  kindVersion: 1,
  mode,
  ...options,
});

/** A Diff of two Inputs; without `options`, it ignores line endings, as a new one does */
function diffDocument(
  a: string,
  b: string,
  mode: 'lines' | 'bytes',
  form = 'text',
  options: object = {}
) {
  return bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [inputNode('a', 'src-a', 'A'), inputNode('b', 'src-b', 'B'), diffView(mode, options)],
        [wire('a', 'node', 'a'), wire('b', 'node', 'b')]
      ),
    ],
    [dataSource('src-a', a, { form }), dataSource('src-b', b, { form })]
  );
}

/** A line diff's answer (`id`): its summary and its hunks, given by hand */
function lineDiff(
  id: string,
  lines: [number, number],
  hunks: number[][],
  stopped: [number, number] | null
): Record<string, StandInValue> {
  const removed = hunks.reduce((n, h) => n + h[1], 0);
  const added = hunks.reduce((n, h) => n + h[3], 0);
  return {
    [`${id}:summary`]: u64s(
      ...lines,
      hunks.length,
      removed,
      added,
      stopped ? 1 : 0,
      ...(stopped ?? [0, 0])
    ),
    [`${id}:out`]: u64s(...hunks.flat()),
  };
}

/** What the patch's op gives: its text, and the hunks it wrote */
const patchValues = (patch: string, hunks: number[][]): Record<string, StandInValue> => ({
  'node~patch:out': utf8(patch),
  'node~patch:patchHunks': u64s(...hunks.flat()),
});

/** The engine's answers on two texts: the view's line diff, its hunks given by hand */
function linesValues(
  a: string,
  b: string,
  hunks: number[][],
  stopped: [number, number] | null = null
): Record<string, StandInValue> {
  const lines = (text: string) => newlines(text) + (text.endsWith('\n') || !text ? 0 : 1);
  const counts: [number, number] = [lines(a), lines(b)];
  return {
    'a:out': utf8(a),
    'b:out': utf8(b),
    'node~a~detect:found': new Uint8Array([1]),
    'node~a~detect:encoding': utf8('utf-8'),
    'node~b~detect:found': new Uint8Array([1]),
    'node~b~detect:encoding': utf8('utf-8'),
    'node~a~lines:out': u32(newlines(a)),
    'node~b~lines:out': u32(newlines(b)),
    ...lineDiff('node~diff', counts, hunks, stopped),
  };
}

const TWENTY = Array.from({ length: 20 }, (_, i) => `line${i + 1}\n`).join('');
/** Line 2 changed, line 15 removed, a line added at the end */
const CHANGED = TWENTY.replace('line2\n', 'two\n').replace('line15\n', '') + 'line21\n';

describe('a Diff', () => {
  it('gives the unified diff that git gives, in text and in JSON', async () => {
    const hunks = [
      [1, 1, 1, 1],
      [14, 1, 14, 0],
      [20, 0, 19, 1],
    ];
    const manifest = diffDocument(TWENTY, CHANGED, 'lines');
    // git diff --no-index -U3 A B, with its a/ and b/ names and its section heading left out
    const fromGit = [
      '--- A',
      '+++ B',
      '@@ -1,5 +1,5 @@',
      ' line1',
      '-line2',
      '+two',
      ' line3',
      ' line4',
      ' line5',
      '@@ -12,9 +12,9 @@',
      ' line12',
      ' line13',
      ' line14',
      '-line15',
      ' line16',
      ' line17',
      ' line18',
      ' line19',
      ' line20',
      '+line21',
      '',
    ].join('\n');
    const values = { ...linesValues(TWENTY, CHANGED, hunks), ...patchValues(fromGit, hunks) };
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text.stdout).toBe(fromGit);
    expect(text.exitCode).toBe(0);
    const { result, exitCode } = await runDocument({ manifest, values });
    expect(exitCode).toBe(0);
    expect(result.ok).toBe(true);
    expect(result.outputs[0]).toMatchObject({
      name: 'Changes',
      type: 'diff',
      diff: {
        mode: 'lines',
        same: false,
        linesA: 20,
        linesB: 20,
        removed: 2,
        added: 2,
        patch: fromGit,
      },
    });
    expect(result.outputs[0]).not.toHaveProperty('shown');
  });

  // A Diff that ignores nothing: each patch is `git diff --no-index -U3 A B` of the two files, its
  // a/ and b/ names left out; `view`: the view's hunks, worked out by hand
  it.each([
    {
      case: 'CR LF on one side only',
      a: 'a\r\nb\r\n',
      b: 'a\nb\n',
      view: [[0, 2, 0, 2]],
      git: '--- A\n+++ B\n@@ -1,2 +1,2 @@\n-a\r\n-b\r\n+a\n+b\n',
    },
    {
      case: 'CR LF on one side, a line changed',
      a: 'a\r\nb\r\nc\r\n',
      b: 'a\nX\nc\n',
      view: [[0, 3, 0, 3]],
      git: '--- A\n+++ B\n@@ -1,3 +1,3 @@\n-a\r\n-b\r\n-c\r\n+a\n+X\n+c\n',
    },
    {
      case: 'A without a line break at its end',
      a: 'a\nx',
      b: 'a\nx\ny\n',
      view: [[1, 1, 1, 2]],
      git: '--- A\n+++ B\n@@ -1,2 +1,3 @@\n a\n-x\n\\ No newline at end of file\n+x\n+y\n',
    },
    {
      case: 'both without a line break at their end',
      a: 'a\nb',
      b: 'a\nc',
      view: [[1, 1, 1, 1]],
      git: '--- A\n+++ B\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n\\ No newline at end of file\n',
    },
    {
      case: 'A empty',
      a: '',
      b: 'a\nb\n',
      view: [[0, 0, 0, 2]],
      git: '--- A\n+++ B\n@@ -0,0 +1,2 @@\n+a\n+b\n',
    },
    {
      // Bytes, detected as UTF-8: the line diff skips each BOM
      case: 'a BOM on both sides',
      a: '﻿a\nb\n',
      b: '﻿a\nc\n',
      form: 'hex',
      view: [[1, 1, 1, 1]],
      git: '--- A\n+++ B\n@@ -1,2 +1,2 @@\n ﻿a\n-b\n+c\n',
    },
  ])(
    'gives the patch git gives when it ignores nothing: $case',
    async ({ a, b, form, view, git }) => {
      const exactly = { compareLineEndings: true };
      const manifest = form
        ? diffDocument(hex(a), hex(b), 'lines', form, exactly)
        : diffDocument(a, b, 'lines', 'text', exactly);
      const values = { ...linesValues(a, b, view), ...patchValues(git, view) };
      const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
      expect(text).toMatchObject({ stdout: git, exitCode: 0 });
      const { result } = await runDocument({ manifest, values });
      expect(result.outputs[0].diff).toMatchObject({
        same: view.length === 0 && git === '',
        encodingA: 'utf-8',
        encodingB: 'utf-8',
        patch: git,
        exact: true,
      });
    }
  );

  it('prints nothing when the Diff finds the sides the same, and says a BOM makes them differ', async () => {
    // The line diff skips the BOM: it finds no change, as the view shows
    const [a, b] = ['\uFEFFa\nb\n', 'a\nb\n'];
    const manifest = diffDocument(hex(a), hex(b), 'lines', 'hex', { compareLineEndings: true });
    const values = linesValues(a, b, []);
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text).toMatchObject({
      stdout: '',
      stderr:
        '“Changes”: The Diff finds A and B the same, but their bytes differ: only A starts with a BOM.\n',
      exitCode: 0,
    });
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].diff).toMatchObject({ same: true, patch: '', exact: false });
  });

  it('says in one sentence each thing the sides differ in that the Diff ignores', async () => {
    const [a, b] = ['A b\r\nc\r\n', 'ab\nc\n'];
    const options = { ignoreWhitespace: true, ignoreCase: true };
    const manifest = diffDocument(a, b, 'lines', 'text', options);
    const values = linesValues(a, b, []);
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text).toMatchObject({
      stdout: '',
      stderr:
        '“Changes”: The Diff finds A and B the same, as it ignores line endings, white space and case, ' +
        'but their bytes differ: A’s lines end in CRLF and B’s in LF, some lines differ in white space ' +
        'and some lines differ in case. Turn on Compare line endings and turn off Ignore white space ' +
        'and Ignore case in the Diff to include them.\n',
      exitCode: 0,
    });
  });

  // A Diff that ignores line endings: the patch is of its own hunks, context from A; written by
  // hand, with what the program says on stderr
  const CRLF_LF =
    'The Diff ignores line endings, so this patch doesn’t give B byte for byte: A’s lines end in CRLF and B’s in LF. Turn on Compare line endings in the Diff to include them.';
  it.each([
    {
      case: 'CR LF on one side only, the same to the Diff: nothing printed',
      a: 'a\r\nb\r\n',
      b: 'a\nb\n',
      view: [],
      patch: '',
      exact: false,
      stderr:
        '“Changes”: The Diff finds A and B the same, as it ignores line endings, but their bytes differ: A’s lines end in CRLF and B’s in LF. Turn on Compare line endings in the Diff to include them.\n',
    },
    {
      case: 'CR LF on one side, a line changed',
      a: 'a\r\nb\r\nc\r\n',
      b: 'a\nX\nc\n',
      view: [[1, 1, 1, 1]],
      patch: '--- A\n+++ B\n@@ -1,3 +1,3 @@\n a\r\n-b\r\n+X\n c\r\n',
      exact: false,
      stderr: `“Changes”: ${CRLF_LF}\n`,
    },
    {
      // The Diff keeps A's "x" equal with B's "x\n": as they end differently, both go in the hunk,
      // and the patch is git's
      case: 'A without a line break at its end',
      a: 'a\nx',
      b: 'a\nx\ny\n',
      view: [[2, 0, 2, 1]],
      patchHunks: [[1, 1, 1, 2]],
      patch: '--- A\n+++ B\n@@ -1,2 +1,3 @@\n a\n-x\n\\ No newline at end of file\n+x\n+y\n',
      exact: true,
      stderr: '',
    },
  ])('gives a patch of its own hunks when it ignores line endings: $case', async c => {
    const manifest = diffDocument(c.a, c.b, 'lines');
    const values = {
      ...linesValues(c.a, c.b, c.view),
      ...patchValues(c.patch, c.patchHunks ?? c.view),
    };
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text).toMatchObject({ stdout: c.patch, stderr: c.stderr, exitCode: 0 });
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].diff).toMatchObject({
      same: c.view.length === 0,
      patch: c.patch,
      exact: c.exact,
    });
    expect(result.outputs[0]).not.toHaveProperty('note');
  });

  const hex = (text: string) => Buffer.from(text).toString('hex');

  it('gives nothing for two sides that are the same, and ends with 0', async () => {
    const values = linesValues(TWENTY, TWENTY, []);
    const manifest = diffDocument(TWENTY, TWENTY, 'lines');
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text).toMatchObject({ stdout: '', stderr: '', exitCode: 0 });
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].diff).toMatchObject({ same: true, patch: '' });
  });

  it('writes the whole patch into a file, where JSON has 64 KB of it', async () => {
    const b = Array.from({ length: 10_000 }, (_, i) => `line ${i + 1}\n`).join('');
    const manifest = diffDocument('', b, 'lines');
    // diff -u of an empty file and B: one hunk that adds every line
    const fromDiff = `--- A\n+++ B\n@@ -0,0 +1,10000 @@\n${b.replace(/^/gm, '+').slice(0, -1)}`;
    // The line index counts the newlines of each 64 KiB block
    const blocks = [0, 65_536].map(at => newlines(b.slice(at, at + 65_536)));
    const values = {
      ...linesValues('', b, [[0, 0, 0, 10_000]]),
      'node~b~lines:out': new Uint8Array(new Uint32Array(blocks).buffer),
      ...patchValues(fromDiff, [[0, 0, 0, 10_000]]),
    };
    expect(fromDiff.length).toBeGreaterThan(100_000);
    const { exitCode, log, stdout } = await runProgram({ manifest, values }, [
      ...['run', '/work/doc.bineye', '--out', 'Changes=/work/b.diff', '--allow-writes'],
      ...['--format', 'json'],
    ]);
    expect(exitCode).toBe(0);
    expect(new TextDecoder().decode(log.written['/work/b.diff'])).toBe(fromDiff);
    const [output] = (JSON.parse(stdout) as RunResult).outputs;
    expect(output.written).toEqual({ file: '/work/b.diff', size: fromDiff.length });
    expect(output.diff).not.toHaveProperty('patch');
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].diff).toMatchObject({ cut: true });
    expect((result.outputs[0].diff as { patch: string }).patch.length).toBeLessThanOrEqual(65_536);
  });

  it('says where its budget stopped it', async () => {
    const values = linesValues(TWENTY, CHANGED, [[1, 1, 1, 1]], [10, 10]);
    const { result, exitCode } = await runDocument({
      manifest: diffDocument(TWENTY, CHANGED, 'lines'),
      values,
    });
    expect(exitCode).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.outputs[0].stoppedAt).toMatchObject({
      limit: 'diffBudget',
      value: '10000',
      text: 'The diff stopped at its budget of changed lines: from line 11 of A and 11 of B, the lines aren’t compared',
    });
    // The lines past the stop aren't compared, so no patch can give B
    expect(result.outputs[0].diff).toMatchObject({ same: false, patch: '' });
  });

  it('gives each differing row of bytes, and the sizes', async () => {
    const a = '000102030405060708090a0b0c0d0e0f10111213';
    // Byte 3 differs, and 0x11 to 0x12; B has 2 more bytes
    const b = '000102ff0405060708090a0b0c0d0e0f10eeee131415';
    const values: Record<string, StandInValue> = {
      'a:out': Buffer.from(a, 'hex'),
      'b:out': Buffer.from(b, 'hex'),
      'node~bytes:summary': u64s(20, 22, 2, 3),
      'node~bytes:out': u64s(3, 4, 17, 19),
    };
    const manifest = diffDocument(a, b, 'bytes', 'hex');
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text.stdout).toBe(
      [
        '0x00000000  00 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f  00 01 02 ff 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f',
        '0x00000010  10 11 12 13                                      10 ee ee 13 14 15',
        'B is 2 bytes longer',
        '',
      ].join('\n')
    );
    const { result, exitCode } = await runDocument({ manifest, values });
    expect(exitCode).toBe(0);
    expect(result.outputs[0].diff).toEqual({
      mode: 'bytes',
      same: false,
      sizeA: 20,
      sizeB: 22,
      differing: 3,
      ranges: [
        { start: 3, end: 4 },
        { start: 17, end: 19 },
      ],
    });
  });
});

// ---- Entropy -------------------------------------------------------------------------------------

const entropyDocument = (mode: 'entropy' | 'frequency') =>
  bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [inputNode('input', 'src'), { ...viewNode('node', 'entropy', 'Map'), blockSize: 16, mode }],
        [wire('input', 'node')]
      ),
    ],
    [dataSource('src', '000102030405060708090a0b0c0d0e0f'.padEnd(64, '0'), { form: 'hex' })]
  );

/** A list of numbers of one size (list-value.ts): one after another, then its trailer */
function numberList(items: Uint8Array[]): Uint8Array {
  const stride = items[0]?.length ?? 0;
  const payload = items.length * stride;
  const list = new Uint8Array(payload + 64);
  items.forEach((item, i) => list.set(item, i * stride));
  const trailer = new DataView(list.buffer, payload);
  list.set(utf8('BML1'), payload);
  trailer.setUint16(4, 1, true);
  trailer.setUint8(6, 3);
  trailer.setBigUint64(8, BigInt(items.length), true);
  trailer.setBigUint64(16, BigInt(payload), true);
  trailer.setBigUint64(24, BigInt(stride), true);
  trailer.setBigUint64(40, BigInt(stride), true);
  return list;
}

describe('an Entropy view', () => {
  // 16 bytes of 16 values, then 16 zeros: by hand, 4 bits per byte and 0, and for all 32 bytes
  // 17/32·log2(32/17) + 15/32·log2(32) = 2.8285 bits per byte (Python: 2.8285353655857572)
  const WHOLE = 2.8285353655857572;

  it('gives the whole value’s entropy, then each block’s', async () => {
    const values = {
      'node~entropy:blocks': numberList([float(4), float(0)]),
      'node~entropy:entropy': float(WHOLE),
    };
    const manifest = entropyDocument('entropy');
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text.stdout).toBe('2.83 bits per byte\n0x00000000  4.00\n0x00000010  0.00\n');
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].entropy).toEqual({
      mode: 'entropy',
      bitsPerByte: WHOLE,
      blockSize: 16,
      blocks: [4, 0],
    });
  });

  it('says a limit stopped its op', async () => {
    const { result, exitCode } = await runDocument({
      manifest: entropyDocument('entropy'),
      values: {
        'node~entropy:blocks': numberList([float(4)]),
        'node~entropy:entropy': float(4),
      },
      limits: { 'node~entropy': { limit: 'passes', value: '64' } },
    });
    expect(exitCode).toBe(1);
    expect(result.outputs[0].stoppedAt).toMatchObject({ limit: 'passes', value: '64' });
  });

  it('counts each byte value in Frequency', async () => {
    const counts = Array.from({ length: 256 }, (_, b) => (b === 0 ? 17 : b < 16 ? 1 : 0));
    const { stdout } = await runProgram(
      {
        manifest: entropyDocument('frequency'),
        values: { 'node~freq:counts': numberList(counts.map(byteNumber)) },
      },
      ['run', '/work/doc.bineye']
    );
    expect(stdout.split('\n').slice(0, 3)).toEqual([
      '0x00: 17 (53.1 %)',
      '0x01: 1 (3.1 %)',
      '0x02: 1 (3.1 %)',
    ]);
  });

  describe('with a list of counts', () => {
    const manifest = bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            inputNode('input', 'src'),
            opNode('count', 'analyse.bytes.frequency'),
            { ...viewNode('node', 'entropy', 'Map'), blockSize: 16 },
          ],
          [
            wire('input', 'count'),
            { ...wire('count', 'node'), from: { node: 'count', port: 'counts' } },
          ]
        ),
      ],
      [dataSource('src', '4142', { form: 'hex' })]
    );
    const counts = (items: Uint8Array[]) => ({ 'count:counts': numberList(items) });

    it('gives them, whatever its mode', async () => {
      const values = counts(
        Array.from({ length: 256 }, (_, b) => byteNumber(b === 0x41 ? 3 : b === 0x42 ? 1 : 0))
      );
      const { stdout } = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
      expect(stdout).toBe('0x41: 3 (75.0 %)\n0x42: 1 (25.0 %)\n');
      const { result } = await runDocument({ manifest, values });
      expect(result.outputs[0].entropy).toMatchObject({ mode: 'frequency' });
    });

    it('says why there is no graph', async () => {
      const { result, exitCode } = await runDocument({
        manifest,
        values: counts([byteNumber(1), byteNumber(2)]),
      });
      expect(exitCode).toBe(1);
      expect(result.outputs[0].error?.text).toMatch(/^The graph takes a list of 256 counts/);
    });
  });
});

// ---- Check ---------------------------------------------------------------------------------------

const ROWS = [
  // "hello world" is 11 bytes: passes
  {
    id: 'r1',
    what: { input: 'a', prop: 'size' },
    test: 'eq',
    against: { kind: 'typed', text: '11' },
  },
  // and isn't 12: fails
  {
    id: 'r2',
    name: 'Length',
    what: { input: 'a', prop: 'size' },
    test: 'eq',
    against: { kind: 'typed', text: '12' },
  },
  // off: not counted
  {
    id: 'r3',
    disabled: true,
    what: { input: 'a', prop: 'size' },
    test: 'eq',
    against: { kind: 'typed', text: '0' },
  },
];

const checkView = (id: string, name: string, rows: object[]) => ({
  ...{ id, type: 'monitor', x: 0, y: 0, monitorType: 'check', kindVersion: 1, checkVersion: 1 },
  ...{ width: 400, height: 200, name, inputs: ['a'], rows },
});

function checkDocument(checks: object[], more: object[] = []) {
  const ids = checks.map(check => (check as { id: string }).id);
  return bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [inputNode('input', 'src', 'Input'), ...checks, ...more],
        ids.map(id => wire('input', id, 'a'))
      ),
    ],
    [dataSource('src', 'hello world')]
  );
}

/** Each row's ends in the hidden graph, as the projection gives them */
function checkGraphs(manifest: object): Map<string, CheckGraph> {
  registerOpTexts();
  const parsed = parseManifest(JSON.stringify(manifest), { isEffectOp });
  if (!parsed.success) throw new Error('the test document is wrong');
  const [sheet] = fromManifest(parsed.manifest).sheets;
  const checks = new Map<string, CheckGraph>();
  projectGraph(sheet, () => ({ hex: '' }), { checks });
  return checks;
}

/** Each row's verdict, and its sides for one that fails: the input's size, and the typed number */
function rowValues(graph: CheckGraph, verdicts: Record<string, StandInValue>) {
  const typed: Record<string, number> = { r1: 11, r2: 12 };
  const values: Record<string, StandInValue> = {};
  for (const [row, ends] of graph.rows) {
    values[`${ends.final}:${ends.finalPort}`] = verdicts[row];
    values[`${ends.left.node}:${ends.left.port}`] = byteNumber(11);
    if (ends.right) values[`${ends.right.node}:${ends.right.port}`] = byteNumber(typed[row]);
  }
  return values;
}

describe('a Check', () => {
  const manifest = checkDocument([checkView('check', 'Header', ROWS)]);
  const graph = checkGraphs(manifest).get('check') as CheckGraph;

  it('says passed when every row passed', async () => {
    const values = rowValues(graph, { r1: new Uint8Array([1]), r2: new Uint8Array([1]) });
    const { stdout, exitCode } = await runProgram({ manifest, values }, [
      'run',
      '/work/doc.bineye',
    ]);
    expect(stdout).toBe('passed\n');
    expect(exitCode).toBe(0);
  });

  it('says failed, and why each row that failed did, and ends with 1', async () => {
    const values = rowValues(graph, { r1: new Uint8Array([1]), r2: new Uint8Array([0]) });
    const text = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(text.exitCode).toBe(1);
    const [verdict, row, ...rest] = text.stdout.split('\n');
    expect(verdict).toBe('failed');
    expect(row).toBe('Length (a size = 12): 11 is not = 12');
    expect(rest).toEqual(['']);
    const { result } = await runDocument({ manifest, values });
    expect(result.ok).toBe(false);
    expect(result.outputs[0].check).toMatchObject({
      passed: false,
      rows: [
        { text: 'a size = 11', passed: true },
        { name: 'Length', text: 'a size = 12', passed: false },
      ],
    });
    expect(result.outputs[0].check?.rows[1].reason).toBe('11 is not = 12');
  });

  it('writes its text into a file: the verdict and each row that failed', async () => {
    const values = rowValues(graph, { r1: new Uint8Array([1]), r2: new Uint8Array([0]) });
    const { exitCode, log, stdout } = await runProgram({ manifest, values }, [
      ...['run', '/work/doc.bineye', '--out', 'Header=/work/check.txt', '--allow-writes'],
    ]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: '' });
    expect(new TextDecoder().decode(log.written['/work/check.txt'])).toBe(
      'failed\nLength (a size = 12): 11 is not = 12\n'
    );
  });

  it('fails a row on its own error, and one whose input failed isn’t checked', async () => {
    const own = graph.rows.get('r1')?.final ?? '';
    const values = rowValues(graph, {
      r1: { key: 'engine.errors.inputMissing', node: own },
      r2: { key: 'engine.errors.inputMissing', node: 'input' },
    });
    const { result } = await runDocument({ manifest, values });
    const [first, second] = result.outputs[0].check?.rows ?? [];
    expect(first).toMatchObject({ passed: false });
    expect(second).toMatchObject({ passed: false });
    // Its words say the input's value failed, in the engine's words
    expect(second.reason).toMatch(/^a’s value failed: /);
  });

  it('says what is wrong with a pin before the row’s value, as the app does', async () => {
    const op = (id: string, name: string) => ({
      ...{ id, type: 'op', op: name, opVersion: 1, x: 0, y: 0, params: {}, forms: {} },
    });
    const pins = [{ id: 'p1', name: 'gone', path: '$.gone', type: 'text' }];
    // Without a name, so it isn't one of the outputs
    const tree = { ...viewNode('tree', 'tree', ''), kindVersion: 1, pins };
    const behindPin = bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            inputNode('input', 'src', 'Input'),
            ...[op('parse', 'parse.json.parse'), tree, op('decode', 'encode.base64.decode')],
            checkView('check', 'Header', [ROWS[0]]),
          ],
          [
            wire('input', 'parse'),
            wire('parse', 'tree'),
            { from: { node: 'tree', port: 'p1' }, to: { node: 'decode', port: 'in' } },
            wire('decode', 'check', 'a'),
          ]
        ),
      ],
      [dataSource('src', '{}')]
    );
    const checked = checkGraphs(behindPin).get('check') as CheckGraph;
    const { result } = await runDocument({
      manifest: behindPin,
      values: rowValues(checked, {
        r1: { key: 'record.path.text.errors.notFound', node: 'tree~pin~p1' },
      }),
    });
    const [row] = result.outputs[0].check?.rows ?? [];
    expect(row.passed).toBe(false);
    expect(row.reason).toBe('a’s value failed: The path finds nothing in this data');
  });

  it('keeps a failed row whose facts the engine refuses, without them', async () => {
    const values = rowValues(graph, { r1: new Uint8Array([1]), r2: new Uint8Array([0]) });
    const left = graph.rows.get('r2')?.left;
    values[`${left?.node}:${left?.port}`] = { refused: { code: 'denied' } };
    const { result, exitCode } = await runDocument({ manifest, values });
    expect(exitCode).toBe(1);
    const [first, second] = result.outputs[0].check?.rows ?? [];
    expect(first).toEqual({ text: 'a size = 11', passed: true });
    expect(second).toEqual({ name: 'Length', text: 'a size = 12', passed: false });
  });

  it('gives the engine’s refusal of a verdict as the Check’s error, and the run goes on', async () => {
    const final = graph.rows.get('r2');
    const values = rowValues(graph, { r1: new Uint8Array([1]), r2: new Uint8Array([0]) });
    values[`${final?.final}:${final?.finalPort}`] = { refused: { code: 'denied' } };
    const { result, exitCode } = await runDocument({ manifest, values });
    expect(exitCode).toBe(1);
    expect(result.outputs[0].check).toBeUndefined();
    expect(result.outputs[0].error).toMatchObject({ key: 'engine.errors.transport' });
  });
});

describe('a view with a port not wired', () => {
  const only = (nodes: object[], edges: object[]) =>
    bitsMixerDocument(
      [bitsMixerSheet('s', 'Sheet', nodes, edges)],
      [dataSource('src-a', 'one'), dataSource('src-b', 'two')]
    );
  const inputs = [inputNode('a', 'src-a', 'A'), inputNode('b', 'src-b', 'B')];

  it('says so in a Diff’s own words', async () => {
    const one = await runDocument({
      manifest: only([...inputs, diffView('lines')], [wire('a', 'node', 'a')]),
    });
    expect(one.exitCode).toBe(1);
    expect(one.result.outputs[0].error).toMatchObject({
      key: 'tools.bitsmixer.nodes.diff.oneInput',
      values: { side: 'B' },
      text: 'Wire a value into B too',
    });
    const none = await runDocument({ manifest: only([...inputs, diffView('lines')], []) });
    expect(none.result.outputs[0].error).toMatchObject({
      key: 'tools.bitsmixer.nodes.diff.noInput',
      text: 'Wire two values into A and B',
    });
  });

  it('says so in an Entropy view’s own words', async () => {
    const { result } = await runDocument({
      manifest: only([...inputs, { ...viewNode('node', 'entropy', 'Map'), blockSize: 16 }], []),
    });
    expect(result.outputs[0].error).toMatchObject({
      key: 'tools.bitsmixer.nodes.entropy.noInput',
      text: 'Wire bytes into it',
    });
  });

  it('leaves a Check’s rows to say which input isn’t wired, in the view’s words', async () => {
    const manifest = bitsMixerDocument(
      [bitsMixerSheet('s', 'Sheet', [checkView('check', 'Header', [ROWS[0]])], [])],
      []
    );
    const { result } = await runDocument({ manifest });
    const [row] = result.outputs[0].check?.rows ?? [];
    // The row's own words: nodes.check.why.notWired
    expect(row).toEqual({ text: 'a size = 11', passed: false, reason: 'a isn’t wired' });
  });
});

describe('run --checks', () => {
  const failing = checkView('second', 'Footer', [ROWS[1]]);
  const manifest = checkDocument(
    [checkView('check', 'Header', ROWS), failing],
    [viewNode('view', 'text', 'Shown')]
  );
  const graphs = checkGraphs(manifest);
  const values = {
    ...rowValues(graphs.get('check') as CheckGraph, {
      r1: new Uint8Array([1]),
      r2: new Uint8Array([1]),
    }),
    ...rowValues(graphs.get('second') as CheckGraph, { r2: new Uint8Array([0]) }),
  };

  it('runs only the Checks without --out, and says which failed', async () => {
    const { stdout, stderr, exitCode } = await runProgram({ manifest, values }, [
      'run',
      '/work/doc.bineye',
      '--checks',
    ]);
    expect(stdout).toBe('');
    expect(exitCode).toBe(1);
    const [summary, failure] = stderr.split('\n');
    expect(summary).toBe('2 Checks: 1 passed, 1 failed');
    expect(failure).toBe('  Sheet, Footer: Length (a size = 12): 11 is not = 12');
  });

  it('gives the Checks beside the outputs asked for, in JSON', async () => {
    const { result, exitCode } = await runDocument(
      { manifest, values: { ...values, 'input:out': utf8('hello world') } },
      undefined,
      '--out',
      'Shown',
      '--checks'
    );
    expect(exitCode).toBe(1);
    expect(result.outputs.map(({ name }) => name)).toEqual(['Shown']);
    expect(result.checks?.map(check => ('check' in check ? check.check?.passed : null))).toEqual([
      true,
      false,
    ]);
  });

  it('says there is no Check, and ends with 0', async () => {
    const { stderr, exitCode } = await runProgram(
      { manifest: diffDocument('a', 'a', 'lines'), values: {} },
      ['run', '/work/doc.bineye', '--checks']
    );
    expect(stderr).toBe('The document has no Check.\n');
    expect(exitCode).toBe(0);
  });

  it('refuses --format raw with the Checks alone: they write nothing to stdout', async () => {
    const { stdout, stderr, exitCode } = await runProgram({ manifest, values }, [
      'run',
      '/work/doc.bineye',
      '--checks',
      '--format',
      'raw',
    ]);
    expect(stdout).toBe('');
    expect(stderr).toMatch(
      /The Checks write nothing to stdout, so --format raw has nothing to give\. Leave it out, or name an output with --out\./
    );
    expect(exitCode).toBe(2);
  });

  it('lists the Checks under their own heading in describe', async () => {
    const { stdout } = await runProgram({ manifest, values }, ['describe', '/work/doc.bineye']);
    expect(stdout).toContain(
      'Checks, run with --checks:\n  Header (s/check)\n  Footer (s/second)\n'
    );
  });
});

describe('a time-out while the script computes', () => {
  it('prints in JSON what was done, the rest with the time-out as its error', async () => {
    const manifest = bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            inputNode('a', 'src-a'),
            inputNode('b', 'src-b'),
            viewNode('one', 'hex', 'One'),
            viewNode('two', 'hex', 'Two'),
          ],
          [wire('a', 'one'), wire('b', 'two')]
        ),
      ],
      [dataSource('src-a', 'x'), dataSource('src-b', 'y')]
    );
    // The stand-in throws for a value it isn't given, as the program's interrupt stops the script
    const run = runProgram({ manifest, values: { 'a:out': utf8('x') } }, [
      'run',
      '/work/doc.bineye',
      '--format',
      'json',
    ]);
    await expect(run).rejects.toThrow('b:out');
    const log = installHost({});
    expect(outOfTime()).toBe(1);
    const result = JSON.parse(log.stdout) as RunResult;
    expect(result.ok).toBe(false);
    expect(result.outputs).toMatchObject([
      { name: 'One', hex: '78' },
      { name: 'Two', error: { key: 'cli.output.outOfTime' } },
    ]);
    expect(log.stderr).toBe('bineye-cli: The time given with --max-time ran out.\n');
  });
});

// ---- A written file is whole ---------------------------------------------------------------------

describe('a file a view’s text is written into', () => {
  // Past the 65,536 lines the text form shows
  const MANY = 70000;
  const write = (given: Parameters<typeof runDocument>[0], name: string, file: string) =>
    runDocument(given, '/work/doc.bineye', '--out', `${name}=${file}`, '--allow-writes');
  const linesOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8').trimEnd().split('\n');

  it('has every block of an Entropy view', async () => {
    const blocks = Array.from({ length: MANY }, (_, i) => (i % 2 ? 4 : 0));
    const values = {
      'node~entropy:blocks': numberList(blocks.map(float)),
      'node~entropy:entropy': float(2),
    };
    const { result, log, exitCode } = await write(
      { manifest: entropyDocument('entropy'), values },
      'Map',
      '/work/map.txt'
    );
    expect(exitCode).toBe(0);
    const lines = linesOf(log.written['/work/map.txt']);
    // The whole value's line, then one a block: 16 bytes each
    expect(lines).toHaveLength(MANY + 1);
    expect(lines[MANY]).toBe(`0x${((MANY - 1) * 16).toString(16).padStart(8, '0')}  4.00`);
    expect(result.ok).toBe(true);
    expect(result.outputs[0].written).toEqual({ file: '/work/map.txt', size: expect.any(Number) });
  });

  // Each row of 16 bytes has its first byte changed
  // Each row of 16 bytes has its first byte changed: a range a row, more than the 65,536 ranges
  // the text form reads
  const a = Buffer.alloc(MANY * 16);
  const rowsDiff = {
    manifest: diffDocument('', '', 'bytes', 'hex'),
    values: {
      'a:out': a,
      'b:out': Buffer.from(a.map((byte, i) => (i % 16 ? byte : 1))),
      'node~bytes:summary': u64s(a.length, a.length, MANY, MANY),
      'node~bytes:out': u64Array(
        Array.from({ length: MANY }, (_, i) => [i * 16, i * 16 + 1]).flat()
      ),
    },
  };

  it('has every row of a Diff of bytes, where the text form stops', async () => {
    const { result, log, exitCode } = await write(rowsDiff, 'Changes', '/work/d.txt');
    expect(exitCode).toBe(0);
    expect(result.ok).toBe(true);
    const lines = linesOf(log.written['/work/d.txt']);
    expect(lines).toHaveLength(MANY);
    // The last row: 69,999 × 16 = 1,119,984 = 0x1116f0, its first byte 00 in A and 01 in B
    expect(lines[MANY - 1]).toMatch(/^0x001116f0 {2}00 00 .* {2}01 00 /);
    const text = await runProgram(rowsDiff, ['run', '/work/doc.bineye']);
    expect(text.stdout).toContain('Showing the first 65,536 of 70,000 differing ranges');
  });
});
