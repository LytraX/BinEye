/**
 * @jest-environment node
 */
/** The document's variables in the commands: what `describe` says, and what a run gives the engine */
import {
  bitsMixerDocument,
  bitsMixerSheet,
  opNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
} from './test-documents';

const SERVERS = {
  ...{ id: 'servers', name: 'Servers', picked: 'prod' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-port', name: 'port' },
  ],
  environments: [
    { id: 'local', name: 'Local', values: { 'v-root': 'localhost', 'v-port': '8080' } },
    { id: 'prod', name: 'Production', values: { 'v-root': 'app.com', 'v-port': { secret: 'P' } } },
  ],
};
const node = { id: 'vars', type: 'variables', kindVersion: 1, x: 0, y: 0, group: 'servers' };
const sheet = bitsMixerSheet(
  's1',
  'One',
  [
    { ...node, environment: 'local' },
    opNode('hex', 'encode.hex.encode'),
    opNode('t', 'text.template.fill', { template: '{{root}}', syntax: 'mustache', slots: '[]' }),
    viewNode('byWire', 'hex', 'By wire'),
    viewNode('byName', 'text', 'By name'),
  ],
  [
    { from: { node: 'vars', port: 'v-port' }, to: { node: 'hex', port: 'in' } },
    { from: { node: 'hex', port: 'out' }, to: { node: 'byWire', port: 'in' } },
    { from: { node: 't', port: 'out' }, to: { node: 'byName', port: 'in' } },
  ]
);
const documentWith = (variables: unknown) => ({ ...bitsMixerDocument([sheet]), variables });
const describeIt = (variables: unknown, ...options: string[]) =>
  runProgram({ manifest: documentWith(variables) }, ['describe', 'doc.bineye', ...options]);

it('describe names the groups, their environments and variables, and what is in use', async () => {
  const { stdout } = await describeIt({ version: 1, groups: [SERVERS] });
  expect(stdout).toContain(`
Variables:
  NAME     IN USE      ENVIRONMENTS       VARIABLES
  Servers  Production  Local, Production  root, port
`);
  expect(stdout).not.toContain('app.com');
});

it('describe gives the values in use when it’s asked for values', async () => {
  const { stdout } = await describeIt({ version: 1, groups: [SERVERS] }, '--values');
  expect(stdout).toContain('root, port\n      root = app.com\n\n');
});

it('describe as JSON has them by their ids, and the values only when asked for', async () => {
  const group = {
    ...SERVERS,
    environments: [
      SERVERS.environments[0],
      { ...SERVERS.environments[1], values: { 'v-root': 'app.com', 'v-port': null } },
    ],
  };
  const read = async (...options: string[]) => {
    const { stdout } = await describeIt(
      { version: 1, groups: [SERVERS] },
      '--format=json',
      ...options
    );
    return (JSON.parse(stdout) as { variables?: unknown }).variables;
  };
  expect(await read('--values')).toEqual({ groups: [group] });
  const environments = group.environments.map(({ id, name }) => ({ id, name }));
  expect(await read()).toEqual({ groups: [{ ...group, environments }] });
});

it.each([
  [{ version: 2, groups: [] }, 'from a newer BinEye'],
  [{ version: 1, groups: 1 }, 'are damaged'],
  [{ version: 1, groups: [1, SERVERS] }, 'Some variables'],
])('describe says what can’t be used of %j', async (variables, said) => {
  const { stdout, exitCode } = await describeIt(variables);
  expect({ exitCode, said: stdout.includes(said) }).toEqual({ exitCode: 0, said: true });
});

it('a document without variables has no such part', async () => {
  const { stdout } = await describeIt(undefined);
  expect(stdout).not.toMatch(/variables/i);
});

it('a run gives the engine the picked texts by name, and a node’s own environment by wire', async () => {
  const manifest = documentWith({ version: 1, groups: [SERVERS] });
  const { log } = await runDocument({ manifest, otherValues: utf8('v') });
  const sent = JSON.stringify(log.commands);
  expect(sent).toContain('"text":"app.com"');
  expect(sent).toContain('"text":"8080"');
  expect(sent).not.toContain('localhost');
});
