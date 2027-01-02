/**
 * @jest-environment node
 */
/** The environments of one run, on the command line and for an agent */
import { callTool } from '../../mcp/test-calls';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  calculator,
  CONTAINER,
  number,
  opNode,
  runProgram,
  utf8,
  viewNode,
  wordsDocument,
} from '../test-documents';
import type { StandIn } from '../test-host';
import { inEnvironments } from './environments';
import { UsageError } from './usage-error';

const group = (id: string, name: string, variable: string, environments: string[]) => ({
  ...{ id, name, picked: `${id}-0`, colour: 'blue' },
  variables: [{ id: `v-${id}`, name: variable }],
  environments: environments.map((called, at) => ({
    ...{ id: `${id}-${at}`, name: called },
    values: { [`v-${id}`]: `${variable} of ${called}` },
  })),
});
const VARIABLES = {
  ...{ version: 1, more: 1 },
  groups: [
    group('servers', 'Servers', 'root', ['Local', 'Staging', 'a=b']),
    group('users', 'Users', 'user', ['Staging', 'Admin']),
  ],
};
const sheet = bitsMixerSheet(
  's1',
  'One',
  [
    opNode('t', 'text.template.fill', {
      ...{ template: '{{root}} {{user}}', syntax: 'mustache', slots: '[]' },
    }),
    viewNode('view', 'text', 'Filled'),
  ],
  [{ from: { node: 't', port: 'out' }, to: { node: 'view', port: 'in' } }]
);
const manifest = { ...bitsMixerDocument([sheet]), variables: VARIABLES };
const given: StandIn = { manifest, otherValues: utf8('v') };
const textsIn = ({ commands }: { commands: object[] }) =>
  ['root', 'user'].map(
    name => new RegExp(`"text":"${name} of ([^"]*)"`).exec(JSON.stringify(commands))?.[1]
  );
const run = (...environments: string[]) =>
  runProgram(given, [
    ...['run', '/work/doc.bineye'],
    ...environments.flatMap(one => ['--environment', one]),
  ]);

it.each<[string[], string[]]>([
  [[], ['Local', 'Staging']],
  [['Admin'], ['Local', 'Admin']],
  [['Servers=Staging'], ['Staging', 'Staging']],
  [
    ['Servers=Staging', 'Admin'],
    ['Staging', 'Admin'],
  ],
  // A name of its own with the sign in it, and the ids
  [['a=b'], ['a=b', 'Staging']],
  [['Servers=a=b'], ['a=b', 'Staging']],
  [['servers=servers-1'], ['Staging', 'Staging']],
])('%j are used for the run', async (environments, used) => {
  const { log, exitCode } = await run(...environments);
  expect([textsIn(log), exitCode]).toEqual([used, 0]);
  expect(log.written).toEqual({});
  expect([...log.held.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
});

const ALL = ['Local', 'Servers=Staging', 'a=b', 'Users=Staging', 'Admin'].map(
  one => `  --environment ${one}\n`
);
it.each<[string, string[], string]>([
  [
    'one that isn’t there',
    ['Stagin'],
    `The document has no environment called “Stagin”. It has these:\n${ALL.join('')}`,
  ],
  [
    'a group’s that it hasn’t',
    ['Users=Local'],
    `The document has no environment called “Users=Local”. It has these:\n${ALL.join('')}`,
  ],
  [
    'a name of two groups',
    ['Staging'],
    `More than one environment is called “Staging”. Use one as it’s written here:\n${ALL[1]}${ALL[3]}`,
  ],
  [
    'two of one group',
    ['Local', 'Servers=Staging'],
    'The environment of “Servers” is given twice. Give it one.\n',
  ],
])('%s stops the run', async (_, environments, said) => {
  const { stdout, stderr, exitCode, log } = await run(...environments);
  expect([stdout, exitCode]).toEqual(['', 2]);
  expect(stderr.replace(/ Did you mean “[^”]*”\?/, '')).toBe(`bineye-cli: ${said}`);
  expect([...log.held.values()].every(count => count === 0)).toBe(true);
});

it('a document without them says so, of either tool', async () => {
  const words = {
    files: { '/work/w.bineye': wordsDocument(calculator('c', 'C', [number('n', '1', 8)])) },
  };
  const said = 'bineye-cli: The document has no environments to choose from.\n';
  const none = await runProgram({ manifest: bitsMixerDocument([sheet]) }, [
    ...['run', '/work/doc.bineye', '--environment', 'Local'],
  ]);
  expect([none.stderr, none.exitCode]).toEqual([said, 2]);
  const other = await runProgram(words, ['run', '/work/w.bineye', '--environment', 'Local']);
  expect([other.stderr, other.exitCode]).toEqual([said, 2]);
});

it('of two groups of one name, and two environments, the ids are used', () => {
  const twins = {
    ...VARIABLES,
    groups: [group('a', 'Same', 'x', ['One', 'One']), group('b', 'Same', 'y', ['One'])],
  };
  const text = JSON.stringify({ ...manifest, variables: twins });
  let lines: readonly string[] = [];
  try {
    inEnvironments(text, ['One']);
  } catch (error) {
    if (error instanceof UsageError) lines = error.lines;
  }
  expect(lines).toEqual(['a=a-0', 'a=a-1', 'b=b-0'].map(one => `  --environment ${one}`));
  const next: typeof manifest = JSON.parse(inEnvironments(text, ['a=a-1']));
  expect(next.variables.groups.map(({ picked }) => picked)).toEqual(['a-1', 'b-0']);
});

it('only what is in use changes: the rest of the document stays', () => {
  const next: typeof manifest = JSON.parse(inEnvironments(JSON.stringify(manifest), ['Admin']));
  const [servers, users] = VARIABLES.groups;
  expect(next).toEqual({
    ...manifest,
    variables: { ...VARIABLES, groups: [servers, { ...users, picked: 'users-1' }] },
  });
});

describe('an agent', () => {
  const host = { ...given, files: { '/work/doc.bineye': CONTAINER } };
  const call = (tool: string, environments: unknown, more: object = {}) =>
    callTool(tool, { document: '/work/doc.bineye', environments, ...more }, host);

  it('chooses them for a call', async () => {
    const ran = await call('run_document', ['Servers=Staging']);
    expect(ran.reply.error).toBeUndefined();
    expect(textsIn(ran.log)).toEqual(['Staging', 'Staging']);
    const read = await call('read_value', ['Admin'], { output: 'Filled' });
    expect(textsIn(read.log)).toEqual(['Local', 'Admin']);
  });

  it('is told of those there are, as its tools take them', async () => {
    const { reply } = await call('run_document', ['Staging']);
    expect(reply.error?.text).toBe(
      'More than one environment is called “Staging”. Use one as it’s written here:\n"Servers=Staging"\n"Users=Staging"'
    );
    const wrong = await call('run_document', 'Staging');
    expect(wrong.reply.error?.key).toMatch(/^mcp\.arguments/);
  });
});
