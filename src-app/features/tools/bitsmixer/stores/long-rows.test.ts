/**
 * What the page and the headless code work out of a sheet goes up and down its wires: a row of any
 * length needs no deeper stack. The nodes are listed last first, so nothing is known yet of the
 * nodes before the one that's asked first.
 */
import '@i18n';
import { getNodeLoops, type Edge } from '@shared/domain/edges';
import type { OpenDocument } from '@shared/headless/document';
import { describeNode, type FoundNode } from '@shared/mcp/nodes';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { collapseSelection } from '@shared/tools/bitsmixer/edit/collapse';
import { knownTypeOf, newDefinition, portTypeOf } from '@shared/tools/bitsmixer/edit/collapse-env';
import { copiesInPlace, wiresOutside } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { newNodeOf, type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { canWire, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { portRules } from '@shared/tools/bitsmixer/projection/ports';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { diffGraphs } from '@/bitsmixer/engine/graph-glue';
import { ReportRuntime } from '@/bitsmixer/engine/report-runtime';
import { valueKeys } from '@/bitsmixer/engine/value-keys';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { catalogueOf } from './chains';
import { project } from './chain-test-utils';

beforeAll(registerOpTexts);

const LONG = 10_000;
const UPPER: NewNode = { kind: 'op', op: 'text.case.change', params: { to: 'upper' } };
const LAST = `n${LONG}`;

interface Sheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
}

const nodeOf = (id: string, made: NewNode, x = 0) =>
  newNodeOf(made, { id, at: { x, y: 0 }, nodes: [] }) as BmUiNode;
const wire = (from: string, to: string, port = 'in'): BmEdge => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});

/** `n0`, a list or a text, into `n1`, into `n2` and so on */
function row(made: NewNode, first: NewNode = { kind: 'input' }, long = LONG): Sheet {
  const source = { ...nodeOf('n0', first), source: 'src' } as BmUiNode;
  const nodes = [source];
  const edges: BmEdge[] = [];
  for (let i = 1; i <= long; i++) {
    nodes.push(nodeOf(`n${i}`, made, i * 300));
    edges.push(wire(`n${i - 1}`, `n${i}`));
  }
  return { nodes: nodes.reverse(), edges };
}

/** A chain of all of the row's ops, in their place */
function collapsed(sheet: Sheet) {
  const ids = sheet.nodes.flatMap(n => (n.kind === 'op' ? [n.id] : []));
  const made = collapseSelection({ ...sheet, frames: [] }, ids, {
    outputTypeOf: knownTypeOf,
    portTypeOf,
    typeWords: type => type,
    portLabel: nodeTitle,
    nodeTitle,
    instanceId: 'c1',
    define: inner =>
      newDefinition(inner, 'Chain', () => undefined, new Map(), `ch-${'1'.repeat(32)}`),
  });
  if ('refusal' in made) throw new Error(JSON.stringify(made.refusal));
  return made;
}

it('tells what each node gives and whether it has a value', () => {
  const { flowOf, missingInput, wireEmpty } = portRules(specOf);
  const list = row(UPPER, { kind: 'input.list' });
  expect(flowOf(list, LAST).outputs).toEqual({ out: 'list<text>' });
  expect(missingInput(list, LAST)).toBeNull();
  expect(missingInput(list, LAST, { source: () => false })).toBe('in');
  expect(wireEmpty(list, wire(LAST, 'view'), { source: () => false })).toBe(true);
});

it('finds the loops', () => {
  const edges: Edge[] = row(UPPER).edges;
  expect(getNodeLoops(edges).size).toBe(0);
  expect(getNodeLoops([...edges, wire(LAST, 'n1', 'locale')]).size).toBe(LONG);
});

it('gives the engine the row, first node first, and each node a key', () => {
  const graph = project(row(UPPER));
  const connects = diffGraphs({ nodes: {}, wires: [] }, graph).flatMap(edit =>
    'connect' in edit ? [edit.connect.to] : []
  );
  // The first has no value, so there's no wire from it
  expect(connects).toEqual(Array.from({ length: LONG - 1 }, (_, i) => `n${i + 2}.in`));
  expect(new Set(Object.values(valueKeys(graph))).size).toBe(LONG);
});

it('goes through a row of Reroutes', () => {
  const { nodes, edges } = row({ kind: 'reroute' });
  const sheet = {
    nodes: [
      nodeOf('view', { kind: 'monitor.hex' }),
      ...nodes,
      nodeOf('list', { kind: 'input.list' }),
    ],
    edges: [...edges, wire(LAST, 'view')],
  };
  expect(wiredSource(sheet, { node: 'view', port: 'in' })).toMatchObject({ resultId: 'n0' });
  expect(canWire(sheet, { node: 'list', port: 'out' }, { node: 'n1', port: 'in' }, true)).toBe(
    true
  );
  // Cut from the end of the row, and pasted
  const names = new Map([['view', "view'"]]);
  const copy = nodeOf("view'", { kind: 'monitor.hex' });
  const placed = { nodes: [copy], edges: [], ids: names, frames: [], nextId: 1 };
  const left = { nodes: sheet.nodes.filter(n => n.id !== 'view'), edges };
  const { edges: wired } = copiesInPlace(left, placed, wiresOutside(sheet, ['view']), true);
  expect(wired).toEqual([wire(LAST, "view'")]);
});

it('makes a chain of the row, which waits when nothing comes in', () => {
  const { nodes, edges } = row(UPPER, { kind: 'input.list' }, 5000);
  const { definition, instance, outer } = collapsed({
    nodes: [...nodes, nodeOf('view', { kind: 'monitor.hex' })],
    edges: [...edges, wire('n5000', 'view')],
  });
  // Every node takes an item, so the chain does
  expect(definition.sheet.nodes.find(n => n.type === 'chainInput')).toMatchObject({
    valueType: 'text',
  });
  const { missingInput } = portRules(specOf);
  const sheet = { ...outer, chains: catalogueOf([definition]) };
  const asked = { output: 'o1' };
  expect(missingInput(sheet, instance.id, {}, asked)).toBeNull();
  expect(missingInput(sheet, instance.id, { source: () => false }, asked)).toBe('i1');
});

it('has a Report read the end of the row', () => {
  const { nodes, edges } = row(UPPER, { kind: 'input.number' });
  const report = { ...nodeOf('report', { kind: 'monitor.report' }), text: '${x}' } as BmUiNode;
  const sheet = {
    nodes: [report, ...nodes],
    edges: [...edges, wire(LAST, 'report', reportPortId('x'))],
  };
  const graph = project(sheet);
  const runtime = new ReportRuntime(
    () => new Promise(() => undefined),
    () => undefined,
    true
  );
  expect(runtime.project(graph, sheet, {}, '', '', 1).nodes.report).toMatchObject({
    type: 'input',
  });
});

it('tells an agent the way up from the end of the row', () => {
  const { nodes, edges } = row(UPPER);
  const sheet = {
    id: 's1',
    name: 'Sheet',
    nodes: nodes.map(n => ({ id: n.id, title: n.id })),
    wires: edges,
  };
  const found = { sheet, node: sheet.nodes[0] } as unknown as FoundNode;
  const none = { inputs: [], outputs: [] } as unknown as OpenDocument;
  const { upstream } = describeNode(found, none);
  expect(upstream).toHaveLength(1);
  expect(upstream[0].split(' → ')).toHaveLength(LONG + 1);
});
