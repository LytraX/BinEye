/**
 * @jest-environment node
 */
/** The secrets kept on this computer, on the command line; and a pipeline's `--secrets-env` */
import { callTool } from '../../mcp/test-calls';
import { variableTextId } from '../../tools/bitsmixer/projection/hidden-ids';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  CONTAINER,
  inputNode,
  dataSource,
  opNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
  wire,
} from '../test-documents';
import type { StandIn, StandInStore } from '../test-host';

const MINE = 'mine-of-this-computer';
const WORD = 'the master word';
const secretNode = (id: string, name: string, form = 'text') => ({
  ...{ id, type: 'secret', x: 0, y: 0, name, form },
});
const manifest = {
  ...bitsMixerDocument(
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
          wire('in', 'salted'),
          wire('salt', 'salted', 'key'),
          wire('mac', 'v-mac'),
          wire('salted', 'v-salted'),
          wire('in', 'v-in'),
        ]
      ),
    ],
    [dataSource('src', 'message')]
  ),
  id: 'doc-7',
};
const signing: StandIn = {
  manifest,
  covered: { 'mac:out': ['key'], 'salted:out': ['salt'] },
  values: { 'mac:out': utf8('MAC'), 'salted:out': utf8('SALTED'), 'in:out': utf8('message') },
  environment: { WORD, WRONG: 'another', EMPTY: '', BROKEN: null, OTHER: 'of the environment' },
};
const store = (more: Partial<StandInStore> = {}): StandInStore => ({
  secrets: [
    { name: 'API_KEY', value: MINE, isAllowed: true },
    { name: 'SALT', value: 'c3d4' },
    { name: 'SPARE', value: 'never asked for', isAllowed: true },
  ],
  ...more,
});
const withStores = (...stores: StandInStore[]): StandIn => ({ ...signing, stores });
const run = (given: StandIn, ...options: string[]) =>
  runProgram(given, ['run', '/work/doc.bineye', ...options]);
const hex = (text: string) => ({ hex: Buffer.from(text).toString('hex'), valueType: 'text' });
/** What the engine's graph has in the secrets' places */
const loaded = ({ commands }: { commands: Record<string, unknown>[] }) => {
  const load = commands.find(({ cmd }) => cmd === 'load');
  const { nodes } = load?.graph as { nodes: Record<string, { value: object }> };
  return [nodes.key.value, nodes.salt.value];
};
const readsOf = ({ device }: { device: { op: string; ids?: string[] }[] }) =>
  device.filter(({ op }) => op === 'read').map(({ ids }) => ids);
const NO_KEY = { missing: 'API_KEY', valueType: 'text' };
const NO_SALT = { missing: 'SALT', valueType: 'bytes' };
const SALT = { hex: 'c3d4', valueType: 'bytes' };
const ALL = '--device-secrets';
const ONE = '--device-secret';

describe('--device-secrets and --device-secret', () => {
  it('give those the document is allowed, or the ones that are named', async () => {
    const all = await run(withStores(store()), ALL);
    expect(loaded(all.log)).toEqual([hex(MINE), NO_SALT]);
    expect(all.log.device[0]).toEqual({ op: 'list', doc: 'doc-7', docPath: '/work/doc.bineye' });
    expect(readsOf(all.log)).toEqual([['id-API_KEY']]);
    expect(all.stderr).toContain(
      '“SALT”: It has no value. Give it with --secret-env SALT or --secrets-file FILE. This computer has it, but the document isn’t allowed to use it in BinEye. Add --device-secret SALT to use it for this run.\n'
    );
    const one = await run(withStores(store()), ONE, 'SALT');
    expect(loaded(one.log)).toEqual([NO_KEY, SALT]);
    expect(one.stderr).toContain('“API_KEY”: It has no value.');
    expect(one.stderr).toContain('This computer has it: add --device-secrets.\n');
    const both = await run(withStores(store()), ALL, ONE, 'SALT');
    expect(loaded(both.log)).toEqual([hex(MINE), SALT]);
    expect(both.log.written).toEqual({});
  });

  it('cover what is made with them, until --show-secret', async () => {
    const asked = ['--out', 'Signature', ALL];
    const covered = await run(withStores(store()), ...asked);
    expect([covered.stdout, covered.exitCode]).toEqual(['', 1]);
    expect(covered.stderr).toBe(
      '“Signature” is made with the secret API_KEY. Add --show-secret Signature to give it anyway.\n'
    );
    const shown = await run(withStores(store()), ...asked, '--show-secret', 'Signature');
    expect([shown.stdout, shown.stderr, shown.exitCode]).toEqual(['4d4143', '', 0]);
  });

  it('come after the environment’s and the file’s, and before the document’s', async () => {
    const files = { '/work/.env': 'API_KEY=of the file\n' };
    const given: StandIn = {
      ...withStores(store()),
      files,
      manifest: {
        ...manifest,
        secrets: { version: 1, key: {}, names: ['API_KEY', 'SALT'], nonce: '', values: '' },
      },
      passwords: { [WORD]: { values: { API_KEY: 'of the document', SALT: 'eeff' } } },
    };
    const FILE = ['--secrets-file', '/work/.env'];
    const DOC = ['--password-env', 'WORD'];
    const first = async (...options: string[]) => loaded((await run(given, ...options)).log)[0];
    expect(await first(ALL, ...FILE, '--secret-env', 'API_KEY=OTHER')).toEqual(
      hex('of the environment')
    );
    expect(await first(ALL, ...FILE, ...DOC)).toEqual(hex('of the file'));
    const both = await run(given, ALL, ...DOC);
    expect(loaded(both.log)).toEqual([hex(MINE), { hex: 'eeff', valueType: 'bytes' }]);
    expect(await first(...DOC)).toEqual(hex('of the document'));
    // Nothing is opened for a value that another way gives
    expect(readsOf((await run(given, ALL, ...FILE)).log)).toEqual([]);
  });

  it('take one from the first store that may give it', async () => {
    const packaged = store({
      place: 'store',
      secrets: [
        { name: 'API_KEY', value: 'of the package', isAllowed: true },
        { name: 'SALT', value: 'a1', isAllowed: true },
      ],
    });
    const { log } = await run(withStores(store(), packaged), ALL);
    expect(loaded(log)).toEqual([hex(MINE), { hex: 'a1', valueType: 'bytes' }]);
    const named = await run(withStores(store(), packaged), ONE, 'SALT');
    expect(loaded(named.log)[1]).toEqual(SALT);
  });

  it('are read once for a batch', async () => {
    const files = { '/work/in/a.txt': 'a', '/work/in/b.txt': 'b' };
    const each = ['--each', '/work/in/*.txt', '--in-each', 'Message', '--out', 'Signature'];
    const { log } = await run({ ...withStores(store()), files }, ...each, ALL);
    expect(readsOf(log)).toHaveLength(1);
  });

  it('say a value that its Secret can’t read', async () => {
    const wrong = store({ secrets: [{ name: 'SALT', value: 'no-hex', isAllowed: true }] });
    const { stderr } = await run(withStores(wrong), ALL, '--out', 'Salted');
    expect(stderr).toContain('“SALT”: Its value on this computer isn’t hex.\n');
    expect(stderr).not.toContain('no-hex');
  });
});

describe('without an option for them', () => {
  it('only their names are read, and only where a result needs one', async () => {
    const { log, stderr } = await run(withStores(store()), '--out', 'Signature');
    expect(log.device.map(({ op }) => op)).toEqual(['list']);
    expect(loaded(log)[0]).toEqual(NO_KEY);
    expect(stderr).toContain(
      '“API_KEY”: It has no value. Give it with --secret-env API_KEY or --secrets-file FILE. This computer has it: add --device-secrets.\n'
    );
    const plain = await run(withStores(store()), '--out', 'Plain');
    expect([plain.log.device, plain.stderr]).toEqual([[], '']);
    const { result } = await runDocument(withStores(), undefined, '--out', 'Signature');
    expect(result.warnings).toMatchObject([
      { id: 'key', name: 'API_KEY', key: 'cli.secrets.noValue' },
    ]);
  });
});

describe('a store that gives no value says why', () => {
  const PASSWORD = '--device-password-env';
  it.each<[string, Partial<StandInStore>, string]>([
    ['locked', { said: { state: 'locked', by: 'system' } }, 'The system’s keyring is locked'],
    ['no service', { said: { state: 'noSystem', why: 'noService' } }, 'This system has no keyring'],
    ['no keyring', { said: { state: 'noSystem', why: 'noKeyring' } }, 'No keyring is set up'],
    ['over ssh', { said: { state: 'noSystem', why: 'overSsh' } }, 'can’t be used over SSH'],
    [
      'another system’s',
      { said: { state: 'noSystem', why: '' } },
      'can’t be opened by this system',
    ],
    ['its key gone', { said: { state: 'keyLost' } }, 'their key is gone'],
    ['damaged in its values', { said: { state: 'damaged' } }, 'are damaged and can’t be read'],
    ['failed', { said: { error: 'failed' } }, 'couldn’t be read'],
    ['a snap’s', { place: 'snap' }, 'BinEye’s snap or Flatpak'],
    ['a Flatpak’s', { place: 'flatpak' }, 'BinEye’s snap or Flatpak'],
    ['with a master password', { password: WORD }, 'Give it with --device-password-env NAME.'],
    ['damaged', { state: 'damaged', secrets: [] }, 'are damaged and can’t be read'],
    ['newer', { state: 'newer', secrets: [] }, 'were made by a newer BinEye'],
    ['unreadable', { state: 'failed', secrets: [] }, 'couldn’t be read'],
  ])('%s', async (_, more, said) => {
    const { stderr, exitCode, log } = await run(
      withStores(store(more)),
      ...['--out', 'Signature', '--out', 'Plain', ALL]
    );
    expect(stderr).toContain('“API_KEY”: It has no value. Give it with --secret-env API_KEY');
    expect(stderr).toContain(said);
    expect(stderr).not.toContain(MINE);
    expect([loaded(log)[0], exitCode]).toEqual([NO_KEY, 1]);
  });

  it('a master password opens one that has it, a package’s too', async () => {
    for (const place of ['app', 'flatpak']) {
      const given = withStores(store({ password: WORD, place }));
      const { log, stderr } = await run(given, ALL, PASSWORD, 'WORD');
      expect(loaded(log)[0]).toEqual(hex(MINE));
      expect(stderr).not.toContain(WORD);
    }
  });

  const plain = withStores(store());
  const locked = withStores(store({ password: WORD }));
  const KNOWN = '  --device-secret API_KEY\n  --device-secret SALT\n';
  it.each<[string, StandIn, string[], string]>([
    [
      'a wrong master password',
      locked,
      [ALL, PASSWORD, 'WRONG'],
      'The secrets on this computer don’t open with this master password.\n',
    ],
    [
      'one for a store that has none',
      plain,
      [ALL, PASSWORD, 'WORD'],
      'The secrets on this computer have no master password.\n',
    ],
    [
      'one without the secrets it opens',
      locked,
      [PASSWORD, 'WORD'],
      '--device-password-env needs --device-secrets or --device-secret.\n',
    ],
    [
      'the password in place of a variable',
      locked,
      [ALL, PASSWORD, WORD],
      'There is no environment variable with the name given to --device-password-env, which takes a variable’s name and never the password.\n',
    ],
    [
      'an empty one',
      locked,
      [ALL, PASSWORD, 'EMPTY'],
      'The environment variable for the master password is empty.\n',
    ],
    [
      'one that is no text',
      locked,
      [ALL, PASSWORD, 'BROKEN'],
      'The environment variable for the master password isn’t text that can be read.\n',
    ],
    [
      'a secret the document hasn’t',
      plain,
      [ONE, 'API_KY'],
      `The document has no secret with that name. Did you mean “API_KEY”? It has these:\n${KNOWN}`,
    ],
    [
      'a secret the computer hasn’t',
      withStores(store({ secrets: [] })),
      [ONE, 'API_KEY'],
      'This computer has no secret API_KEY.\n',
    ],
    ['a computer without any', signing, [ONE, 'SALT'], 'This computer has no secret SALT.\n'],
    [
      'a secret of a store that can’t be read',
      withStores(store({ state: 'damaged', secrets: [] })),
      [ONE, 'API_KEY'],
      'The secrets on this computer are damaged and can’t be read.\n',
    ],
    [
      'a value after the name',
      plain,
      [ONE, 'API_KEY', MINE],
      'There is a word too many. --device-secret takes a secret’s name and --device-password-env a variable’s, never a value.\nFor help: bineye-cli run --help\n',
    ],
  ])('stops the command: %s', async (_, given, words, said) => {
    const { stdout, stderr, exitCode, log } = await run(given, ...words);
    expect([stdout, stderr, exitCode]).toEqual(['', `bineye-cli: ${said}`, 2]);
    expect(log.windows).toEqual([]);
  });
});

describe('--secrets-env', () => {
  const pipeline: StandIn = {
    ...signing,
    environment: { API_KEY: 'of the pipeline', SALT: '', SPARE: 'x', OTHER: 'named' },
  };

  it('takes each secret that has a variable of its name, and asks for no other', async () => {
    const { log, stderr } = await run(pipeline, '--secrets-env');
    expect(loaded(log)).toEqual([hex('of the pipeline'), NO_SALT]);
    expect(log.environment.sort()).toEqual(['API_KEY', 'SALT']);
    expect(stderr).toContain('“SALT”: The environment variable for SALT is empty.\n');
    const named = await run(pipeline, '--secrets-env', '--secret-env', 'API_KEY=OTHER');
    expect(loaded(named.log)[0]).toEqual(hex('named'));
  });

  it('is never done without the option', async () => {
    const { log } = await run(pipeline);
    expect([log.environment, loaded(log)[0]]).toEqual([[], NO_KEY]);
  });

  it('leaves an empty one to the other ways', async () => {
    const files = { '/work/.env': 'API_KEY=of the file\nSALT=a1b2\n' };
    const { log, stderr } = await run(
      { ...pipeline, files },
      ...['--secrets-env', '--secrets-file', '/work/.env']
    );
    expect(loaded(log)).toEqual([hex('of the pipeline'), { hex: 'a1b2', valueType: 'bytes' }]);
    expect(stderr).not.toContain('is empty');
  });
});

describe('a secret that only an environment names', () => {
  const vars = { id: 'vars', type: 'variables', kindVersion: 1, x: 0, y: 0, group: 'servers' };
  const sheet = bitsMixerSheet(
    's1',
    'One',
    [vars, opNode('hex', 'encode.hex.encode'), viewNode('v', 'hex', 'Token')],
    [
      { from: { node: 'vars', port: 'v-token' }, to: { node: 'hex', port: 'in' } },
      wire('hex', 'v'),
    ]
  );
  const named = (secret: string) => ({ 'v-token': { secret } });
  const servers = {
    ...{ id: 'servers', name: 'Servers', picked: 'local' },
    variables: [{ id: 'v-token', name: 'token' }],
    environments: [
      { id: 'local', name: 'Local', values: named('LOCAL_TOKEN') },
      { id: 'staging', name: 'Staging', values: named('STAGING_TOKEN') },
    ],
  };
  const given: StandIn = {
    manifest: {
      ...{ ...bitsMixerDocument([sheet]), id: 'doc-7' },
      variables: { version: 1, groups: [servers] },
    },
    stores: [
      store({
        secrets: [
          { name: 'LOCAL_TOKEN', value: 'the local one', isAllowed: true },
          { name: 'STAGING_TOKEN', value: MINE, isAllowed: true },
        ],
      }),
    ],
    environment: { LOCAL_TOKEN: 'of the pipeline' },
    covered: { 'hex:out': [variableTextId('vars', 'v-token')] },
    values: { 'hex:out': utf8('HEX') },
  };
  const tokenOf = ({ commands }: { commands: Record<string, unknown>[] }) => {
    const { nodes } = commands.find(({ cmd }) => cmd === 'load')?.graph as {
      nodes: Record<string, { value: object }>;
    };
    return nodes[variableTextId('vars', 'v-token')].value;
  };

  it('is given like any other, as the environment in use has it', async () => {
    const local = await run(given, ALL);
    expect(tokenOf(local.log)).toEqual(hex('the local one'));
    const staging = await run(given, ALL, '--environment', 'Staging');
    expect(tokenOf(staging.log)).toEqual(hex(MINE));
    expect(tokenOf((await run(given, '--secrets-env')).log)).toEqual(hex('of the pipeline'));
  });

  it('is asked for only by its own environment', async () => {
    const { stderr } = await run(given, '--secrets-env', '--environment', 'Staging');
    expect(stderr).toContain('“STAGING_TOKEN”: It has no value.');
    expect(stderr).not.toContain('LOCAL_TOKEN');
  });
});

describe('describe', () => {
  const SERVERS = {
    ...{ id: 'servers', name: 'Servers', picked: 'local' },
    variables: [{ id: 'v-token', name: 'token' }],
    environments: [
      { id: 'local', name: 'Local', values: { 'v-token': { secret: 'API_KEY' } } },
      { id: 'staging', name: 'Staging', values: { 'v-token': { secret: 'STAGING_TOKEN' } } },
    ],
  };
  const given: StandIn = {
    manifest: { ...manifest, variables: { version: 1, groups: [SERVERS] } },
    stores: [
      store({
        password: WORD,
        secrets: [
          { name: 'API_KEY', value: MINE, isAllowed: true },
          { name: 'STAGING_TOKEN', value: MINE },
        ],
      }),
    ],
  };

  it('names the environments of each, and which this computer has', async () => {
    const { stdout, log } = await runProgram(given, ['describe', '/work/doc.bineye']);
    expect(stdout).toContain(
      [
        'Secrets, given with --secret-env NAME, --secrets-file FILE or, where this computer keeps them, --device-secrets:',
        '  NAME           ID            READ AS  SHEET    ENVIRONMENT       KEPT',
        '  API_KEY        sheet-1/key   Text     Signing  Servers: Local    on this computer',
        '  SALT           sheet-1/salt  Hex      Signing',
        '  STAGING_TOKEN                Text              Servers: Staging  on this computer',
        '      This document isn’t allowed to use the one on this computer: --device-secret STAGING_TOKEN uses it for one run.',
        '  The secrets on this computer have a master password. Give it with --device-password-env NAME.\n',
      ].join('\n')
    );
    expect(log.device.map(({ op }) => op)).toEqual(['list']);
    expect(stdout).not.toContain(MINE);
  });

  it('has them in json', async () => {
    const words = ['describe', '/work/doc.bineye', '--format', 'json'];
    const { stdout } = await runProgram(given, words);
    const { secrets }: { secrets: object[] } = JSON.parse(stdout);
    const local = { group: 'Servers', environment: 'Local', variable: 'token', isInUse: true };
    expect(secrets).toEqual([
      expect.objectContaining({ id: 'key', environments: [local], onThisComputer: 'allowed' }),
      expect.not.objectContaining({ onThisComputer: expect.anything() as unknown }),
      {
        ...{ name: 'STAGING_TOKEN', form: 'text', onThisComputer: 'notAllowed' },
        environments: [{ ...local, environment: 'Staging', isInUse: false }],
      },
    ]);
  });
});

describe('an agent has no way to this computer', () => {
  const given = { ...withStores(store()), files: { '/work/doc.bineye': CONTAINER } };

  it('by an option of its server', async () => {
    for (const option of [ALL, ONE, '--device-password-env', '--secrets-env'])
      expect(await runProgram(signing, ['mcp', option, 'x'])).toMatchObject({
        ...{ exitCode: 2, stdout: '' },
        stderr: expect.stringContaining(`mcp has no option ${option}.`) as string,
      });
  });

  it('by a tool: none asks for them, or says that they are there', async () => {
    for (const tool of ['describe_document', 'run_document']) {
      const { reply, log } = await callTool(tool, { document: '/work/doc.bineye' }, given);
      expect(reply.error).toBeUndefined();
      expect(log.device).toEqual([]);
      expect(JSON.stringify(reply)).not.toMatch(/this computer|--device/);
    }
  });

  it('by the host, which refuses a server', async () => {
    await callTool('describe_document', { document: '/work/doc.bineye' }, given);
    expect(() => bineyeHost.deviceSecrets('{"op":"list"}')).toThrow('a server has no way');
  });
});
