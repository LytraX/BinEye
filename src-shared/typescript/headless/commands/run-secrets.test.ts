/**
 * @jest-environment node
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callTool } from '../../mcp/test-calls';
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
} from '../test-documents';
import type { StandIn } from '../test-host';

const VALUE = 'blue-kettle-42';
const secretNode = (id: string, name: string, form = 'text') => ({
  ...{ id, type: 'secret', x: 0, y: 0, name, form },
});

/** Two results made with a secret, one of them with two, and one made with none */
const signing: StandIn = {
  manifest: bitsMixerDocument(
    [
      bitsMixerSheet(
        'sheet-1',
        'Signing',
        [
          secretNode('key', 'API_KEY'),
          secretNode('salt', 'SALT', 'hex'),
          inputNode('in', 'src', 'Message'),
          opNode('mac', 'hash.hmac.digest'),
          opNode('salted', 'hash.hmac.digest'),
          viewNode('v-mac', 'hex', 'Signature'),
          viewNode('v-salted', 'hex', 'Salted'),
          viewNode('v-in', 'text', 'Plain'),
        ],
        [
          wire('in', 'mac'),
          wire('key', 'mac', 'key'),
          wire('key', 'salted'),
          wire('salt', 'salted', 'key'),
          wire('mac', 'v-mac'),
          wire('salted', 'v-salted'),
          wire('in', 'v-in'),
        ]
      ),
    ],
    [dataSource('src', 'message')]
  ),
  covered: { 'mac:out': ['key'], 'salted:out': ['key', 'salt'] },
  values: { 'mac:out': utf8('MAC'), 'salted:out': utf8('SALTED'), 'in:out': utf8('message') },
  files: { '/work/.env': `API_KEY=${VALUE}\nSALT=a1b2\nSPARE=unused\n` },
  environment: { API_KEY: VALUE, CI_SALT: 'a1b2', EMPTY: '', OTHER: 'other', BROKEN: null },
};
const FILE = ['--secrets-file', '/work/.env'];
const HINT =
  '“Signature” is made with the secret API_KEY. Add --show-secret Signature to give it anyway.';
const run = (...options: string[]) => runProgram(signing, ['run', '/work/doc.bineye', ...options]);
/** What the engine's graph has in the secrets' places */
const secretsLoaded = (log: { commands: Record<string, unknown>[] }) => {
  const load = log.commands.find(({ cmd }) => cmd === 'load');
  const { nodes } = load?.graph as { nodes: Record<string, { value: object }> };
  return [nodes.key.value, nodes.salt.value];
};

describe('what is made with a secret', () => {
  it('isn’t given, and the other results are', async () => {
    const { stdout, stderr, exitCode } = await run('--out', 'Signature', '--out', 'Plain', ...FILE);
    expect(stdout).toBe('Plain: message\n');
    expect(stderr).toBe(`${HINT}\n`);
    expect(exitCode).toBe(1);
  });

  it('has the secrets’ names in json, in place of all but its type', async () => {
    const { result, exitCode } = await runDocument(signing, undefined, '--out', 'Salted', ...FILE);
    expect(result.outputs).toEqual([
      {
        ...{ sheet: 'Signing', sheetId: 'sheet-1', name: 'Salted', id: 'v-salted' },
        ...{ type: 'bytes', covered: ['API_KEY', 'SALT'] },
      },
    ]);
    expect([result.ok, exitCode]).toEqual([false, 1]);
  });

  it('is given where it is named, by its name or its id, and only there', async () => {
    const [byName, byId] = [
      await runDocument(signing, undefined, ...FILE, '--show-secret', 'Signature'),
      await runDocument(signing, undefined, ...FILE, '--show-secret', 'sheet-1/v-mac'),
    ];
    for (const { result } of [byName, byId])
      expect(result.outputs.map(({ hex, covered }) => hex ?? covered)).toEqual([
        '4d4143',
        ['API_KEY', 'SALT'],
        '6d657373616765',
      ]);
  });

  it('goes into no file, and into one where it is named', async () => {
    const into = ['--out', 'Signature=/work/mac.bin', '--allow-writes', ...FILE];
    const covered = await run(...into);
    expect([covered.stderr, covered.exitCode]).toEqual([`${HINT}\n`, 1]);
    expect([covered.log.written, covered.log.dropped]).toEqual([{}, []]);
    const shown = await run(...into, '--show-secret', 'Signature');
    expect(shown.exitCode).toBe(0);
    expect(shown.log.written).toEqual({ '/work/mac.bin': utf8('MAC') });
  });

  it('has no raw bytes', async () => {
    const raw = ['--out', 'Signature', '--format', 'raw', ...FILE];
    const covered = await run(...raw);
    expect([covered.log.raw, covered.stdout, covered.stderr]).toEqual([undefined, '', `${HINT}\n`]);
    expect(covered.exitCode).toBe(1);
    const shown = await run(...raw, '--show-secret', 'Signature');
    expect([shown.log.raw, shown.stderr, shown.exitCode]).toEqual(['mac:out', '', 0]);
  });

  it('is said of each file of a batch, and how to give it once', async () => {
    const files = { ...signing.files, '/work/in/a.txt': 'a', '/work/in/b.txt': 'b' };
    const given = { ...signing, files, otherValues: utf8('x') };
    const each = ['--each', '/work/in/*.txt', '--in-each', 'Message', '--out', 'Signature'];
    const words = ['run', '/work/doc.bineye', ...each, ...FILE];
    const { stdout, stderr, exitCode, log } = await runProgram(given, words);
    expect(stdout).toBe(
      ['a', 'b']
        .map(name => `/work/in/${name}.txt: Signature: Covered: made with API_KEY\n`)
        .join('') + '2 files: 0 done, 2 not done, 0 left.\n'
    );
    expect([stderr, exitCode]).toEqual([`${HINT}\n`, 1]);
    expect(log.opened.filter(path => path.endsWith('.env'))).toHaveLength(1);
    const shown = await runProgram(given, [...words, '--show-secret', 'Signature']);
    expect([shown.exitCode, shown.stderr]).toEqual([0, '']);
    expect(shown.stdout).toContain('a.txt: Signature = 4d4143\n');
  });
});

describe('the values of the secrets', () => {
  const LOADED = [
    { hex: Buffer.from(VALUE).toString('hex'), valueType: 'text' },
    { hex: 'a1b2', valueType: 'bytes' },
  ];

  it('come from a file, or from the environment, which goes first', async () => {
    const file = await run(...FILE);
    expect(secretsLoaded(file.log)).toEqual(LOADED);
    const environment = await run('--secret-env', 'API_KEY', '--secret-env', 'SALT=CI_SALT');
    expect(secretsLoaded(environment.log)).toEqual(LOADED);
    const both = await run(...FILE, '--secret-env', 'API_KEY=OTHER');
    expect(secretsLoaded(both.log)).toEqual([
      { hex: Buffer.from('other').toString('hex'), valueType: 'text' },
      LOADED[1],
    ]);
  });

  it('aren’t in the graph without them', async () => {
    expect(secretsLoaded((await run()).log)).toEqual([
      { missing: 'API_KEY', valueType: 'text' },
      { missing: 'SALT', valueType: 'bytes' },
    ]);
  });

  const KNOWN = '  --secret-env API_KEY\n  --secret-env SALT\n';
  const HELP = 'For help: bineye-cli run --help\n';
  it.each<[string, string[], string]>([
    ['not set', ['--secret-env', 'SALT'], 'The environment variable SALT isn’t set.\n'],
    [
      'typed in place of a variable',
      ['--secret-env', `API_KEY=${VALUE}`],
      'For API_KEY: there is no environment variable with the name after the =. Put the variable’s name there, never the value.\n',
    ],
    [
      'for a secret that isn’t there',
      ['--secret-env', 'API_KY=OTHER'],
      `The document has no secret with that name. Did you mean “API_KEY”? It has these:\n${KNOWN}`,
    ],
    [
      'typed in place of a name',
      ['--secret-env', VALUE],
      `The document has no secret with that name. It has these:\n${KNOWN}`,
    ],
    [
      'empty',
      ['--secret-env', 'API_KEY=EMPTY'],
      'The environment variable for API_KEY is empty.\n',
    ],
    [
      'no text',
      ['--secret-env', 'API_KEY=BROKEN'],
      'The environment variable for API_KEY isn’t text that can be read.\n',
    ],
    ['no hex', ['--secret-env', 'SALT=OTHER'], 'The environment variable for SALT isn’t hex.\n'],
    [
      'given twice',
      ['--secret-env', 'API_KEY', '--secret-env', 'API_KEY=OTHER'],
      '“API_KEY” is set twice. Give it one value.\n',
    ],
    [
      'typed for an input',
      ['--in', `API_KEY=${VALUE}`],
      '“API_KEY” is a secret of the document. Give its value with --secret-env or --secrets-file.\n',
    ],
    [
      'typed in place of a file',
      ['--secrets-file', `API_KEY=${VALUE}`],
      'There is no file with the name given to --secrets-file, which takes a file’s name and never a value.\n',
    ],
    [
      'typed after a name',
      ['--secret-env', 'API_KEY', VALUE],
      `There is a word too many. --secret-env and --password-env take a variable’s name and --secrets-file a file’s, never a value.\n${HELP}`,
    ],
    ...[[`--secret=${VALUE}`], ['--secret', `API_KEY=${VALUE}`]].map(
      (words): [string, string[], string] => [
        `typed as ${words.length} words`,
        words,
        `There is no option --secret, as a value typed in a command stays in the shell’s history. Name an environment variable with --secret-env NAME, or a file with --secrets-file FILE.\n${HELP}`,
      ]
    ),
  ])('stop the command: %s', async (_, words, said) => {
    const { stdout, stderr, exitCode, log } = await run(...words);
    expect([stdout, stderr, exitCode]).toEqual(['', `bineye-cli: ${said}`, 2]);
    expect(stderr).not.toContain(VALUE);
    expect(log.windows).toEqual([]);
  });

  it('say what a file lacks of those that the results need', async () => {
    const files = { '/work/.env': `API_KEY: x\nSALT="$\{SPARE}"\n1\n2\n3\n4\n5\n` };
    const given = { ...signing, files };
    const { result } = await runDocument(given, undefined, '--out', 'Salted', ...FILE);
    expect(result.warnings?.map(({ id, text }) => [id, text])).toEqual([
      ['key', 'It isn’t in /work/.env. Lines 1, 3, 4, 5, 6 and 1 more couldn’t be read.'],
      ['salt', expect.stringMatching(/^Line 2 of \/work\/\.env has a \$ /)],
    ]);
    const plain = await runDocument(given, undefined, '--out', 'Plain', ...FILE);
    expect(plain.result.warnings).toBeUndefined();
  });
});

const PASSWORD = 'the password of it';
const kept = (names: readonly string[], more: object = {}): StandIn => ({
  ...signing,
  manifest: {
    ...signing.manifest,
    secrets: { version: 1, key: {}, names, nonce: '', values: '', ...more },
  },
  environment: { ...signing.environment, DOC: PASSWORD, WRONG: `${PASSWORD}!` },
  passwords: { [PASSWORD]: { values: { API_KEY: VALUE, SALT: 'a1b2' } } },
});

describe('the secrets that the document keeps', () => {
  const both = kept(['API_KEY', 'SALT']);
  const runIt = (given: StandIn, ...options: string[]) =>
    runProgram(given, ['run', '/work/doc.bineye', ...options]);
  const OPENS = ['--password-env', 'DOC'];
  const loaded = (text: string) => Buffer.from(text).toString('hex');
  const keyLoaded = async (given: StandIn, ...options: string[]) =>
    secretsLoaded((await runIt(given, ...options)).log)[0];

  it('come after the environment’s and the file’s', async () => {
    const { log, stderr, stdout } = await runIt(both, ...OPENS, '--out', 'Signature');
    expect(secretsLoaded(log)).toEqual([
      { hex: loaded(VALUE), valueType: 'text' },
      { hex: 'a1b2', valueType: 'bytes' },
    ]);
    // Opened or not, what is made with them is covered
    expect([stdout, stderr]).toEqual(['', `${HINT}\n`]);
    const other = { ...both, files: { '/work/.env': 'API_KEY=of the file\n' } };
    const file = await runIt(other, ...OPENS, ...FILE);
    expect(secretsLoaded(file.log)).toEqual([
      { hex: loaded('of the file'), valueType: 'text' },
      { hex: 'a1b2', valueType: 'bytes' },
    ]);
    expect(file.stderr).not.toContain('It isn’t in');
    expect(await keyLoaded(other, ...OPENS, ...FILE, '--secret-env', 'API_KEY=OTHER')).toEqual({
      hex: loaded('other'),
      valueType: 'text',
    });
  });

  it('don’t take the place of a line that can’t be used', async () => {
    const given = { ...both, files: { '/work/.env': `API_KEY="$\{SPARE}"\n` } };
    const { stderr, log } = await runIt(given, ...OPENS, ...FILE);
    expect(stderr).toContain('“API_KEY”: Line 1 of /work/.env has a $');
    expect(secretsLoaded(log)[0]).toEqual({ missing: 'API_KEY', valueType: 'text' });
  });

  it('are named with how to open them, where a result needs one', async () => {
    const said = (name: string) =>
      `“${name}”: It is kept in the document. Give the document’s password with --password-env NAME, or a value with --secret-env ${name}.\n`;
    expect((await runIt(both)).stderr).toContain(said('API_KEY') + said('SALT'));
    expect((await runIt(both, ...FILE)).stderr).not.toContain('kept in the document');
    const { stderr } = await runIt(both, '--secret-env', 'API_KEY');
    expect(stderr).toContain(said('SALT'));
    expect(stderr).not.toContain(said('API_KEY'));
    expect((await runIt(both, '--out', 'Plain')).stderr).toBe('');
    expect((await runIt(kept(['OLD']))).stderr).not.toContain('kept in the document');
  });

  it.each([
    ['newer', { version: 2 }, 'were made by a newer BinEye. Update to open them.'],
    ['damaged', { nonce: 5 }, 'are damaged and can’t be read.'],
    ['damaged past its names', { names: 5 }, 'are damaged and can’t be read.'],
  ])('are said to be %s', async (_, more, said) => {
    const { stderr } = await runIt(kept(['API_KEY'], more), '--out', 'Signature');
    expect(stderr).toContain(`“API_KEY”: The secrets in the document ${said}\n`);
  });

  it.each<[string, StandIn, string[], string]>([
    [
      'a wrong password',
      both,
      ['--password-env', 'WRONG'],
      'The secrets in the document don’t open with this password.\n',
    ],
    ...(
      [
        ['damaged', 'The secrets in the document are damaged and can’t be read.\n'],
        [
          'newer',
          'The secrets in the document were made by a newer BinEye. Update to open them.\n',
        ],
        ['noMemory', 'There isn’t enough memory to open the secrets in the document.\n'],
      ] as const
    ).map(([refused, said]): [string, StandIn, string[], string] => [
      refused,
      { ...both, passwords: { [PASSWORD]: { refused } } },
      OPENS,
      said,
    ]),
    [
      'the password in place of a variable',
      both,
      ['--password-env', PASSWORD],
      'There is no environment variable with the name given to --password-env, which takes a variable’s name and never the password.\n',
    ],
    [
      'an empty one',
      both,
      ['--password-env', 'EMPTY'],
      'The environment variable for the document’s password is empty.\n',
    ],
    [
      'one that is no text',
      both,
      ['--password-env', 'BROKEN'],
      'The environment variable for the document’s password isn’t text that can be read.\n',
    ],
    [
      'a document that keeps none',
      { ...signing, environment: both.environment },
      OPENS,
      'The document keeps no secrets, so it has no password. describe shows where each one is kept.\n',
    ],
    [
      'the password after the variable',
      both,
      [...OPENS, PASSWORD],
      'There is a word too many. --secret-env and --password-env take a variable’s name and --secrets-file a file’s, never a value.\nFor help: bineye-cli run --help\n',
    ],
  ])('stop the command: %s', async (_, given, words, said) => {
    const { stdout, stderr, exitCode, log } = await runIt(given, ...words);
    expect([stdout, stderr, exitCode]).toEqual(['', `bineye-cli: ${said}`, 2]);
    expect(stderr).not.toContain(PASSWORD);
    expect(log.windows).toEqual([]);
  });

  it('are told by describe', async () => {
    const one = kept(['API_KEY']);
    const { stdout } = await runProgram(one, ['describe', '/work/doc.bineye']);
    expect(stdout).toContain(
      [
        'Secrets, given with --secret-env NAME, --secrets-file FILE or, where the document keeps them, --password-env NAME:',
        '  NAME     ID            READ AS  SHEET    KEPT',
        '  API_KEY  sheet-1/key   Text     Signing  in the document',
        '  SALT     sheet-1/salt  Hex      Signing\n',
      ].join('\n')
    );
    const { stdout: json } = await runProgram(one, [
      ...['describe', '/work/doc.bineye', '--format', 'json'],
    ]);
    const { secrets } = JSON.parse(json) as { secrets: { keptInDocument?: true }[] };
    expect(secrets.map(({ keptInDocument }) => keptInDocument)).toEqual([true, undefined]);
  });
});

describe('--show-secret', () => {
  it('takes only a result that is asked for', async () => {
    const { stderr, exitCode } = await run('--out', 'Plain', '--show-secret', 'Signature', ...FILE);
    expect(stderr).toBe(
      'bineye-cli: “Signature” isn’t among the results asked for. Add --out Signature.\n'
    );
    expect(exitCode).toBe(2);
  });
});

describe('describe', () => {
  const describeIt = (...options: string[]) =>
    runProgram(signing, ['describe', '/work/doc.bineye', ...options]);

  it('lists the secrets, by name and form', async () => {
    const { stdout } = await describeIt();
    expect(stdout).toContain(
      [
        'Secrets, given with --secret-env NAME or --secrets-file FILE:',
        '  NAME     ID            READ AS  SHEET',
        '  API_KEY  sheet-1/key   Text     Signing',
        '  SALT     sheet-1/salt  Hex      Signing\n',
      ].join('\n')
    );
    const json = JSON.parse((await describeIt('--format', 'json')).stdout) as object;
    const place = { sheet: 'Signing', sheetId: 'sheet-1' };
    expect(json).toMatchObject({
      secrets: [
        { ...place, name: 'API_KEY', id: 'key', form: 'text' },
        { ...place, name: 'SALT', id: 'salt', form: 'hex' },
      ],
    });
  });
});

describe('an agent', () => {
  it('isn’t told of a way to give a secret', async () => {
    const files = { '/work/doc.bineye': CONTAINER };
    const { reply } = await callTool(
      'describe_document',
      { document: '/work/doc.bineye' },
      { ...signing, files }
    );
    expect(reply).toHaveProperty('outputs');
    expect(reply).not.toHaveProperty('secrets');
    const inputs = [{ name: 'API_KEY', value: VALUE }];
    const args = { document: '/work/doc.bineye', inputs };
    const { reply: refused, log } = await callTool('run_document', args, { ...signing, files });
    expect(refused.error?.text).toMatch(/^The document has no input called “API_KEY”\./);
    expect(log.environment).toEqual([]);
  });

  it('is told that the document keeps a secret, and no more', async () => {
    const one = { ...kept(['API_KEY']), files: { '/work/doc.bineye': CONTAINER } };
    const call = { document: '/work/doc.bineye', full: true };
    const { reply, log } = await callTool('describe_document', call, one);
    const text = JSON.stringify(reply);
    expect(text.match(/"keptInDocument":true/g)).toHaveLength(1);
    expect(text).not.toMatch(/nonce|argon2|password/i);
    expect(log.commands.filter(({ cmd }) => String(cmd).startsWith('secrets'))).toEqual([]);
  });

  it('has no option for a secret, on its server or in a call', async () => {
    for (const option of ['--secrets-file', '--secret-env', '--password-env', '--show-secret'])
      expect(await runProgram(signing, ['mcp', option, 'x'])).toMatchObject({
        ...{ exitCode: 2, stdout: '' },
        stderr: expect.stringContaining(`mcp has no option ${option}.`) as string,
      });
  });
});

/** Who gives a secret its value, or names one as shown. A new one fails until it has its line */
test('only these files can show what is made with a secret', () => {
  const HOLDERS: Record<string, string> = {
    'headless/bitsmixer/client.ts': 'as its caller asks',
    'headless/bitsmixer/document.ts': 'the outputs of --show-secret',
    'headless/bitsmixer/engine-value.ts': 'reads what is shown, and no more',
    'headless/bitsmixer/engine-window.ts': 'where the engine is asked',
    'headless/bitsmixer/sheet-run.ts': 'which limit stopped a value',
    'headless/bitsmixer/views.ts': 'a Check’s pass or fail',
    'headless/commands/device-secrets.ts': 'reads this computer’s, as the options ask',
    'headless/commands/run-batch.ts': 'gives them once for all the files',
    'headless/commands/run-secrets.ts': 'the options',
    'headless/commands/run.ts': 'gives them before the run',
    'headless/document.ts': 'what a document takes',
    'headless/words/document.ts': 'has none',
  };
  const GIVES =
    /\bgiveSecrets\(|\bopenSecrets\(|\bshowing\(|\bengineWindow\(|\bshown: (this\.)?secrets\b|\.environment\(|\.deviceSecrets\(/;
  const ROOT = join(process.cwd(), 'src-shared/typescript');
  const files = ['headless', 'mcp'].flatMap(folder =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .map(file => `${folder}/${file.replace(/\\/g, '/')}`)
      .filter(file => file.endsWith('.ts') && !/\.test\.ts$|\/test-[^/]+$/.test(file))
  );
  const holders = files.filter(file => GIVES.test(readFileSync(join(ROOT, file), 'utf8')));
  expect(holders.sort()).toEqual(Object.keys(HOLDERS).sort());
});
