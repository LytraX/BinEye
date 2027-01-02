/**
 * @jest-environment node
 */
/** What an agent is told of a document's variables, and that no edit of its own changes them */
import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import type { ManifestDoc } from '../format/bitsmixer/schema';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  CONTAINER,
  opNode,
  utf8,
  viewNode,
} from '../headless/test-documents';
import { callTool } from './test-calls';

const DOC = '/out/doc.bitsmixer.bineye';
const SERVERS = {
  ...{ id: 'servers', name: 'Servers', picked: 'prod', colour: 'blue' },
  variables: [{ id: 'v-root', name: 'root', note: 1 }],
  environments: [
    { id: 'local', name: 'Local', values: { 'v-root': 'localhost' } },
    { id: 'prod', name: 'Production', values: { 'v-root': 'app.com' } },
  ],
};
const VARIABLES = { version: 1, groups: [SERVERS, { bad: 1 }], more: [1] };
const sheet = bitsMixerSheet(
  's1',
  'One',
  [
    {
      id: 'vars',
      type: 'variables',
      kindVersion: 1,
      x: 0,
      y: 0,
      group: 'servers',
      environment: 'local',
    },
    opNode('hex', 'encode.hex.encode'),
    viewNode('view', 'text', 'Shown'),
  ],
  [{ from: { node: 'vars', port: 'v-root' }, to: { node: 'hex', port: 'in' } }]
);
const bytes = new Uint8Array([
  ...CONTAINER,
  ...utf8(JSON.stringify({ ...bitsMixerDocument([sheet]), variables: VARIABLES })),
]);
const host = { files: { [DOC]: bytes }, containers: true };

interface Described {
  variables?: { groups: unknown[]; note?: string };
  sheets: { nodes?: { id: string }[] }[];
}
const describeIt = async (more: object) =>
  (await callTool<Described>('describe_document', { document: DOC, ...more }, host)).reply;

async function edit(edits: object[]) {
  const revision = createHash('sha256').update(bytes).digest('hex');
  const { reply, log } = await callTool<Record<string, unknown>>(
    'edit_document',
    { document: DOC, revision, edits },
    host
  );
  const written = log.written[DOC];
  const text = written && new TextDecoder().decode(written.subarray(CONTAINER.length));
  return { reply, manifest: text ? (JSON.parse(text) as ManifestDoc) : null };
}

it('describe_document names the groups, with the values only when asked for', async () => {
  const group = {
    ...{ id: 'servers', name: 'Servers', picked: 'prod' },
    variables: [{ id: 'v-root', name: 'root' }],
    environments: SERVERS.environments.map(({ id, name }) => ({ id, name })),
  };
  const note = expect.any(String) as string;
  expect((await describeIt({})).variables).toEqual({ groups: [group], note });
  const withValues = { ...group, environments: SERVERS.environments };
  expect((await describeIt({ values: true })).variables).toEqual({ groups: [withValues], note });
});

it('the first part of a sheet has them, and its node says which it shows', async () => {
  const first = await describeIt({ full: true, sheets: ['One'] });
  expect(first.variables?.groups).toHaveLength(1);
  const node = first.sheets[0].nodes?.find(({ id }) => id === 'vars');
  expect(node).toMatchObject({
    ...{ kind: 'variables', title: 'Servers' },
    variables: { group: 'servers', environment: 'local' },
  });
  const next = await describeIt({ full: true, sheets: ['One'], from: 1 });
  expect(next).not.toHaveProperty('variables');
});

it('edits keep them as they are, also where their node goes', async () => {
  const connected = await edit([
    { do: 'add_node', sheet: 'One', type: 'encode.base64.encode', as: 'b' },
    { do: 'connect', sheet: 'One', from: 'vars.v-root', to: 'b' },
    { do: 'add_sheet', name: 'Two' },
    { do: 'add_node', sheet: 'Two', type: 'text.template.fill', params: { template: 'x' } },
  ]);
  expect(connected.reply.error).toBeUndefined();
  expect(connected.manifest?.variables).toEqual(VARIABLES);
  expect(connected.manifest?.sheets[0].edges).toHaveLength(2);
  expect(connected.manifest?.sheets[0].nodes[0]).toEqual(sheet.nodes[0]);
  const removed = await edit([{ do: 'remove_node', node: 'One/vars' }]);
  expect(removed.reply.error).toBeUndefined();
  expect(removed.manifest?.sheets[0].edges).toEqual([]);
  expect(removed.manifest?.variables).toEqual(VARIABLES);
});

it.each([
  [
    'a node of them',
    'Only the user can add or change variables',
    { do: 'add_node', sheet: 'One', type: 'variables' },
  ],
  ['a name for one', 'has no name of its own', { do: 'name_node', node: 'One/vars', name: 'Mine' }],
  [
    'an edit there isn’t',
    'must be one of',
    { do: 'set_variable', group: 'Servers', name: 'root', value: 'x' },
  ],
  [
    'a parameter of one',
    'no parameter environment',
    { do: 'set_param', node: 'One/vars', param: 'environment', value: 'prod' },
  ],
  [
    'a value of one',
    'Only the user can add or change variables',
    { do: 'set_value', node: 'One/vars', text: 'x' },
  ],
])('%s is refused with a sentence, and nothing is written', async (_what, said, one) => {
  const { reply, manifest } = await edit([one]);
  expect(JSON.stringify(reply.error)).toMatch(/[a-z]{3,}.*\./);
  expect(reply.error?.text).toContain(said);
  expect(manifest).toBeNull();
});
