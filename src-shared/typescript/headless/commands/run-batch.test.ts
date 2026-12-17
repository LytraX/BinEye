/**
 * @jest-environment node
 */
import { filesMatching, nameAndExtension } from '../glob';
import { installHost, type StandIn } from '../test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  dataSource,
  inputNode,
  runProgram,
  utf8,
  viewNode,
  wire,
} from '../test-documents';

const manifest = bitsMixerDocument(
  [
    bitsMixerSheet(
      's',
      'Sheet',
      [inputNode('packet', 'src', 'Packet'), viewNode('view', 'text', 'Body')],
      [wire('packet', 'view')]
    ),
  ],
  [dataSource('src', 'saved')]
);
const IN = {
  '/work/in/b.bin': 'b',
  '/work/in/a.bin': 'a',
  '/work/in/sub/c.bin': 'c',
  '/work/in/.hidden.bin': 'h',
  '/work/in/notes.txt': 'n',
};
const given = (files: StandIn['files'] = IN): StandIn => ({
  manifest,
  files,
  values: { 'packet:out': utf8('body') },
});
const batch = (files: StandIn['files'], ...words: string[]) =>
  runProgram(given(files), ['run', '/work/doc.bineye', '--in-each', 'Packet', ...words]);
const jsonLines = (stdout: string) =>
  stdout
    .trimEnd()
    .split('\n')
    .map(line => JSON.parse(line) as Record<string, unknown>);

describe('a pattern', () => {
  it('matches names by * and ?, folders by **, and is sorted by its paths’ characters', () => {
    installHost(given());
    expect(filesMatching('/work/in/*.bin', 'posix')).toEqual(['/work/in/a.bin', '/work/in/b.bin']);
    expect(filesMatching('/work/in/?.bin', 'posix')).toEqual(['/work/in/a.bin', '/work/in/b.bin']);
    expect(filesMatching('/work/in/**/*.bin', 'posix')).toEqual([
      '/work/in/a.bin',
      '/work/in/b.bin',
      '/work/in/sub/c.bin',
    ]);
    // A name with a dot first is matched only by a part with one, as shells do
    expect(filesMatching('/work/in/.*', 'posix')).toEqual(['/work/in/.hidden.bin']);
    expect(filesMatching('/work/in/*.BIN', 'posix')).toEqual([]);
    expect(filesMatching('/work/in/*.BIN', 'windows')).toEqual([
      '/work/in/a.bin',
      '/work/in/b.bin',
    ]);
  });

  it('gives {name} and {ext}', () => {
    expect(nameAndExtension('in/sub/report.v2.bin')).toEqual({ name: 'report.v2', ext: 'bin' });
    expect(nameAndExtension('C:\\in\\README')).toEqual({ name: 'README', ext: '' });
    expect(nameAndExtension('in/.profile')).toEqual({ name: '.profile', ext: '' });
  });
});

describe('a batch', () => {
  it('prints a line for each file, then the counts', async () => {
    const { stdout, exitCode } = await batch(IN, '--each', '/work/in/**/*.bin');
    expect(exitCode).toBe(0);
    expect(stdout).toBe(
      '/work/in/a.bin: Body = body\n' +
        '/work/in/b.bin: Body = body\n' +
        '/work/in/sub/c.bin: Body = body\n' +
        '3 files: 3 done, 0 not done, 0 left.\n'
    );
  });

  it('gives a JSON line for each file, and holds one file open at a time', async () => {
    const { stdout, log } = await batch(IN, '--each', '/work/in/*.bin', '--format', 'json');
    const lines = jsonLines(stdout);
    expect(lines.map(line => line.file)).toEqual(['/work/in/a.bin', '/work/in/b.bin', undefined]);
    expect(lines[0]).toMatchObject({ ok: true, outputs: [{ name: 'Body', text: 'body' }] });
    expect(lines[0]).not.toHaveProperty('document');
    expect(lines[2]).toMatchObject({ version: 1, files: 2, ok: 2, failed: 0, left: 0 });
    expect(log.mostOpen).toBe(1);
    expect(log.open.size).toBe(0);
  });

  it('goes on past a file that fails, and ends with 1; --stop stops there', async () => {
    const files = { ...IN, '/work/in/a.bin': { error: 'denied' as const } };
    const all = await batch(files, '--each', '/work/in/*.bin');
    expect(all.exitCode).toBe(1);
    expect(all.stdout.split('\n')[0]).toMatch(/^\/work\/in\/a\.bin: /);
    expect(all.stdout).toContain('/work/in/b.bin: Body = body\n');
    expect(all.stdout).toContain('2 files: 1 done, 1 not done, 0 left.\n');
    const stopped = await batch(files, '--each', '/work/in/*.bin', '--stop', '--format', 'json');
    expect(stopped.exitCode).toBe(1);
    expect(jsonLines(stopped.stdout)).toMatchObject([
      { file: '/work/in/a.bin', ok: false },
      { files: 2, ok: 0, failed: 1, left: 1 },
    ]);
  });

  it('writes a file for each input file, by its {name} and {ext}', async () => {
    const { log, exitCode } = await runProgram(
      { ...given(), folders: ['/work', '/work/in', '/work/in/sub', '/work/out'] },
      [
        ...['run', '/work/doc.bineye', '--in-each', 'Packet', '--each', '/work/in/**/*.bin'],
        ...['--out', 'Body=/work/out/{name}.{ext}.txt', '--allow-writes'],
      ]
    );
    expect(exitCode).toBe(0);
    expect(Object.keys(log.written).sort()).toEqual([
      '/work/out/a.bin.txt',
      '/work/out/b.bin.txt',
      '/work/out/c.bin.txt',
    ]);
  });

  it('refuses what it can’t do before anything runs', async () => {
    const cases: [string[], string][] = [
      [['--each', '/work/none/*.bin'], 'No file matches /work/none/*.bin.'],
      [['--each', '/work/in/*.bin', '--format', 'raw'], '--format raw gives the bytes'],
      [['--each', '-'], 'can’t read stdin'],
      [['--each', '/work/in/*.bin', '--out', 'Body=/work/one.txt'], 'name each one with {name}'],
      [['--each', '/work/in/*.bin', '--in', 'Packet=x'], 'Packet'],
    ];
    for (const [words, said] of cases) {
      const { exitCode, stderr, stdout, log } = await batch(IN, ...words);
      expect([words, exitCode]).toEqual([words, 2]);
      expect(stderr).toContain(said);
      expect(stdout).toBe('');
      expect(log.written).toEqual({});
    }
    const sub = await batch(
      { ...IN, '/work/in/sub/a.bin': 'a2' },
      ...['--each', '/work/in/**/*.bin', '--out', 'Body=/work/{name}.txt', '--allow-writes']
    );
    expect(sub.exitCode).toBe(2);
    expect(sub.stderr).toContain(
      '/work/a.txt would be written for two files, /work/in/a.bin and /work/in/sub/a.bin'
    );
  });
});
