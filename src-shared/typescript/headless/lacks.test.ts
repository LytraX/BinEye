/**
 * @jest-environment node
 */
import { callTool } from '../mcp/test-calls';
import type { RunResult } from './output';
import type { StandIn } from './test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  CONTAINER,
  dataSource,
  inputNode,
  opNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
  wire,
} from './test-documents';

const DECODE = 'image.file.decode';
const LISTS = 'tools.bitsmixer.list';
const NODES = 'tools.bitsmixer.nodes.decode';

/** A list with no items left (list-value.ts): its trailer alone */
function emptyList(skipped: number, firstSkipped: number): Uint8Array {
  const list = new DataView(new ArrayBuffer(64));
  utf8('BML1').forEach((byte, at) => list.setUint8(at, byte));
  list.setUint16(4, 1, true);
  list.setUint8(6, 1);
  list.setBigUint64(48, BigInt(skipped), true);
  list.setBigUint64(56, BigInt(firstSkipped), true);
  return new Uint8Array(list.buffer);
}

/** A file into Decode image, and `port` of it into an op whose result has the name Out */
const decoded = (port: string, op: string, facts: object, more: object = {}): StandIn => ({
  manifest: bitsMixerDocument(
    [
      bitsMixerSheet(
        'sheet-1',
        'Pictures',
        [
          inputNode('in', 'src'),
          opNode('dec', DECODE),
          opNode('op', op),
          viewNode('out', 'text', 'Out'),
        ],
        [
          wire('in', 'dec'),
          { from: { node: 'dec', port }, to: { node: 'op', port: 'in' } },
          wire('op', 'out'),
        ]
      ),
    ],
    [dataSource('src', 'GIF')]
  ),
  otherValues: utf8('1'),
  values: { 'dec:facts': utf8(JSON.stringify(facts)), 'dec:all': emptyList(2, 27) },
  ...more,
});

const ofDecode = (key: string, text: string) => ({
  ...{ sheet: 'Pictures', sheetId: 'sheet-1', id: 'dec' },
  ...{ key, text },
});
const DAMAGE = { key: `${DECODE}.errors.fileEnds`, values: { offset: '0x3A00' } };

it('says which frames All frames left out, and nothing of the picture nobody asked for', async () => {
  const given = decoded('all', 'list.shape.count', { frames: 28, first: 1, noEnd: true });
  const { result, exitCode, log } = await runDocument(given);
  const text =
    '2 frames, from frame 27 on, were left out: the file is damaged there (Keep damaged)';
  expect(result.warnings).toEqual([ofDecode(`${LISTS}.damagedHint`, text)]);
  expect([result.ok, exitCode]).toEqual([true, 0]);
  expect(log.windows.map(({ port }) => port)).not.toContain('dec:facts');
  const said = await runProgram(given, ['run', '/work/doc.bineye']);
  expect(said.stderr).toBe(`“sheet-1/dec”: ${text}\n`);
  expect(said.stdout).not.toBe('');
});

it('says what a picture was kept of, and what its file lacks', async () => {
  const facts = { frames: 1, first: 1, rows: 90, of: 120, damage: DAMAGE, coarse: true };
  const { result } = await runDocument(decoded('image', 'image.file.encode', facts));
  expect(result.warnings).toEqual([
    ofDecode(`${NODES}.kept`, expect.stringMatching(/^90 rows kept\. ./) as string),
    ofDecode(`${NODES}.coarse`, 'The file stops before its finest details'),
  ]);
});

it('says nothing of a whole file, nor of one whose output has an error', async () => {
  const whole = decoded('image', 'image.file.encode', { frames: 1, first: 1 });
  expect((await runDocument(whole)).result).not.toHaveProperty('warnings');
  const facts = { frames: 1, first: 1, noEnd: true };
  const failed = decoded('image', 'image.file.encode', facts, {
    values: { 'dec:facts': utf8(JSON.stringify(facts)), 'op:out': { key: 'engine.errors.time' } },
  });
  expect((await runDocument(failed)).result).not.toHaveProperty('warnings');
});

describe('a node run per item', () => {
  const manifest = bitsMixerDocument(
    [
      bitsMixerSheet(
        'sheet-1',
        'Files',
        [
          inputNode('in', 'src'),
          opNode('split', 'list.split.split'),
          opNode('dec', DECODE),
          viewNode('out', 'text', 'Out'),
        ],
        [
          wire('in', 'split'),
          wire('split', 'dec'),
          { from: { node: 'dec', port: 'frames' }, to: { node: 'out', port: 'in' } },
        ]
      ),
    ],
    [dataSource('src', 'a')]
  );
  const skippedList = [{ item: 2, error: { key: `${DECODE}.errors.unknown`, values: {} } }];
  const given = {
    manifest,
    otherValues: emptyList(0, 0),
    lifts: { dec: { items: 4, done: 4, skipped: 3, skippedList } },
  };

  it('says which items it left out, and why', async () => {
    const { result, exitCode } = await runDocument(given);
    const [warning] = result.warnings ?? [];
    expect(warning).toMatchObject({ id: 'dec', key: `${LISTS}.skippedHint` });
    const [count, first, more] = warning.text.split('\n');
    expect(count).toBe('3 items didn’t fit and were left out (Items that don’t fit: Skip)');
    expect(first).toMatch(/^Item 2: ./);
    expect(more).toBe('… and 2 more');
    expect(exitCode).toBe(0);
  });

  it('says so of an output that no list can hold', async () => {
    const run = async (id: string) => {
      const { log, exitCode } = await runProgram(given, [
        ...['run', '/work/doc.bineye', '--out-id', `sheet-1/${id}`, '--format', 'json'],
      ]);
      return { exitCode, ...(JSON.parse(log.stdout) as RunResult).outputs[0] };
    };
    const { error, exitCode } = await run('dec.all');
    expect(error).toMatchObject({ key: `${LISTS}.noList`, text: 'no value for a list' });
    expect(exitCode).toBe(1);
  });

  it('an agent hears it beside the value', async () => {
    const { reply } = await callTool<RunResult>(
      'run_document',
      { document: '/work/doc.bineye', outputs: ['Out'] },
      { ...given, files: { '/work/doc.bineye': CONTAINER } }
    );
    expect(reply.warnings?.map(({ id }) => id)).toEqual(['dec']);
  });
});
