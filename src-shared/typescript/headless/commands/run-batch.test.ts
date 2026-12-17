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

describe('a pattern’s start', () => {
  it('keeps a UNC share', () => {
    installHost({ files: { '//localhost/H$/dir/a.txt': 'a', '//localhost/H$/dir/b.bin': 'b' } });
    expect(filesMatching('\\\\localhost\\H$\\dir\\*.txt', 'windows')).toEqual([
      '//localhost/H$/dir/a.txt',
    ]);
  });

  it('starts at a drive’s root, not at its current folder', () => {
    installHost({ files: { 'H:/a.txt': 'a', 'H:/sub/b.txt': 'b' } });
    expect(filesMatching('H:/*.txt', 'windows')).toEqual(['H:/a.txt']);
    expect(filesMatching('H:\\sub\\*.txt', 'windows')).toEqual(['H:/sub/b.txt']);
  });

  it('refuses a drive’s current folder, which it can’t know', async () => {
    const { exitCode, stderr } = await runProgram({ ...given(), platform: 'windows' }, [
      'run',
      '/work/doc.bineye',
      '--in-each',
      'Packet',
      '--each',
      'H:*.bin',
    ]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain('Write H:/ for the drive’s root, or a full path.');
  });

  it('takes ** at the end as every file below', () => {
    installHost(given());
    expect(filesMatching('/work/in/**', 'posix')).toEqual([
      '/work/in/a.bin',
      '/work/in/b.bin',
      '/work/in/notes.txt',
      '/work/in/sub/c.bin',
    ]);
  });

  it('walks a folder reached through a link by its name and by *, but never by **', () => {
    installHost({ ...given(), linkFolders: ['/work/in/sub'] });
    expect(filesMatching('/work/in/sub/*.bin', 'posix')).toEqual(['/work/in/sub/c.bin']);
    expect(filesMatching('/work/in/*/*.bin', 'posix')).toEqual(['/work/in/sub/c.bin']);
    expect(filesMatching('/work/in/**/*.bin', 'posix')).toEqual([
      '/work/in/a.bin',
      '/work/in/b.bin',
    ]);
  });
});

describe('a batch’s JSON', () => {
  it('lists the input each file is given to as set', async () => {
    const { stdout } = await batch(IN, '--each', '/work/in/a.bin', '--format', 'json');
    expect(jsonLines(stdout)[0]).toMatchObject({
      inputs: { set: [{ name: 'Packet', id: 'packet' }], saved: [] },
    });
  });

  it('keeps a file’s own error key', async () => {
    const files = { ...IN, '/work/in/a.bin': { error: 'locked' as const } };
    const { stdout } = await batch(files, '--each', '/work/in/*.bin', '--format', 'json');
    expect(jsonLines(stdout)[0]).toMatchObject({
      file: '/work/in/a.bin',
      ok: false,
      error: { key: 'cli.file.locked' },
    });
  });

  it('says 1 file, and 2 files', async () => {
    expect((await batch(IN, '--each', '/work/in/a.bin')).stdout).toContain(
      '1 file: 1 done, 0 not done, 0 left.'
    );
  });
});

describe('a batch of many files', () => {
  it('asks the file system about each file a few times, not once for every other file', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`/work/in/f${i}.bin`, `${i}`])
    );
    for (const out of [[], ['--out', 'Body=/work/out/{name}.txt', '--allow-writes']]) {
      const { exitCode, log } = await runProgram(
        { ...given(many), folders: ['/work', '/work/in', '/work/out'] },
        ['run', '/work/doc.bineye', '--in-each', 'Packet', '--each', '/work/in/*.bin', ...out]
      );
      expect(exitCode).toBe(0);
      expect(log.realPaths).toBeLessThan(200 * 4);
    }
  });
});

describe('a result’s file that the run reads', () => {
  const writes = (files: StandIn['files'], ...words: string[]) =>
    runProgram({ ...given(files), folders: ['/work', '/work/in', '/work/in/sub'] }, [
      ...['run', '/work/doc.bineye', ...words, '--allow-writes', '--overwrite'],
    ]);

  it('is refused before anything runs, with exit 2', async () => {
    const cases: [StandIn['files'], string[], string][] = [
      [
        { ...IN, '/work/s.txt': 's' },
        ['--in', 'Packet=@/work/s.txt', '--out', 'Body=/work/s.txt'],
        'the file given to “Packet”',
      ],
      [IN, ['--out', 'Body=/work/doc.bineye'], 'the document'],
      [
        IN,
        ['--in-each', 'Packet', '--each', '/work/in/*.bin', '--out', 'Body=/work/in/{name}.{ext}'],
        'one of the files of --each',
      ],
      // A result of the first file would replace the second before it's read
      [
        { '/work/in/a.bin': 'a', '/work/in/b.a': 'b' },
        ['--in-each', 'Packet', '--each', '/work/in/*', '--out', 'Body=/work/in/b.{name}'],
        'one of the files of --each',
      ],
    ];
    for (const [files, words, what] of cases) {
      const { exitCode, stderr, log } = await writes(files, ...words);
      expect([words, exitCode]).toEqual([words, 2]);
      expect(stderr).toContain(what);
      expect(stderr).toContain('which this run reads');
      expect(log.written).toEqual({});
    }
  });

  it('is the same file in another case where the file system has no case', async () => {
    const files = { ...IN, '/work/S.TXT': 's' };
    const words = ['--in', 'Packet=@/work/S.TXT', '--out', 'Body=/work/s.txt'];
    expect((await writes(files, ...words)).exitCode).toBe(0);
    const caseless = await runProgram({ ...given(files), caselessFiles: true }, [
      'run',
      '/work/doc.bineye',
      ...words,
      '--allow-writes',
      '--overwrite',
    ]);
    expect(caseless.exitCode).toBe(2);
  });
});

describe('two results of a batch on a file system without case', () => {
  it('can’t go into names that differ only in case', async () => {
    const files = { '/work/in/A.bin': 'a', '/work/in/sub/a.bin': 'b' };
    const words = ['--each', '/work/in/**/*.bin', '--out', 'Body=/work/{name}.txt'];
    const run = (caselessFiles: boolean) =>
      runProgram({ ...given(files), caselessFiles }, [
        ...['run', '/work/doc.bineye', '--in-each', 'Packet', ...words, '--allow-writes'],
      ]);
    expect((await run(false)).exitCode).toBe(0);
    const mac = await run(true);
    expect(mac.exitCode).toBe(2);
    expect(mac.stderr).toContain('would be written for two files');
  });
});
