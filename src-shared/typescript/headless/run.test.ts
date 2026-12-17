/**
 * @jest-environment node
 */
import { TextEncoder as NodeTextEncoder } from 'node:util';
import { installHost, type StandIn } from './test-host';
import { BITSMIXER_MIMETYPE } from '../format/bitsmixer/schema';
import { DETECT_BYTES } from '../format/common/detect';
import { run } from './main';
import type { RunResult } from './output';

/** Not the script's own, which needs a host */
const utf8 = (text: string) => new NodeTextEncoder().encode(text);

async function runDocument(given: StandIn, path = '/work/doc.bineye') {
  const log = installHost({
    ...given,
    files: { '/work/doc.bineye': given.manifest ? CONTAINER : '', ...given.files },
  });
  const { text, exitCode } = await run(path);
  return { log, exitCode, result: JSON.parse(text) as RunResult };
}

/** How a BitsMixer document's file starts: the engine reads the rest */
const CONTAINER = new Uint8Array(DETECT_BYTES);
CONTAINER.set([0x50, 0x4b, 3, 4]);
CONTAINER[26] = 'mimetype'.length;
CONTAINER.set(utf8(`mimetype${BITSMIXER_MIMETYPE}`), 30);

describe('a Words document', () => {
  const number = (id: string, int: string, bits: number, signMap = {}) => ({
    ...{ id, type: 'number', x: 0, y: 0, refId: null, int, intResolution: bits, signMap },
    converters: ['A16'],
  });
  const monitor = (id: string, name?: string, signed = false) => ({
    ...{ id, type: 'monitor', x: 0, y: 0, monitorType: 'number', converters: [], signed },
    ...(name ? { name } : {}),
  });
  const edge = (from: string, to: string) => ({
    from: { node: from, port: 'output' },
    to: { node: to, port: 'input' },
  });
  const words = (nodes: object[], edges: object[]) =>
    JSON.stringify({
      tool: 'words',
      version: 2,
      sheets: [
        {
          ...{ id: 's', displayName: 'Sheet', type: 'calculator', zoom: 1, pan: { x: 0, y: 0 } },
          ...{ nodes, edges },
        },
      ],
    });
  const runWords = (nodes: object[], edges: object[]) =>
    runDocument({ files: { '/work/doc.bineye': words(nodes, edges) } });

  it('prints each named monitor, and no other', async () => {
    const { result, exitCode } = await runWords(
      [number('n', '0x2a', 32), monitor('a', 'Answer'), monitor('b')],
      [edge('n', 'a'), edge('n', 'b')]
    );
    expect(exitCode).toBe(0);
    expect(result).toMatchObject({ version: 1, document: 'doc.bineye', ok: true, notRun: [] });
    expect(result.outputs).toEqual([
      {
        ...{ sheet: 'Sheet', sheetId: 's', name: 'Answer', id: 'a', type: 'number' },
        ...{ number: 42, bits: 32, signed: false, hex: '0000002a' },
      },
    ]);
  });

  it('prints every digit of an integer past 2^53, as text', async () => {
    const { result } = await runWords(
      [number('n', '0x8000000000000000000000000000000a', 128), monitor('a', 'Big')],
      [edge('n', 'a')]
    );
    expect(result.outputs[0].number).toBe('170141183460469231731687303715884105738');
  });

  it('says a named monitor with no wire has no value, by the key the app shows', async () => {
    const { result, exitCode } = await runWords([monitor('a', 'Alone')], []);
    expect(exitCode).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.outputs[0].error).toEqual({
      key: 'tools.words.nodes.monitorEmpty.noValue',
      node: 'a',
    });
  });

  it.each([
    ['not JSON', '{', 'messages.document.load.invalidJson'],
    ['a ZIP of something else', 'PK\u0003\u0004', 'messages.document.load.notToolDocument'],
    ['of no tool', '{}', 'messages.document.load.invalidStructure'],
  ])('names the error of a file that is %s', async (_, content, key) => {
    const { result, exitCode } = await runDocument({ files: { '/work/doc.bineye': content } });
    expect(exitCode).toBe(3);
    expect(result.error).toEqual({ key });
  });
});

it('gives the values of the sentence too', async () => {
  const newer = '{"tool":"words","version":99}';
  const { result } = await runDocument({ files: { '/work/doc.bineye': newer } });
  expect(result.error).toEqual({
    key: 'messages.document.load.newerVersion',
    values: { version: '99' },
  });
});

it('says which file is missing by a key, and opens the path in full', async () => {
  const { result, exitCode, log } = await runDocument({}, 'none.bineye');
  expect(exitCode).toBe(3);
  expect(result.error).toEqual({ key: 'cli.file.missing' });
  expect(log.opened).toEqual(['/work/none.bineye']);
});

it('says why a document that is there has no bytes', async () => {
  const { result, exitCode } = await runDocument({
    files: { '/work/doc.bineye': { error: 'locked' } },
  });
  expect(exitCode).toBe(3);
  expect(result.error).toEqual({ key: 'cli.file.locked' });
});

describe('a BitsMixer document', () => {
  const OUT = { sheet: 'Sheet', sheetId: 's', name: 'Out', id: 'm' };
  const view = { x: 0, y: 0 };
  const manifest = (nodes: object[], edges: object[], sources: object[] = []) => ({
    ...{ tool: 'bitsmixer', version: 1, id: 'doc' },
    sheets: [{ id: 's', displayName: 'Sheet', zoom: 1, pan: view, nodes, edges }],
    sources,
  });
  const input = { id: 'in', type: 'input', ...view, source: 'src' };
  const text = { id: 'src', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' };
  const link = {
    ...{ id: 'src', kind: 'file', kindVersion: 1, mode: 'linked', name: 'big.bin' },
    fingerprint: { size: 1000 },
    path: { relative: 'big.bin', absolute: '/elsewhere/big.bin', platform: 'posix' },
  };
  const opNode = (id: string, op: string) => ({
    ...{ id, type: 'op', ...view, op, opVersion: 1, params: {} },
  });
  const monitor = (monitorType: string) => ({
    ...{ id: 'm', type: 'monitor', ...view, monitorType, name: 'Out' },
    ...{ width: 400, height: 200, ...(monitorType === 'entropy' ? { kindVersion: 1 } : {}) },
  });
  const wire = (from: string, to: string) => ({
    from: { node: from, port: 'out' },
    to: { node: to, port: 'in' },
  });
  const hashOf = (source: object, monitorType = 'hex') =>
    manifest(
      [input, opNode('sha', 'hash.sha1.digest'), monitor(monitorType)],
      [wire('in', 'sha'), wire('sha', 'm')],
      [source]
    );

  it('loads the sheet with its inline data, and prints the bytes wired into the monitor', async () => {
    const { result, exitCode, log } = await runDocument({
      manifest: hashOf({ ...text, value: 'abc' }),
      values: { 'sha:out': Uint8Array.from([1, 2, 0xff]) },
    });
    expect(result.outputs).toEqual([{ ...OUT, type: 'bytes', size: 3, hex: '0102ff' }]);
    expect(exitCode).toBe(0);
    const graph = log.commands.find(c => c.cmd === 'load')?.graph as { nodes: object };
    expect(graph.nodes).toMatchObject({ in: { value: { hex: '616263' } } });
  });

  it('hands a linked file over by name and never reads it', async () => {
    const { result, log } = await runDocument({
      manifest: hashOf(link),
      files: { '/work/big.bin': 'x'.repeat(1000) },
      values: { 'sha:out': new Uint8Array(32) },
    });
    expect(result.ok).toBe(true);
    const graph = log.commands.find(c => c.cmd === 'load')?.graph as { nodes: object };
    expect(graph.nodes).toMatchObject({ in: { value: { file: '/work/big.bin' } } });
    expect(log.windows).toEqual([{ port: 'sha:out', offset: 0, length: 64 * 1024 }]);
  });

  it('gives a missing linked file as the error of what comes after it', async () => {
    const { result, exitCode } = await runDocument({ manifest: hashOf(link) });
    expect(exitCode).toBe(1);
    expect(result.outputs[0].error).toEqual({
      key: 'tools.bitsmixer.sources.missing',
      values: { name: 'big.bin', tried: 'big.bin or /elsewhere/big.bin' },
      node: 'in',
    });
  });

  it('names a link that no path says where to find', async () => {
    const { result } = await runDocument({ manifest: hashOf({ ...link, path: undefined }) });
    expect(result.outputs[0].error).toEqual({
      key: 'tools.bitsmixer.sources.missingNowhere',
      values: { name: 'big.bin' },
      node: 'in',
    });
  });

  it('never takes a file of the same name that the link does not name', async () => {
    const { result } = await runDocument({
      manifest: hashOf({ ...link, path: { relative: 'sub/big.bin', platform: 'posix' } }),
      files: { '/work/big.bin': 'another' },
    });
    expect(result.outputs[0].error?.key).toBe('tools.bitsmixer.sources.missing');
  });

  it('stops at a linked file that is there and can not be opened', async () => {
    const { result } = await runDocument({
      manifest: hashOf(link),
      files: { '/work/big.bin': { error: 'denied' }, '/elsewhere/big.bin': 'another' },
    });
    expect(result.outputs[0].error).toEqual({
      key: 'tools.bitsmixer.sources.blocked.denied',
      values: { name: 'big.bin' },
      node: 'in',
    });
  });

  it.each([
    ['a share', String.raw`\\server\share\big.bin`],
    ['a mapped drive', String.raw`Z:\big.bin`],
  ])('never opens a link on %s', async (_, absolute) => {
    const { result, log } = await runDocument(
      {
        ...{ manifest: hashOf({ ...link, path: { absolute, platform: 'windows' } }) },
        ...{ platform: 'windows', remoteDrives: 'Z' },
        files: { [String.raw`C:\work\doc.bineye`]: CONTAINER, [absolute]: 'far' },
      },
      String.raw`C:\work\doc.bineye`
    );
    expect(result.outputs[0].error).toEqual({
      key: 'cli.source.network',
      values: { name: 'big.bin', path: absolute },
      node: 'in',
    });
    expect(log.opened).toEqual([String.raw`C:\work\doc.bineye`]);
  });

  it('never opens a link on disk that leads to a device, and calls it no network path', async () => {
    const { result, log } = await runDocument({
      manifest: hashOf({ ...link, path: { relative: 'big.bin', platform: 'posix' } }),
      leadsTo: { '/work/big.bin': '/dev/zero' },
    });
    expect(result.outputs[0].error?.key).toMatch(/^tools\.bitsmixer\.sources\.unsupported\./);
    expect(log.opened).toEqual(['/work/doc.bineye']);
  });

  it('names the encoding that this build lacks', async () => {
    const { result } = await runDocument({
      manifest: hashOf({ ...text, value: 'x', encoding: 'klingon-8' }),
    });
    expect(result.outputs[0].error).toMatchObject({
      key: 'tools.bitsmixer.sources.unsupported.encoding',
      values: { encoding: 'klingon-8' },
      node: 'in',
    });
  });

  it('gives the value of a bypassed op whose key can not be read', async () => {
    const hmac = { ...opNode('mac', 'hash.hmac.digest'), bypass: true };
    const { result } = await runDocument({
      manifest: manifest(
        [input, { ...input, id: 'key', source: 'gone' }, hmac, monitor('hex')],
        [
          wire('in', 'mac'),
          { ...wire('key', 'mac'), to: { node: 'mac', port: 'key' } },
          wire('mac', 'm'),
        ],
        [
          { ...text, value: 'abc' },
          { ...link, id: 'gone' },
        ]
      ),
      values: { 'mac:out': utf8('abc') },
    });
    expect(result.outputs[0]).toMatchObject({ hex: '616263' });
  });

  it('names the node whose value only a page gives, and runs the others', async () => {
    const report = {
      ...{ id: 'rep', type: 'monitor', monitorType: 'report', kindVersion: 1, ...view },
      ...{ width: 400, height: 200, text: '# a', syntax: 'dollar', mode: 'edit' },
      ...{ slots: [], images: [] },
    };
    const { result, exitCode } = await runDocument({
      manifest: manifest(
        [
          report,
          input,
          opNode('sha', 'hash.sha1.digest'),
          monitor('hex'),
          { ...monitor('hex'), id: 'n', name: 'Other' },
        ],
        [
          { ...wire('rep', 'sha'), from: { node: 'rep', port: 'html' } },
          wire('sha', 'm'),
          wire('in', 'n'),
        ],
        [{ ...text, value: 'abc' }]
      ),
      values: { 'sha:out': 'waiting', 'in:out': utf8('abc') },
    });
    expect(exitCode).toBe(1);
    expect(result.notRun).toEqual([{ ...OUT, kind: 'monitor.hex', needs: 'rep' }]);
    expect(result.outputs).toMatchObject([{ name: 'Other', hex: '616263' }]);
  });

  it('gives an error for a value that nothing will ever give', async () => {
    const { result } = await runDocument({
      manifest: hashOf({ ...text, value: '' }),
      values: { 'sha:out': 'waiting' },
    });
    expect(result.outputs[0].error).toEqual({ key: 'cli.output.neverReady', node: 'sha' });
  });

  it('says which limit stopped a node that the value is made from', async () => {
    const { result, exitCode } = await runDocument({
      manifest: manifest(
        [
          input,
          opNode('first', 'hash.sha1.digest'),
          opNode('sha', 'hash.sha1.digest'),
          monitor('hex'),
        ],
        [wire('in', 'first'), wire('first', 'sha'), wire('sha', 'm')],
        [{ ...text, value: 'x' }]
      ),
      values: { 'sha:out': Uint8Array.from([1]) },
      limits: { first: { limit: 'passes', value: '64' } },
    });
    expect(exitCode).toBe(1);
    expect(result).toMatchObject({
      ok: false,
      outputs: [{ hex: '01', stoppedAt: { limit: 'passes', value: '64', node: 'first' } }],
    });
  });

  it('says nothing of a limit that stopped only the key of a bypassed op', async () => {
    const { result } = await runDocument({
      manifest: manifest(
        [
          input,
          opNode('key', 'hash.sha1.digest'),
          { ...opNode('mac', 'hash.hmac.digest'), bypass: true },
          monitor('hex'),
        ],
        [
          ...[wire('in', 'mac'), wire('in', 'key'), wire('mac', 'm')],
          { from: { node: 'key', port: 'out' }, to: { node: 'mac', port: 'key' } },
        ],
        [{ ...text, value: 'x' }]
      ),
      values: { 'mac:out': utf8('x') },
      limits: { key: { limit: 'passes', value: '64' } },
    });
    expect(result).toMatchObject({ ok: true, outputs: [{ hex: '78' }] });
  });

  it('gives a refused sheet its error, and prints the others', async () => {
    const one = hashOf({ ...text, value: 'abc' });
    const { result, exitCode } = await runDocument({
      manifest: {
        ...one,
        sheets: [
          {
            ...one.sheets[0],
            id: 'bad',
            nodes: [...one.sheets[0].nodes, opNode('odd', 'hash.sha1.digest')],
          },
          one.sheets[0],
        ],
      },
      refuses: { node: 'odd', error: { code: 'bad-request', message: 'no' } },
      values: { 'sha:out': Uint8Array.from([1]) },
    });
    expect(exitCode).toBe(1);
    expect(result.outputs).toEqual([
      {
        ...OUT,
        sheetId: 'bad',
        error: { key: 'engine.errors.bad-request', values: { message: 'no' } },
      },
      { ...OUT, type: 'bytes', size: 1, hex: '01' },
    ]);
  });

  it("names the document's node for one the program added, and the way to one in a chain", async () => {
    const errorOn = async (node: string) => {
      const error = { key: 'encode.base64.decode.errors.badCharacter', node };
      const { result } = await runDocument({
        manifest: hashOf({ ...text, value: '' }),
        values: { 'sha:out': error },
      });
      return result.outputs[0].error;
    };
    expect(await errorOn('sha~pin~p1')).toMatchObject({ node: 'sha' });
    expect(await errorOn('sha/n2')).toMatchObject({ node: 'sha', path: 'sha/n2' });
  });

  it('lists a named node that a newer BinEye made', async () => {
    const { result } = await runDocument({
      manifest: manifest([{ ...monitor('hologram'), kindVersion: 1 }], []),
    });
    expect(result.ok).toBe(false);
    expect(result.notRun).toEqual([{ ...OUT, kind: 'monitor.hologram' }]);
  });

  it("gives an op's own error and the node it happened on", async () => {
    const error = { key: 'cipher.aes.decrypt.errors.badTag', node: 'sha' };
    const { result, exitCode } = await runDocument({
      manifest: hashOf({ ...text, value: '' }),
      values: { 'sha:out': error },
    });
    expect(exitCode).toBe(1);
    expect(result.outputs[0].error).toEqual(error);
  });

  it('cuts a long text between two characters, and says so', async () => {
    // The one byte at its start puts the 64 KiB end in the middle of a character
    const bytes = utf8(`a${'é'.repeat(40_000)}`);
    const { result } = await runDocument({
      manifest: manifest(
        [input, opNode('case', 'text.case.change'), monitor('text')],
        [wire('in', 'case'), wire('case', 'm')],
        [{ ...text, value: 'x' }]
      ),
      values: { 'case:out': bytes },
      sizeLater: true,
    });
    expect(result.outputs[0]).toMatchObject({
      ...{ type: 'text', size: bytes.length, cut: true },
      text: `a${'é'.repeat(32_767)}`,
    });
  });

  it('names a monitor that only the page can work out', async () => {
    const { result, exitCode } = await runDocument({
      manifest: hashOf({ ...text, value: 'abc' }, 'entropy'),
    });
    expect(exitCode).toBe(1);
    expect(result.notRun).toEqual([{ ...OUT, kind: 'monitor.entropy' }]);
  });

  it("names a damaged container by the app's key", async () => {
    const { result, exitCode } = await runDocument({ manifest: { reason: 'damaged' } });
    expect(exitCode).toBe(3);
    expect(result.error).toEqual({ key: 'tools.bitsmixer.document.container.damaged' });
  });
});

describe('TextEncoder and TextDecoder', () => {
  beforeEach(() => installHost({}));

  it('drops a byte order mark unless it is asked for', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]);
    expect(new TextDecoder().decode(bytes)).toBe('a');
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe('\uFEFFa');
  });

  it('reads only the part of the buffer a view covers', () => {
    const bytes = Uint8Array.from([0x61, 0x62, 0x63, 0x64]);
    expect(new TextDecoder().decode(bytes.subarray(1, 3))).toBe('bc');
  });

  it('throws on damaged bytes only when fatal', () => {
    const bytes = Uint8Array.from([0x61, 0xff]);
    expect(new TextDecoder().decode(bytes)).toBe('a\uFFFD');
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toThrow(TypeError);
  });

  it('refuses an encoding it has no codec for', () => {
    expect(() => new TextDecoder('shift_jis')).toThrow(RangeError);
  });
});
