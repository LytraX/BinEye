/**
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callTool } from '../mcp/test-calls';
import type { Description } from './commands/describe';
import type { RunResult } from './output';
import { CONTAINER, runProgram, utf8 } from './test-documents';

const FIXTURE = '../format/__fixtures__/4.3.0/embedded-values.bitsmixer.bineye';
const DOC = '/work/doc.bineye';
const [TEXT, LIST, PICTURE, EMPTY] = [1, 2, 3, 4].map(n => `sources/src-${n}/1.bin`);

/** The stored entries of a container that BinEye wrote, from its last directory */
function entriesOf(file: Buffer): Map<string, { bytes: Buffer; crc: number }> {
  const records = file.lastIndexOf('PK\x06\x06');
  const directory = Number(file.readBigUInt64LE(records + 40));
  const entries = new Map<string, { bytes: Buffer; crc: number }>();
  for (let at = records - directory; at < records; ) {
    const [name, extra, comment] = [28, 30, 32].map(field => file.readUInt16LE(at + field));
    const called = file.toString('utf8', at + 46, at + 46 + name);
    const [size32, offset32] = [20, 42].map(field => file.readUInt32LE(at + field));
    // A 64-bit field stands for each 32-bit one that is full, in the order size, packed size, offset
    const wide = at + 46 + name + 4;
    const isWide = size32 === 0xffffffff;
    const size = isWide ? Number(file.readBigUInt64LE(wide)) : size32;
    const offset =
      offset32 === 0xffffffff ? Number(file.readBigUInt64LE(wide + (isWide ? 16 : 0))) : offset32;
    const data = offset + 30 + file.readUInt16LE(offset + 26) + file.readUInt16LE(offset + 28);
    entries.set(called, {
      bytes: file.subarray(data, data + size),
      crc: file.readUInt32LE(at + 16),
    });
    at += 46 + name + extra + comment;
  }
  return entries;
}

/** The released document as the program's host has it, with a byte of these entries changed */
function host(damaged: readonly string[]) {
  const entries = entriesOf(readFileSync(join(__dirname, FIXTURE)));
  const manifest = JSON.parse(entries.get('manifest.json')?.bytes.toString() ?? '') as object;
  const values = [TEXT, LIST, PICTURE, EMPTY].map(name => {
    const { bytes = Buffer.alloc(0), crc = 0 } = entries.get(name) ?? {};
    const now = Uint8Array.from(bytes);
    if (damaged.includes(name)) now[now.length - 1] ^= 1;
    return { name, bytes: now, crc };
  });
  return {
    files: { [DOC]: CONTAINER },
    manifest,
    entryBytes: Object.fromEntries(values.map(({ name, bytes }) => [name, bytes])),
    marks: Object.fromEntries(
      values.map(({ name, bytes, crc }): [string, [number, number]] => [name, [bytes.length, crc]])
    ),
    otherValues: utf8('a value'),
  };
}

const VALUE = 'This value is damaged in the file';
const PICTURE_TEXT = 'A picture here is damaged in the file';
const warning = (id: string, name: string, text = VALUE) => ({
  ...{ sheet: 'Values', sheetId: 'sheet-1', id, name, text },
  key: `tools.bitsmixer.status.${text === VALUE ? 'damagedValue' : 'damagedPicture'}`,
});
const OF_TEXT = warning('text', 'Text');
const OF_SAME = warning('same', 'Same text');

async function run(damaged: readonly string[], ...options: string[]) {
  const words = ['run', DOC, ...options, '--format', 'json'];
  const { log, exitCode } = await runProgram(host(damaged), words);
  return { result: JSON.parse(log.stdout) as RunResult, exitCode, log };
}

describe('run', () => {
  it.each<[string, string[], string[], object[] | undefined]>([
    ['the node that holds it', [TEXT], ['--out-id', 'sheet-1/h1.out'], [OF_TEXT]],
    ['each that a result is made from', [TEXT], ['--all'], [OF_TEXT, OF_SAME]],
    [
      'a Report’s picture',
      [PICTURE],
      ['--out', 'Report'],
      [warning('report', 'Report', PICTURE_TEXT)],
    ],
    [
      'no node whose value was given',
      [TEXT],
      ['--out-id', 'sheet-1/h1.out', '--in', 'Text=1'],
      undefined,
    ],
    [
      'nothing of a value no result is made from',
      [LIST],
      ['--out-id', 'sheet-1/h1.out'],
      undefined,
    ],
    ['nothing of sound values', [], ['--all'], undefined],
  ])('names %s', async (_, damaged, options, warnings) => {
    const { result, exitCode } = await run(damaged, ...options);
    expect(result.warnings).toEqual(warnings);
    expect('warnings' in result).toBe(!!warnings);
    expect([result.ok, exitCode]).toEqual([true, 0]);
  });

  it('says it on stderr, with the values as they are on stdout', async () => {
    const words = ['run', DOC, '--out-id', 'sheet-1/h1.out'];
    const sound = await runProgram(host([]), words);
    const { log, exitCode } = await runProgram(host([TEXT]), words);
    expect(log.stdout).toBe(sound.log.stdout);
    expect(log.stderr).toBe(`“Text”: ${VALUE}\n`);
    expect(exitCode).toBe(0);
  });
});

describe('describe', () => {
  it('names each node that holds one, and reads an entry of two nodes once', async () => {
    const { log } = await runProgram(host([TEXT, LIST, PICTURE]), [
      'describe',
      DOC,
      '--format',
      'json',
    ]);
    const { warnings } = JSON.parse(log.stdout) as Description;
    const list = warning('list', 'List');
    expect(warnings).toEqual([OF_TEXT, OF_SAME, list, warning('report', 'Report', PICTURE_TEXT)]);
    const begun = log.commands.filter(({ cmd, at }) => cmd === 'docCheck' && at === undefined);
    expect(begun.map(({ entry }) => entry)).toEqual([TEXT, LIST, EMPTY, PICTURE]);
  });

  it('says nothing of an entry that the engine can’t compare', async () => {
    const { entryBytes: _bytes, ...given } = host([]);
    void _bytes;
    const entries = [TEXT, LIST, PICTURE, EMPTY];
    const { log } = await runProgram({ ...given, entries }, ['describe', DOC]);
    expect(log.stderr).toBe('');
  });
});

describe('an agent’s tools', () => {
  const ask = async (name: string, args: object) => {
    const { reply } = await callTool<{ warnings?: object[] }>(
      name,
      { document: DOC, ...args },
      host([TEXT, PICTURE])
    );
    expect(reply.error).toBeUndefined();
    return reply.warnings?.map(one => ('id' in one ? one.id : null));
  };

  it('say it beside what they give', async () => {
    expect(await ask('describe_document', {})).toEqual(['text', 'same', 'report']);
    expect(await ask('describe_document', { node: 'Text' })).toEqual(['text']);
    expect(await ask('describe_document', { node: 'List' })).toBeUndefined();
    const whole = { sheets: ['Values'], full: true };
    expect(await ask('describe_document', whole)).toEqual(['text', 'same', 'report']);
    expect(await ask('run_document', { outputs: ['sheet-1/h1.out'] })).toEqual(['text']);
    expect(await ask('read_value', { output: 'sheet-1/h2.out' })).toEqual(['same']);
    expect(await ask('read_value', { output: 'Text' })).toEqual(['text']);
    expect(await ask('read_value', { output: 'List' })).toBeUndefined();
  });
});
