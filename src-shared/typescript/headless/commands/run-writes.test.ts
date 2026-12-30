/**
 * @jest-environment node
 */
import { installHost, type StandIn } from '../test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  calculator,
  dataSource,
  inputNode,
  opNode,
  number,
  runProgram,
  utf8,
  viewNode,
  wire,
  wordsDocument,
  wordsEdge,
  wordsMonitor,
} from '../test-documents';
import type { RunResult } from '../output';
import type { OutputFailure } from '../host';
import { fileError } from './run-writes';

const DOC = 'doc.bineye';
const run = (given: StandIn, ...options: string[]) => runProgram(given, ['run', DOC, ...options]);
const text = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : bytes);

/** An Input wired to views named `names`, each showing its bytes */
const views = (...names: string[]): StandIn => ({
  manifest: bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [inputNode('in', 'src', 'In'), ...names.map((name, i) => viewNode(`v${i}`, 'hex', name))],
        names.map((_, i) => wire('in', `v${i}`))
      ),
    ],
    [dataSource('src', 'hello')]
  ),
  values: { 'in:out': utf8('hello') },
});

/** An image's value with only its facts, which are at its end: 0 by 0 pixels */
const noPixels = new Uint8Array(64);
noPixels.set([0x42, 0x4d, 0x49, 0x31, 1, 0, 1]);

/** A refusal: said before any value was read, and nothing written */
async function refused(given: StandIn, code: number, ...options: string[]) {
  const { exitCode, stdout, stderr, log } = await run(given, ...options);
  expect({ exitCode, stdout }).toEqual({ exitCode: code, stdout: '' });
  expect(log.windows).toEqual([]);
  expect(log.written).toEqual({});
  return stderr;
}

describe('--out NAME=FILE', () => {
  it('writes the bytes into the file, prints none of them, and says where they went', async () => {
    const { exitCode, stdout, stderr, log } = await run(
      views('Out'),
      ...['--out', 'Out=out.bin', '--allow-writes']
    );
    expect({ exitCode, stdout }).toEqual({ exitCode: 0, stdout: '' });
    expect(text(log.written['/work/out.bin'])).toBe('hello');
    expect(stderr).toBe('“Out” is written to /work/out.bin (5 B).\n');
  });

  it('says that a picture is a PNG where the file’s name says another kind, or none', async () => {
    const given = {
      manifest: bitsMixerDocument(
        [
          bitsMixerSheet(
            's',
            'Sheet',
            [inputNode('in', 'src', 'In'), opNode('dec', 'image.file.decode')],
            [wire('in', 'dec')]
          ),
        ],
        [dataSource('src', 'hello')]
      ),
      otherValues: noPixels,
      values: { 'dec:facts': utf8('{"frames":1,"first":1}') },
    };
    const note = /is a PNG/;
    for (const [file, said] of Object.entries({ 'a.bmp': 1, a: 1, 'a.PNG': 0 })) {
      const { stderr, exitCode, log } = await run(
        given,
        ...['--out-id', `s/dec.image=${file}`, '--allow-writes']
      );
      expect({ exitCode, said: stderr.split('\n').filter(line => note.test(line)).length }).toEqual(
        {
          ...{ exitCode: 0, said },
        }
      );
      expect(Object.keys(log.written)).toEqual([`/work/${file}`]);
    }
  });

  it('gives where and how large in JSON, in place of the value', async () => {
    const { stdout, log } = await run(
      views('Out', 'Shown'),
      ...['--out', 'Out=out.bin', '--out', 'Shown', '--allow-writes', '--format', 'json']
    );
    const { outputs } = JSON.parse(stdout) as RunResult;
    expect(outputs[0]).toEqual({
      ...{ sheet: 'Sheet', sheetId: 's', name: 'Out', id: 'v0', type: 'bytes', size: 5 },
      written: { file: '/work/out.bin', size: 5 },
    });
    expect(outputs[1]).toMatchObject({ name: 'Shown', hex: '68656c6c6f' });
    expect(log.written).toEqual({ '/work/out.bin': utf8('hello') });
  });

  it('refuses raw for more than one printed result, saying a file needs no raw', async () => {
    const stderr = await refused(
      views('Out', 'A', 'B'),
      2,
      ...['--out', 'Out=out.bin', '--out', 'A', '--out', 'B', '--allow-writes', '--format', 'raw']
    );
    expect(stderr).toContain(
      'this would be 2. Choose one with --out. A result written into a file is all its bytes already: --format raw isn’t needed for it.'
    );
  });

  it('prints the other results as it would without the file, raw too', async () => {
    const { stdout, exitCode, log } = await run(
      views('Out', 'Shown'),
      ...['--out', 'Out=out.bin', '--out', 'Shown', '--allow-writes', '--format', 'raw']
    );
    expect(exitCode).toBe(0);
    expect(log.raw).toBe('in:out');
    expect(stdout).toBe('');
    expect(text(log.written['/work/out.bin'])).toBe('hello');
  });

  it('takes a name with = in it, and its id', async () => {
    const { log, exitCode } = await run(
      views('A=B', 'C'),
      ...['--out', 'A=B=ab.bin', '--out-id', 's/v1=c.bin', '--allow-writes']
    );
    expect(exitCode).toBe(0);
    expect(Object.keys(log.written)).toEqual(['/work/ab.bin', '/work/c.bin']);
  });

  it('reads NAME=VALUE with no file as the name alone', async () => {
    const { stdout, log } = await run(views('A=B'), '--out', 'A=B');
    expect(stdout).toBe('68656c6c6f');
    expect(log.written).toEqual({});
  });

  it('asks which is meant where a name and a file can be read two ways', async () => {
    const stderr = await refused(views('A', 'A=B'), 2, '--out', 'A=B=f.bin', '--allow-writes');
    expect(stderr).toContain('“A=B=f.bin” can mean more than one of these');
    expect(stderr).toContain('--out-id s/v1=f.bin');
    expect(stderr).toContain('--out-id s/v0=B=f.bin');
  });

  it('refuses before anything runs without --allow-writes, naming the file and the option', async () => {
    const stderr = await refused(views('Out'), 4, '--out', 'Out=out.bin');
    expect(stderr).toBe(
      'bineye-cli: run would write out.bin, and it writes files only when --allow-writes is given. Nothing was run.\n'
    );
  });

  it('keeps a file that is there unless --overwrite is given', async () => {
    const there = { ...views('Out'), files: { '/work/out.bin': 'old' } };
    const stderr = await refused(there, 4, '--out', 'Out=out.bin', '--allow-writes');
    expect(stderr).toContain('There is a file at out.bin already. Add --overwrite');
    const { exitCode, log } = await run(
      there,
      '--out',
      'Out=out.bin',
      '--allow-writes',
      '--overwrite'
    );
    expect(exitCode).toBe(0);
    expect(text(log.written['/work/out.bin'])).toBe('hello');
  });

  it('makes no folder', async () => {
    const stderr = await refused(views('Out'), 4, '--out', 'Out=no/out.bin', '--allow-writes');
    expect(stderr).toContain('There is no folder /work/no to write no/out.bin in');
  });

  it('writes nothing into a folder', async () => {
    const given = { ...views('Out'), folders: ['/work', '/work/dir'] };
    const stderr = await refused(given, 4, '--out', 'Out=dir', '--allow-writes', '--overwrite');
    expect(stderr).toContain('dir is a folder');
  });

  it('refuses on Windows a name it keeps for a device, or one that ends in a dot or a space', async () => {
    const windows = { ...views('Out'), platform: 'windows' as const };
    for (const name of ['CON', 'nul.txt', 'com1.bin', 'LPT9', 'out.bin.', 'out.bin '])
      expect(await refused(windows, 4, '--out', `Out=${name}`, '--allow-writes')).toContain(
        `can’t have a file called “${name}”`
      );
    const { exitCode } = await run(views('Out'), '--out', 'Out=con.bin', '--allow-writes');
    expect(exitCode).toBe(0);
  });

  it('refuses on Windows a colon in the name, which would name a stream', async () => {
    const windows = { ...views('Out'), platform: 'windows' as const };
    for (const file of ['w.txt:evil', String.raw`C:\work\BinEye:evil.txt`])
      expect(await refused(windows, 4, '--out', `Out=${file}`, '--allow-writes')).toContain(
        `can’t have a file called “${file.split('\\').pop()}”`
      );
    const { exitCode } = await run(views('Out'), '--out', 'Out=w.txt:evil', '--allow-writes');
    expect(exitCode).toBe(0);
  });

  it('tells two spellings of one file apart as the folder’s volume does', async () => {
    const twice = ['--out', 'A=f.bin', '--out', 'B=F.bin', '--allow-writes'];
    const caseless = { ...views('A', 'B'), caselessFiles: (folder: string) => folder === '/work' };
    expect(await refused(caseless, 2, ...twice)).toContain('F.bin');
    const elsewhere = { ...caseless, caselessFiles: (folder: string) => folder !== '/work' };
    const { exitCode, log } = await run(elsewhere, ...twice);
    expect(exitCode).toBe(0);
    expect(Object.keys(log.written).sort()).toEqual(['/work/F.bin', '/work/f.bin']);
  });

  it('refuses one file for two results, and two files for one', async () => {
    const same = await refused(
      views('A', 'B'),
      2,
      '--out',
      'A=f',
      '--out',
      'B=f',
      '--allow-writes'
    );
    expect(same).toContain('f is given to two results');
    const two = await refused(views('A'), 2, '--out', 'A=f', '--out', 'A=g', '--allow-writes');
    expect(two).toContain('“A” is given two files');
  });

  it('asks for a file name after the =', async () => {
    const stderr = await refused(views('Out'), 2, '--out', 'Out=', '--allow-writes');
    expect(stderr).toContain('There is no file name after the =. Write --out Out=FILE.');
  });

  it('writes no number: it has no bytes of its own', async () => {
    const words: StandIn = {
      files: {
        '/work/doc.bineye': wordsDocument(
          calculator(
            's',
            'Sheet',
            [number('n', '7', 8), wordsMonitor('a', 'Answer')],
            [wordsEdge('n', 'a')]
          )
        ),
      },
    };
    const stderr = await refused(words, 2, '--out', 'Answer=a.txt', '--allow-writes');
    expect(stderr).toContain('“Answer” has the type number, which has no bytes of its own');
  });

  it('leaves no file when the disk fills while it writes, and ends with 1', async () => {
    const { exitCode, log, stdout } = await run(
      { ...views('Out'), writeFails: 'noSpace' },
      ...['--out', 'Out=out.bin', '--allow-writes', '--format', 'json']
    );
    expect(exitCode).toBe(1);
    expect(log.written).toEqual({});
    expect(log.dropped).toEqual(['/work/out.bin']);
    const { outputs, ok } = JSON.parse(stdout) as RunResult;
    expect(ok).toBe(false);
    expect(outputs[0].error).toMatchObject({
      key: 'cli.write.noSpace',
      text: 'There isn’t enough room for out.bin, so none of it was kept.',
    });
  });

  it('says what changed while it ran, and never that nothing was run', async () => {
    const cases: [OutputFailure, string, string][] = [
      ['exists', 'cli.write.existsNow', 'A file was put at out.bin while the run was under way'],
      ['noFolder', 'cli.write.noFolderNow', 'was taken away while the run was under way'],
      ['isFolder', 'cli.write.isFolderNow', 'A folder was put at out.bin while the run'],
    ];
    for (const [failure, key, text] of cases) {
      const { exitCode, stdout } = await run(
        { ...views('Out'), finishFails: failure },
        ...['--out', 'Out=out.bin', '--allow-writes', '--format', 'json']
      );
      expect(exitCode).toBe(1);
      const { outputs } = JSON.parse(stdout) as RunResult;
      expect(outputs[0].error?.key).toBe(key);
      expect(outputs[0].error?.text).toContain(text);
      expect(outputs[0].error?.text).not.toContain('Nothing was run');
    }
  });

  it('says an error of the system’s it has no word for by its code, never as denied', async () => {
    const { exitCode, stdout } = await run(
      { ...views('Out'), finishFails: 'failed:87' },
      ...['--out', 'Out=out.bin', '--allow-writes', '--format', 'json']
    );
    expect(exitCode).toBe(1);
    const { outputs } = JSON.parse(stdout) as RunResult;
    expect(outputs[0].error).toMatchObject({
      key: 'cli.write.failed',
      text: 'out.bin wasn’t written: the system gave the error 87.',
    });
  });

  it('says only that the file wasn’t written: the result has its value', async () => {
    const { exitCode, stderr } = await run(
      { ...views('Out'), finishFails: 'failed:24' },
      ...['--out', 'Out=out.bin', '--allow-writes']
    );
    expect(exitCode).toBe(1);
    expect(stderr).toBe('out.bin wasn’t written: the system gave the error 24.\n');
  });

  it('says a folder whose place its volume can’t tell is that, not a link out', () => {
    installHost({});
    const refused = { allowed: '/work', unknown: true as const };
    const { key, text } = fileError('outside', '/work/out.bin', refused);
    expect(key).toBe('cli.write.outsideUnknown');
    expect(text).not.toContain('link');
  });

  it('writes nothing for a result that has an error', async () => {
    const given = { ...views('Out'), values: { 'in:out': { key: 'engine.errors.failed' } } };
    const { exitCode, log } = await run(given, '--out', 'Out=out.bin', '--allow-writes');
    expect(exitCode).toBe(1);
    expect(log.written).toEqual({});
    expect(log.dropped).toEqual([]);
  });
});
