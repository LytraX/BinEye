/** The document's variables in the stores: what a file holds stays in it, and what refuses an edit */
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import {
  chainWith,
  instanceOf,
  openInStores,
  savedFromStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { addCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { copiedDocument } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { collapse } from './chain-actions';
import { applyHistory, flushHistory } from './history';
import { goTo, isOpen, openInstance } from './open-chain';
import { missingInput } from './ports';
import { clearSecrets, secretNamesInUse, secretOf, setSecret } from './secrets';
import { useSheetStore } from './sheet-store';
import { allSheets } from './sheets-store';
import * as variables from './variables';

const SERVERS = {
  ...{ id: 'servers', name: 'Servers', picked: 'local' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-port', name: 'port' },
  ],
  environments: [
    { id: 'local', name: 'Local', values: { 'v-root': 'localhost', 'v-port': '8080' } },
    { id: 'prod', name: 'Production', values: { 'v-root': 'app.com' } },
  ],
};
const node = (more: Fields = {}): Fields => ({
  ...{ id: 'vars', type: 'variables', kindVersion: 1, ...xy, group: 'servers' },
  ...more,
});
const into = (port: string, to = 'hex2') => ({
  from: { node: 'vars', port },
  to: { node: to, port: 'in' },
});
const hex = { id: 'hex2', type: 'op', ...xy, op: 'encode.hex.encode', opVersion: 1, params: {} };

function open(value: unknown, nodes: Fields[] = [node(), hex], edges = [into('v-root')]) {
  const manifest = { ...sheetWith(nodes, edges), variables: value } as ManifestDoc;
  openInStores(manifest);
  return manifest;
}
const nodeNow = (id: string) => useSheetStore.getState().nodes.find(one => one.id === id);
const savedNode = (manifest: ManifestDoc, id = 'vars') =>
  savedFromStores(manifest).sheets[0].nodes.find(one => one.id === id);

it.each([
  ['newer', { version: 9, groups: [SERVERS], more: [1] }],
  ['damaged', { version: 1, groups: 'x' }],
  ['damaged', 7],
])(
  '%s variables: the document opens, its edits are refused, and it’s saved as it came',
  (state, value) => {
    const manifest = open(value);
    expect(variables.variablesNow().state).toBe(state);
    expect(variables.addGroup('New', 'One')).toEqual({ refused: 'locked' });
    useSheetStore.getState().moveNode('vars', 9, 9);
    flushHistory();
    const saved = savedFromStores(manifest);
    expect(saved.variables).toEqual(value);
    expect(saved.sheets[0].edges).toContainEqual(expect.objectContaining(into('v-root')));
    applyHistory('undo');
    expect(savedFromStores(manifest).variables).toEqual(value);
  }
);

it.each([
  ['a newer kindVersion', { kindVersion: 2, later: { a: 1 } }],
  ['a group that is no text', { group: 5 }],
  ['an environment that is no text', { environment: [] }],
])('a node with %s is kept as it came', (_what, more) => {
  const manifest = open({ version: 1, groups: [SERVERS] }, [node(more), hex]);
  expect(nodeNow('vars')?.kind).toBe('opaque');
  useSheetStore.getState().moveNode('vars', 9, 9);
  expect(savedNode(manifest)).toEqual({ ...node(more), x: 9, y: 9 });
});

it('a node whose group the document hasn’t is kept with its wires', () => {
  const manifest = open(undefined, [node({ environment: 'prod', later: 1 }), hex]);
  expect(nodeNow('vars')).toMatchObject({
    kind: 'variables',
    group: 'servers',
    environment: 'prod',
  });
  expect(nodeNow('vars')).not.toHaveProperty('definition');
  const saved = savedFromStores(manifest);
  expect(saved).not.toHaveProperty('variables');
  expect(savedNode(manifest)).toEqual(node({ environment: 'prod', later: 1 }));
  expect(saved.sheets[0].edges).toContainEqual(expect.objectContaining(into('v-root')));
});

it('a value of a newer BinEye stays, and can’t be written over', () => {
  const values = { ...SERVERS.environments[0].values, 'v-port': { from: 'later' } };
  const group = {
    ...SERVERS,
    environments: [{ ...SERVERS.environments[0], values }, SERVERS.environments[1]],
  };
  const manifest = open({ version: 1, groups: [group] });
  const at = { group: 'servers', environment: 'local', variable: 'v-port' };
  expect(variables.setValue(at, '1')).toBe('locked');
  expect(variables.setValue({ ...at, variable: 'v-root' }, '127.0.0.1')).toBeNull();
  const local = { ...SERVERS.environments[0], values: { ...values, 'v-root': '127.0.0.1' } };
  expect(savedFromStores(manifest).variables).toEqual({
    version: 1,
    groups: [{ ...group, environments: [local, SERVERS.environments[1]] }],
  });
});

describe('a sheet’s graph', () => {
  const template: Fields = {
    ...{ id: 't', type: 'op', ...xy, op: 'text.template.fill', opVersion: 1 },
    params: { template: '{{root}}{{unknown}}', syntax: 'mustache', slots: '[]' },
  };
  const graphOf = () => projectGraph(allSheets()[0]);

  it('has what the sheet takes of the variables, and nothing else', () => {
    open({ version: 1, groups: [SERVERS] }, [node(), template, hex], []);
    const inputs = () =>
      Object.values(graphOf().nodes).flatMap(one =>
        one.type === 'input' && 'text' in one.value ? [one.value.text] : []
      );
    expect(inputs()).toEqual(['localhost']);
    useSheetStore.getState().connect(into('v-port').from, into('v-port').to);
    expect(inputs().sort()).toEqual(['8080', 'localhost']);
  });

  it('is the same after a change of what it doesn’t take', () => {
    open({ version: 1, groups: [SERVERS] }, [node(), template, hex], []);
    const before = graphOf();
    const at = { group: 'servers', variable: 'v-port', environment: 'local' };
    expect(variables.setValue(at, '9090')).toBeNull();
    expect(variables.setValue({ ...at, variable: 'v-root', environment: 'prod' }, 'x')).toBeNull();
    expect(graphOf()).toEqual(before);
    expect(variables.pickEnvironment(at)).toBeNull();
    expect(graphOf()).toEqual(before);
    expect(variables.pickEnvironment({ ...at, environment: 'prod' })).toBeNull();
    expect(graphOf()).not.toEqual(before);
  });

  it('shows an output through a reroute and in a view', () => {
    const reroute = { id: 'r', type: 'reroute', ...xy };
    const view = { id: 'v', type: 'monitor', monitorType: 'text', ...xy, width: 200, height: 99 };
    open(
      { version: 1, groups: [SERVERS] },
      [node({ environment: 'prod' }), reroute, view],
      [into('v-root', 'r'), { from: { node: 'r', port: 'out' }, to: { node: 'v', port: 'in' } }]
    );
    const { nodes } = graphOf();
    expect(Object.values(nodes)).toContainEqual(
      expect.objectContaining({ value: { text: 'app.com', valueType: 'text' } })
    );
    const sheet = allSheets()[0];
    expect(missingInput(sheet, 'v')).toBeNull();
    expect(missingInput({ ...sheet, nodes: [...sheet.nodes] }, 'r')).toBeNull();
  });
});

describe('copies', () => {
  const template = (text: string): Fields => ({
    ...{ id: 't', type: 'op', ...xy, op: 'text.template.fill', opVersion: 1 },
    params: { template: text, syntax: 'mustache', slots: '[]' },
  });
  const paste = (manifest: ManifestDoc) =>
    addCopies({ document: manifest, isHere: false }, 'paste', {});
  const pasted = (kind: string) =>
    useSheetStore
      .getState()
      .nodes.find(one => one.kind === kind && !['in', 'hex'].includes(one.id));
  /** What another document's copy of these nodes is */
  const copied = (nodes: Fields[], edges: ReturnType<typeof into>[], group: unknown = SERVERS) =>
    ({ ...sheetWith(nodes, edges), variables: { version: 1, groups: [group] } }) as ManifestDoc;
  const template2 = () =>
    useSheetStore
      .getState()
      .nodes.find(one => one.kind === 'op' && one.op === 'text.template.fill');

  it('bring their group into a document without it, in one step', async () => {
    const manifest = open(undefined, [], []);
    await paste(copied([node({ environment: 'prod' }), hex], [into('v-root')]));
    flushHistory();
    expect(savedFromStores(manifest).variables).toEqual({ version: 1, groups: [SERVERS] });
    expect(pasted('variables')).toMatchObject({ environment: 'prod', definition: SERVERS });
    expect(
      useSheetStore.getState().edges.filter(({ from }) => from.port === 'v-root')
    ).toHaveLength(1);
    applyHistory('undo');
    expect(savedFromStores(manifest)).not.toHaveProperty('variables');
    expect(pasted('variables')).toBeUndefined();
  });

  it('use the group as the document has it, by its ids, then by its names', async () => {
    const here = {
      ...SERVERS,
      picked: 'prod',
      variables: [{ id: 'v-other', name: 'root' }],
      environments: [
        { id: 'prod', name: 'Live', values: { 'v-other': 'here.com' } },
        { id: 'o-other', name: 'Local', values: {} },
      ],
    };
    const manifest = open({ version: 1, groups: [here] }, [], []);
    await paste(
      copied(
        [node({ environment: 'local' }), hex, { ...hex, id: 'hex3' }],
        [into('v-root'), into('v-port', 'hex3')]
      )
    );
    expect(savedFromStores(manifest).variables).toEqual({ version: 1, groups: [here] });
    expect(pasted('variables')).toMatchObject({ environment: 'o-other', definition: here });
    const ports = useSheetStore.getState().edges.map(({ from }) => from.port);
    expect(ports.filter(port => port.startsWith('v-'))).toEqual(['v-other']);
  });

  it('give a name that’s taken a free one, in the copied texts too', async () => {
    const mine = { ...SERVERS, id: 'mine' };
    const manifest = open({ version: 1, groups: [mine] }, [template('{{port}}')], []);
    await paste(copied([node(), { ...template('{{root}}:{{x}}') }], []));
    const { groups } = variables.variablesNow();
    expect(groups.map(group => group.variables.map(({ name }) => name))).toEqual([
      ['root', 'port'],
      ['root_2', 'port_2'],
    ]);
    expect(groups.map(({ name }) => name)).toEqual(['Servers', 'Servers 2']);
    expect(template2()).toMatchObject({ params: { template: '{{port}}' } });
    const texts = useSheetStore
      .getState()
      .nodes.flatMap(one => (one.kind === 'op' ? [one.params.template] : []));
    expect(texts).toContain('{{root_2}}:{{x}}');
    expect(savedFromStores(manifest).variables).toMatchObject({ groups: [mine, {}] });
  });

  it('come without a group where the document’s can’t be changed', async () => {
    const newer = { version: 9, groups: [] };
    const manifest = open(newer, [], []);
    await paste(copied([node(), hex], [into('v-root')]));
    expect(savedFromStores(manifest).variables).toEqual(newer);
    expect(pasted('variables')).toMatchObject({ group: 'servers' });
  });

  it('bring a secret’s name in each environment, and never its value', async () => {
    const [local, prod] = SERVERS.environments;
    const keyed = {
      ...SERVERS,
      environments: [local, { ...prod, values: { 'v-root': { secret: 'PROD_KEY' } } }],
    };
    open({ version: 1, groups: [keyed] });
    setSecret('PROD_KEY', 'made-for-this');
    const [sheet] = allSheets();
    const document = copiedDocument(['vars'], {
      ...{ sheet, rects: new Map(), isFrameChosen: false, versions: [], unreadable: [] },
      sourceOf: () => undefined,
    });
    expect(document.variables).toEqual({ version: 1, groups: [keyed] });
    expect(JSON.stringify(document)).not.toContain('made-for-this');
    clearSecrets();
    const manifest = open(undefined, [], []);
    await paste(JSON.parse(JSON.stringify(document)) as ManifestDoc);
    flushHistory();
    expect(savedFromStores(manifest).variables).toEqual({ version: 1, groups: [keyed] });
    expect([...secretNamesInUse()]).toEqual(['PROD_KEY']);
    expect(secretOf('PROD_KEY')).toBeUndefined();
  });

  it('hold the groups of the copied nodes, and no other', () => {
    open({ version: 1, groups: [{ ...SERVERS, id: 'other' }, SERVERS] });
    const [sheet] = allSheets();
    const copy = (ids: string[]) =>
      copiedDocument(ids, {
        ...{ sheet, rects: new Map(), isFrameChosen: false, versions: [], unreadable: [] },
        sourceOf: () => undefined,
      }).variables;
    expect(copy(['vars', 'hex2'])).toEqual({ version: 1, groups: [SERVERS] });
    expect(copy(['hex2'])).toBeUndefined();
  });
});

describe('a chain', () => {
  it('has no Variables node: Collapse leaves it on the sheet, and its value goes in by a wire', () => {
    const manifest = open({ version: 1, groups: [SERVERS] });
    expect(collapse(['vars', 'hex2'])).toBe(true);
    expect(useSheetStore.getState().nodes.map(({ kind }) => kind)).toEqual(['chainInput', 'op']);
    expect(useSheetStore.getState().nodes[0]).toMatchObject({ raw: { name: 'root' } });
    goTo(0);
    const { nodes, edges } = useSheetStore.getState();
    const chain = nodes.find(({ kind }) => kind === 'chain');
    expect(nodeNow('vars')?.kind).toBe('variables');
    expect(edges).toContainEqual(
      expect.objectContaining({
        from: { node: 'vars', port: 'v-root' },
        to: { node: chain?.id, port: 'i1' },
      })
    );
    const inside = JSON.stringify(savedFromStores(manifest).chains);
    expect(inside).not.toContain('variables');
  });

  it('doesn’t take one that is pasted into it, nor its group', async () => {
    const definition = chainWith();
    const manifest = {
      ...sheetWith([instanceOf(definition)], [], [definition]),
    };
    openInStores(manifest);
    openInstance('use');
    expect(isOpen()).toBe(true);
    const before = useSheetStore.getState().nodes;
    const copy = { ...sheetWith([node()]), variables: { version: 1, groups: [SERVERS] } };
    await addCopies({ document: copy as ManifestDoc, isHere: false }, 'paste', {});
    expect(useSheetStore.getState().nodes).toEqual(before);
    goTo(0);
    expect(savedFromStores(manifest)).not.toHaveProperty('variables');
  });

  it('that is open takes no part in an edit of the variables, which undo takes back', () => {
    const definition = chainWith();
    const manifest = {
      ...sheetWith([instanceOf(definition), node(), hex], [into('v-root')], [definition]),
      variables: { version: 1, groups: [SERVERS] },
    } as ManifestDoc;
    openInStores(manifest);
    openInstance('use');
    const before = savedFromStores(manifest);
    expect(variables.removeVariable({ group: 'servers', variable: 'v-root' })).toBeNull();
    flushHistory();
    const edges = savedFromStores(manifest).sheets[0].edges;
    expect(edges.some(({ from }) => from.node === 'vars')).toBe(false);
    expect(savedFromStores(manifest).chains).toEqual(before.chains);
    applyHistory('undo');
    expect(savedFromStores(manifest)).toEqual(before);
  });
});
