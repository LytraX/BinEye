import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import '@i18n';
import { graphProjection } from '@shared/tools/bitsmixer/projection/graph';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { treeProducer } from '@shared/tools/bitsmixer/projection/tree-producer';
import {
  TREE_DEPTH_MAX,
  TREE_ROOT,
  TREE_ROWS_MAX,
  TREE_SLOTS_MAX,
  treeOutline,
  treePorts,
  treeTextSlots,
  type TreeRow,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import type { BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet, TreeNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { specOf } from '@/bitsmixer/engine/ops';
import {
  applyHistory,
  flushHistory,
  historyActionLabel,
  resetHistory,
  useHistoryStore,
} from './history';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { readChains } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { editTreeRows, treeRemovedWires } from './tree-edits';
import { useSheetStore } from './sheet-store';

const root: TreeRow = { id: TREE_ROOT, parent: null, kind: 'object' };
const literalSpec: TreeRow[] = [
  root,
  {
    id: 'a',
    parent: TREE_ROOT,
    kind: 'number',
    name: 'amount',
    value: '123456789012345678901.2300e-5',
  },
  { id: 'b', parent: TREE_ROOT, kind: 'bool', name: 'enabled', value: true },
  { id: 'c', parent: TREE_ROOT, kind: 'null', name: 'nil' },
  {
    id: 'd',
    parent: TREE_ROOT,
    kind: 'text',
    name: 'label',
    value: '$${literal} ${n}/${n}/${__proto__}',
  },
  { id: 'e', parent: TREE_ROOT, kind: 'input', wiredName: true },
  { id: 'f', parent: TREE_ROOT, kind: 'input', name: 'hex', bytes: 'hex' },
  { id: 'g', parent: TREE_ROOT, kind: 'input', name: 'utf8', bytes: 'text' },
  { id: 'h', parent: TREE_ROOT, kind: 'input', name: 'empty', missing: 'null' },
  { id: 'i', parent: TREE_ROOT, kind: 'input', name: 'omitted', missing: 'omit' },
  { id: 'array', parent: TREE_ROOT, kind: 'array', name: 'items', perItem: true },
  { id: 'item', parent: 'array', kind: 'object' },
  { id: 'name', parent: 'item', kind: 'input', name: 'name' },
];
const absentSpec: TreeRow[] = [
  { ...root, kind: 'array' },
  { id: 'absent', parent: TREE_ROOT, kind: 'input' },
];
const tree = (rows: TreeRow[], id = 'tree'): TreeNode => ({
  id,
  kind: 'tree',
  x: 0,
  y: 0,
  width: 540,
  height: 300,
  rows,
});
const store = useSheetStore.getState;
const storedTree = (id: string) => store().nodes.find(n => n.id === id) as TreeNode;
function selected(edit: { selected?: string } | undefined): string {
  assert(edit?.selected);
  return edit.selected;
}

beforeEach(() => {
  store().reset();
  resetHistory();
});

it('projects the same templates and slots verified by the engine graph runner', () => {
  const { graph: fixture } = JSON.parse(
    readFileSync('src-shared/ops/graphs/tree-page.json', 'utf8')
  ) as { graph: BmGraph };
  const graphNodes: BmSheet['nodes'] = [tree(literalSpec), tree(absentSpec, 'absent')];
  const inputs: Record<string, BmInputValue> = {};
  for (const [id, node] of Object.entries(fixture.nodes)) {
    if (node.type !== 'input' || !node.value) continue;
    inputs[id] = node.value;
    graphNodes.push({ id, x: 0, y: 0, kind: 'input', source: id });
  }
  graphNodes.push({
    id: 'list',
    x: 0,
    y: 0,
    kind: 'input.list',
    source: 'lines',
    itemType: 'text',
    mark: 'dot',
    group: 'none',
    as: 'automatic',
  });
  const ports = treePorts(literalSpec);
  const ends = fixture.wires?.filter(w => w.to.startsWith('tree.slot'));
  assert(ends?.length);
  const edges = ends
    .map(wire => ({
      from: { node: wire.from.split('.')[0], port: 'out' },
      to: { node: 'tree', port: ports[Number(wire.to.slice('tree.slot'.length)) - 1].id },
    }))
    .reverse();
  const { projectGraph } = graphProjection(specOf);
  const graph = projectGraph({ nodes: graphNodes, edges }, source =>
    source ? inputs[source] : null
  );
  expect(graph.nodes.tree).toEqual(fixture.nodes.tree);
  expect(graph.nodes.absent).toEqual(fixture.nodes.absent);
  expect(graph.wires?.filter(w => w.to.startsWith('tree.slot'))).toEqual(ends);
  expect(ports.map(p => p.id)).toEqual([
    'd:slot:n',
    'd:slot:__proto__',
    'e:name',
    'e:value',
    'f:value',
    'g:value',
    'h:value',
    'i:value',
    'name:value',
  ]);
});

it('edits subtrees atomically and preserves ports when sibling positions change', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const child = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const sibling = selected(
    store().editTree(id, {
      action: 'addTreeRow',
      parent: TREE_ROOT,
      after: child,
    })
  );
  store().editTree(id, { action: 'setTreeKind', row: child, kind: 'object' });
  const leaf = selected(store().editTree(id, { action: 'addTreeRow', parent: child }));
  store().editTree(id, { action: 'setTreeKind', row: sibling, kind: 'input' });
  store().editTree(id, { action: 'setTreeKind', row: leaf, kind: 'input' });
  const from = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  for (const row of [sibling, leaf]) {
    expect(store().connect({ node: from, port: 'out' }, { node: id, port: `${row}:value` })).toBe(
      true
    );
  }
  const before = store().edges;
  expect([...treeProducer(storedTree(id).rows).slots.keys()]).toEqual([
    `${leaf}:value`,
    `${sibling}:value`,
  ]);
  store().editTree(id, { action: 'moveTreeRow', row: child, parent: TREE_ROOT, index: 1 });
  expect(treeOutline(storedTree(id).rows).map(p => p.row.id)).toEqual([
    TREE_ROOT,
    sibling,
    child,
    leaf,
  ]);
  expect([...treeProducer(storedTree(id).rows).slots.keys()]).toEqual([
    `${sibling}:value`,
    `${leaf}:value`,
  ]);
  expect(store().edges).toBe(before);
  expect(
    store().editTree(id, { action: 'moveTreeRow', row: child, parent: leaf, index: 0 })
  ).toBeUndefined();
  const copy = selected(store().editTree(id, { action: 'duplicateTreeRow', row: child }));
  expect(storedTree(id).rows.filter(r => r.parent === copy)).toHaveLength(1);
  expect(store().edges).toBe(before);
  store().editTree(id, { action: 'removeTreeRow', row: copy });
  expect(storedTree(id).rows.some(r => r.parent === copy)).toBe(false);
  flushHistory();
  store().editTree(id, { action: 'setTreeKind', row: child, kind: 'null' });
  flushHistory();
  expect(storedTree(id).rows.some(r => r.id === leaf)).toBe(false);
  expect(store().edges).toHaveLength(1);
  expect(useHistoryStore.getState().undo?.name.action).toBe('setTreeKind');
  expect(applyHistory('undo')).toBe(true);
  expect(storedTree(id).rows.some(r => r.id === leaf)).toBe(true);
  expect(store().edges).toEqual(before);
});

it('refuses oversized layouts and slot edits before they enter the store', () => {
  const crowded = [
    root,
    ...Array.from(
      { length: TREE_ROWS_MAX - 1 },
      (_, i): TreeRow => ({ id: `row-${i}`, parent: TREE_ROOT, kind: 'null' })
    ),
  ];
  expect(editTreeRows(crowded, { action: 'addTreeRow', parent: TREE_ROOT })).toBeUndefined();
  const deep = [
    root,
    ...Array.from(
      { length: TREE_DEPTH_MAX - 1 },
      (_, i): TreeRow => ({ id: `row-${i}`, parent: i ? `row-${i - 1}` : TREE_ROOT, kind: 'array' })
    ),
  ];
  expect(
    editTreeRows(deep, { action: 'addTreeRow', parent: `row-${TREE_DEPTH_MAX - 2}` })
  ).toBeUndefined();
  const list = [
    root,
    { id: 'slots', parent: TREE_ROOT, kind: 'text', name: 'slots', value: '' } satisfies TreeRow,
  ];
  const value = Array.from({ length: TREE_SLOTS_MAX + 1 }, (_, i) => '${s' + i + '}').join('');
  const edit = (value: string) =>
    editTreeRows(list, { action: 'setTreeValue', row: 'slots', fields: { value } });
  expect(edit(value)).toBeUndefined();
  expect(edit('${unclosed')).toBeUndefined();
  const atLimit = edit(value.slice(0, value.lastIndexOf('$')));
  assert(atLimit);
  expect(treePorts(atLimit.rows)).toHaveLength(TREE_SLOTS_MAX);
  expect(
    editTreeRows(atLimit.rows, { action: 'addTreeRow', parent: TREE_ROOT })?.rows
  ).toHaveLength(3);
  expect(
    editTreeRows(atLimit.rows, { action: 'addTreeRow', parent: TREE_ROOT, inputName: 'Value' })
  ).toBeUndefined();
  expect(treeTextSlots('$${ignored} ${first} ${last} ${first}')).toEqual({
    names: ['first', 'last'],
  });
  expect(treeTextSlots('あ${1bad}')).toEqual({ error: 'slotName', position: 2 });
  expect(treeTextSlots('${n\n}')).toEqual({ error: 'slotName', position: 1 });
});

it('gives array children unique object names and numbers a duplicate member', () => {
  const rows: TreeRow[] = [
    { ...root, kind: 'array' },
    { id: 'a', parent: TREE_ROOT, kind: 'null' },
    { id: 'b', parent: TREE_ROOT, kind: 'null', name: 'item' },
    { id: 'c', parent: TREE_ROOT, kind: 'null', name: 'key' },
    { id: 'd', parent: TREE_ROOT, kind: 'null', name: 'key' },
    { id: 'e', parent: TREE_ROOT, kind: 'null', name: '' },
    { id: 'f', parent: TREE_ROOT, kind: 'null', name: 'key2' },
  ];
  const object = editTreeRows(rows, { action: 'setTreeKind', row: TREE_ROOT, kind: 'object' });
  assert(object);
  expect(object.rows.slice(1).map(row => row.name)).toEqual([
    'item2',
    'item',
    'key',
    'item3',
    'item4',
    'key2',
  ]);
  const duplicate = editTreeRows(object.rows, { action: 'duplicateTreeRow', row: 'c' });
  expect(duplicate?.rows.find(row => row.id === duplicate.selected)?.name).toBe('key3');
});

it('moves one renamed slot wire by place and counts wires removed by later edits', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const change = (value: string) =>
    store().editTree(id, { action: 'setTreeValue', row, fields: { value } });
  change('$${n} ${n}');
  expect(store().connect(from, { node: id, port: `${row}:slot:n` }, { fromTwin: true })).toBe(true);
  expect(change('$${n} ${nu')).toBeUndefined();
  for (const name of ['nu', 'num']) {
    change('$${n} ${' + name + '}');
    expect(store().edges).toEqual([
      { from, to: { node: id, port: `${row}:slot:${name}` }, fromTwin: true },
    ]);
    expect(treeRemovedWires.get(storedTree(id).rows)).toBeUndefined();
  }
  flushHistory();
  change('changed ${other}');
  flushHistory();
  expect(store().edges).toHaveLength(0);
  expect(treeRemovedWires.get(storedTree(id).rows)).toBe(1);
  expect(applyHistory('undo')).toBe(true);
  expect(store().edges[0].to.port).toBe(`${row}:slot:num`);
  store().editTree(id, { action: 'setTreeName', row, fields: { name: 'written' } });
  expect(treeRemovedWires.get(storedTree(id).rows)).toBeUndefined();
});

it('makes a value wire with its row in one undo step and restores all wires after layout', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const wire = { from, pickedUp: null, sockets: {} };
  flushHistory();
  store().editTree(id, { action: 'setTreeKind', row, kind: 'input' }, wire);
  flushHistory();
  expect(storedTree(id).rows[1]).toMatchObject({ name: 'field', kind: 'input' });
  expect(store().edges[0].to).toEqual({ node: id, port: `${row}:value` });
  expect(applyHistory('undo')).toBe(true);
  expect(storedTree(id).rows[1].kind).toBe('text');
  expect(store().edges).toHaveLength(0);
  expect(applyHistory('redo')).toBe(true);
  const added = selected(
    store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT, inputName: 'field' }, wire)
  );
  expect(storedTree(id).rows.at(-1)).toMatchObject({ id: added, name: 'field 2', kind: 'input' });
  flushHistory();
  const edges = store().edges;
  store().editTree(id, { action: 'layOutTree', rows: [root] });
  flushHistory();
  expect(store().edges).toHaveLength(0);
  expect(treeRemovedWires.get(storedTree(id).rows)).toBe(2);
  expect(applyHistory('undo')).toBe(true);
  expect(store().edges).toEqual(edges);
});

it('uses a member position for a wired name and projects separate missing rules', () => {
  const rows: TreeRow[] = [
    root,
    {
      id: 'name',
      parent: TREE_ROOT,
      kind: 'input',
      wiredName: true,
      missing: 'omit',
      nameMissing: 'fail',
    },
  ];
  expect(treeOutline(rows)[1].path).toBe('$[#1]');
  expect(JSON.parse(treeProducer(rows).template).root.children[0]).toEqual({
    kind: 'input',
    missing: 'omit',
    nameMissing: 'fail',
    nameSlot: 0,
    slot: 1,
  });
});

it.each<[string, TreeRow[]]>([
  [
    'a cycle',
    [root, { id: 'a', parent: 'b', kind: 'array' }, { id: 'b', parent: 'a', kind: 'object' }],
  ],
  [
    'a level past the depth limit',
    [
      root,
      ...Array.from(
        { length: TREE_DEPTH_MAX },
        (_, i): TreeRow => ({
          id: `row-${i}`,
          parent: i ? `row-${i - 1}` : TREE_ROOT,
          kind: 'array',
        })
      ),
    ],
  ],
  [
    'a slot past the port limit',
    [
      root,
      {
        id: 'a',
        parent: TREE_ROOT,
        kind: 'text',
        value: Array.from({ length: TREE_SLOTS_MAX + 1 }, (_, i) => '${s' + i + '}').join(''),
      },
    ],
  ],
  ['a scalar root', [{ ...root, kind: 'text', value: '' }]],
  ['an invalid JSON number', [root, { id: 'a', parent: TREE_ROOT, kind: 'number', value: 'abc' }]],
])('refuses to load a forged Tree with %s', (_name, rows) => {
  expect(() => nodeFromDoc(nodeToDoc(tree(rows)))).toThrow('invalid Tree rows');
});

it('round trips the versioned document node and keeps newer Tree rows opaque', () => {
  const doc = nodeToDoc(tree(literalSpec));
  const node = nodeFromDoc(JSON.parse(JSON.stringify(doc)));
  expect(nodeToDoc(node)).toEqual(doc);
  const newer = { ...doc, treeVersion: 2, extraField: true };
  const opaque = nodeFromDoc(newer);
  expect(opaque.kind).toBe('opaque');
  expect(nodeToDoc(opaque)).toEqual(newer);
});

it('projects a Chain input into the Tree slot and leaves the template internal', () => {
  const definition: ChainDoc = {
    id: 'ch-0123456789abcdef0123456789abcdef',
    defVersion: 1,
    hash: `sha256:${'0'.repeat(64)}`,
    history: [],
    card: { name: 'Pack' },
    sources: [],
    inputs: [{ port: 'i1', node: 'input' }],
    outputs: [{ port: 'o1', node: 'output' }],
    params: [],
    pair: null,
    view: { zoom: 1, pan: { x: 0, y: 0 } },
    sheet: {
      nodes: [
        {
          id: 'input',
          type: 'chainInput',
          x: 0,
          y: 0,
          port: 'i1',
          name: 'Value',
          order: 0,
          valueType: 'text',
        },
        nodeToDoc(tree(absentSpec)),
        {
          id: 'output',
          type: 'chainOutput',
          x: 0,
          y: 0,
          port: 'o1',
          name: 'Record',
          order: 0,
          valueType: 'record',
        },
      ],
      edges: [
        { from: { node: 'input', port: 'out' }, to: { node: 'tree', port: 'absent:value' } },
        { from: { node: 'tree', port: 'out' }, to: { node: 'output', port: 'in' } },
      ],
    },
  };
  const graph = projectDefinition(definition, readChains([]), specOf);
  expect(graph.wires).toEqual([{ from: 'input.out', to: 'tree.slot1' }]);
  expect(graph.outputs).toEqual([{ port: 'o1', from: 'tree.out', valueType: 'record' }]);
  expect(graph.params).toEqual([]);
});

it('names each Tree history action', () => {
  expect(
    [
      'addTreeRow',
      'duplicateTreeRow',
      'moveTreeRow',
      'removeTreeRow',
      'setTreeKind',
      'setTreeName',
      'setTreeValue',
      'setTreeRule',
      'layOutTree',
    ].map(action => historyActionLabel({ action }))
  ).toEqual([
    'Add row',
    'Duplicate row',
    'Move row',
    'Remove row',
    'Set row kind',
    'Set row name',
    'Set row value',
    'Set row rule',
    'Lay out from JSON',
  ]);
});
