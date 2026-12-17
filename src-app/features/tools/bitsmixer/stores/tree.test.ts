import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { i18n } from '@i18n';
import { dropOnTree } from '../features/tree-builder/tree-wire-drop';
import { rowsFromJsonRecord } from '../features/tree-builder/json-layout';
import { ITEM_SIZE, type RecordTrailer } from '@shared/tools/bitsmixer/record/record';
import { graphProjection } from '@shared/tools/bitsmixer/projection/graph';
import {
  documentSheetReader,
  nodeFromDoc,
} from '@shared/tools/bitsmixer/projection/document-sheet';
import { treeProducer } from '@shared/tools/bitsmixer/projection/tree-producer';
import {
  TREE_DEPTH_MAX,
  TREE_ROOT,
  TREE_ROWS_MAX,
  TREE_SLOTS_MAX,
  treeOutline,
  treePorts,
  treeCellProblem,
  type TreeRow,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import type { BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet, TreeNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import {
  applyHistory,
  finishTreeBytes,
  flushHistory,
  historyActionLabel,
  resetHistory,
  useHistoryStore,
} from './history';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { createManifest } from '@shared/format/bitsmixer/new-document';
import { parseManifest } from '@shared/format/bitsmixer/parse';
import { serializeManifest } from '@shared/format/bitsmixer/serialize';
import { readChains } from '@shared/format/bitsmixer/chains';
import { treeDocumentProblem, type ChainDoc } from '@shared/format/bitsmixer/schema';
import { editTreeRows, treeEditProblem, treeRemovedWires } from './tree-edits';
import { currentSheet, useSheetStore } from './sheet-store';
import { projectGraph } from '../engine/graph-glue';
import { treeDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { canConnect, dropRefusal } from './ports';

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
    wiredValue: true,
    value: '',
    valueText: '$${value} ${value}/${value}/${key}',
  },
  { id: 'e', parent: TREE_ROOT, kind: 'text', value: '', wiredValue: true, wiredName: true },
  {
    id: 'f',
    parent: TREE_ROOT,
    kind: 'text',
    value: '',
    wiredValue: true,
    name: 'hex',
    bytes: 'hex',
  },
  {
    id: 'g',
    parent: TREE_ROOT,
    kind: 'text',
    value: '',
    wiredValue: true,
    name: 'utf8',
    bytes: 'text',
  },
  {
    id: 'h',
    parent: TREE_ROOT,
    kind: 'text',
    value: '',
    wiredValue: true,
    name: 'empty',
    missing: 'null',
  },
  {
    id: 'i',
    parent: TREE_ROOT,
    kind: 'text',
    value: '',
    wiredValue: true,
    name: 'omitted',
    missing: 'omit',
  },
  { id: 'array', parent: TREE_ROOT, kind: 'array', name: 'items', perItem: true },
  { id: 'item', parent: 'array', kind: 'object' },
  { id: 'name', parent: 'item', kind: 'text', value: '', wiredValue: true, name: 'name' },
];
const absentSpec: TreeRow[] = [
  { ...root, kind: 'array' },
  { id: 'absent', parent: TREE_ROOT, kind: 'text', value: '', wiredValue: true },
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
    'd:value',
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
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const wire = { from, pickedUp: null, sockets: {} };
  for (const row of [sibling, leaf])
    expect(store().editTree(id, { action: 'wireTreeCell', row, cell: 'value' }, wire)).toEqual({
      selected: row,
    });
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
  const children = storedTree(id).rows.filter(r => r.parent === copy);
  expect(children).toHaveLength(1);
  expect(store().edges).toEqual([
    ...before,
    { from, to: { node: id, port: children[0].id + ':value' } },
  ]);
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
  const full = [
    root,
    ...Array.from(
      { length: TREE_SLOTS_MAX / 2 },
      (_, i): TreeRow => ({
        id: 'value-' + i,
        parent: TREE_ROOT,
        kind: 'null',
        wiredName: true,
        wiredValue: true,
      })
    ),
  ];
  expect(treePorts(full)).toHaveLength(TREE_SLOTS_MAX);
  expect(editTreeRows(full, { action: 'addTreeRow', parent: TREE_ROOT })?.rows).toHaveLength(
    full.length + 1
  );
  expect(
    editTreeRows(full, { action: 'addTreeRow', parent: TREE_ROOT, inputName: 'Value' })
  ).toBeUndefined();
  expect(treeCellProblem('$${ignored} ${key}${value}', 'value', true, true, true)).toBeUndefined();
  expect(treeCellProblem('あ${n}', 'value', true, false, false)).toEqual({ key: 'treeSlotWord' });
  expect(treeCellProblem('${value}', 'name', true, false, false)).toEqual({
    key: 'treeSlotUnwired',
  });
  expect(treeCellProblem('${key}', 'name', true, false, false)).toEqual({ key: 'treeSlotKey' });
  expect(treeCellProblem('あ${', 'value', true, false, false)).toEqual({
    key: 'slotUnclosed',
    position: 2,
  });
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

it('lays out JSON keys and strings with literal Tree words and no ports', () => {
  const name = '${key}';
  const value = '${value}';
  const keyToken = JSON.stringify(name);
  const valueToken = JSON.stringify(value);
  const source = new TextEncoder().encode('{' + keyToken + ':' + valueToken + '}');
  const items = new Uint8Array(2 * ITEM_SIZE);
  const io = new DataView(items.buffer);
  items[0] = 4;
  io.setUint32(2, keyToken.length + 2, true);
  io.setUint32(8, valueToken.length, true);
  io.setUint32(24, keyToken.length + 1, true);
  io.setUint32(28, keyToken.length, true);
  items[ITEM_SIZE] = 6;
  io.setUint32(ITEM_SIZE + 8, source.length, true);
  io.setUint32(ITEM_SIZE + 16, 1, true);
  const trailer: RecordTrailer = {
    version: 1,
    format: 1,
    declared: null,
    documents: 1,
    itemCount: 2,
    root: 1,
    itemsOffset: source.length,
    maxDepth: 2,
    flags: 0,
    dialect: 0,
    comments: 0,
    htmlErrors: 0,
    namesAt: 0,
    tablesAt: 0,
    tables: 0,
  };
  const rows = rowsFromJsonRecord(trailer, items, source);
  expect(rows[1]).toMatchObject({ name: '$' + name, value: '$' + value, kind: 'text' });
  expect(treePorts(rows)).toEqual([]);
});

it('drops on key and value cells, appends at the root and in empty space, and refuses a number key', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const number = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const frame = document.createElement('div');
  frame.setAttribute('data-bm-tree-node', id);
  frame.innerHTML =
    '<div data-bm-tree-rows><div data-bm-tree-row="root"></div><div data-bm-tree-row="' +
    row +
    '"><div data-wire-drop-cell="name"><textarea></textarea></div><div data-wire-drop-cell="value"></div></div></div>';
  const list = frame.firstElementChild;
  const keyCell = list?.querySelector('[data-wire-drop-cell=name]');
  const keyEditor = keyCell?.querySelector('textarea');
  const valueCell = list?.querySelector('[data-wire-drop-cell=value]');
  const rootRow = list?.firstElementChild;
  assert(list && keyCell && keyEditor && valueCell && rootRow);
  const refused = jest.fn();
  const drop = (node: string, releaseTarget: Element) =>
    dropOnTree(
      {
        from: { node, port: 'out' },
        to: null,
        pickedUp: null,
        sockets: {},
        releaseTarget,
      },
      i18n.t.bind(i18n),
      refused
    );
  expect(drop(number, keyCell)).toBe(true);
  expect(refused).toHaveBeenCalledWith(
    i18n.t('tools.bitsmixer.nodes.treeBuilder.wireKeyScalarType'),
    keyCell
  );
  expect(store().edges).toHaveLength(0);
  expect(drop(input, keyEditor)).toBe(true);
  expect(drop(number, valueCell)).toBe(true);
  expect(storedTree(id).rows[1]).toMatchObject({
    name: 'field',
    wiredName: true,
    wiredValue: true,
  });
  expect(drop(number, rootRow)).toBe(true);
  expect(drop(number, list)).toBe(true);
  expect(
    storedTree(id)
      .rows.slice(2)
      .map(row => row.name)
  ).toEqual(['Number', 'Number 2']);
  expect(store().edges.map(edge => edge.to.port)).toEqual([
    row + ':name',
    row + ':value',
    ...storedTree(id)
      .rows.slice(2)
      .map(row => row.id + ':value'),
  ]);
});

it('pairs list keys and values only where the array pairs inputs', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const array = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const outside = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  store().editTree(id, { action: 'setTreeKind', row: array, kind: 'array' });
  const object = selected(store().editTree(id, { action: 'addTreeRow', parent: array }));
  store().editTree(id, { action: 'setTreeKind', row: object, kind: 'object' });
  const member = selected(store().editTree(id, { action: 'addTreeRow', parent: object }));
  store().editTree(id, { action: 'setTreeRule', row: array, fields: { perItem: true } });
  const names = { node: store().addNode({ kind: 'input.list' }, { x: 0, y: 0 }), port: 'out' };
  const values = { node: store().addNode({ kind: 'input.list' }, { x: 0, y: 0 }), port: 'out' };
  const key = { node: id, port: member + ':name' };
  const outsideKey = { node: id, port: outside + ':name' };
  expect(canConnect(store(), names, key)).toBe(true);
  expect(canConnect(store(), names, outsideKey)).toBe(false);
  expect(dropRefusal(store(), names, outsideKey)).toEqual({ kind: 'treeKeyList' });
  expect(store().connect(names, key)).toBe(true);
  expect(store().connect(values, { node: id, port: member + ':value' })).toBe(true);
  const { template, slots } = treeProducer(storedTree(id).rows);
  expect(JSON.parse(template).outline.children[0].children[0].children[0]).toEqual({
    kind: 'text',
    nameSlot: 0,
    slot: 1,
  });
  expect([...slots.values()]).toEqual(['slot1', 'slot2']);
  const edges = store().edges;
  flushHistory();
  store().editTree(id, { action: 'setTreeRule', row: array, fields: { perItem: false } });
  flushHistory();
  expect(store().edges).toHaveLength(0);
  expect(treeRemovedWires.get(storedTree(id).rows)).toBe(2);
  expect(treePorts(storedTree(id).rows)).toHaveLength(0);
  expect(applyHistory('undo')).toBe(true);
  expect(store().edges).toEqual(edges);
});

it('changes an Object to an Array and restores its child key wire on undo', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  expect(store().connect({ node: input, port: 'out' }, { node: id, port: row + ':name' })).toBe(
    true
  );
  expect(store().connect({ node: input, port: 'out' }, { node: id, port: row + ':value' })).toBe(
    true
  );
  const before = storedTree(id).rows;
  const edges = store().edges;
  flushHistory();
  store().editTree(id, { action: 'setTreeKind', row: TREE_ROOT, kind: 'array' });
  flushHistory();
  expect(storedTree(id).rows[0].kind).toBe('array');
  expect(storedTree(id).rows[1]).toMatchObject({ wiredValue: true, wiredName: undefined });
  expect(store().edges.map(edge => edge.to.port)).toEqual([row + ':value']);
  expect(treeRemovedWires.get(storedTree(id).rows)).toBe(1);
  expect(applyHistory('undo')).toBe(true);
  expect(storedTree(id).rows).toEqual(before);
  expect(store().edges).toEqual(edges);
});

it.each([
  { wiredName: true, keyText: '${key} 2' },
  { value: '${key}' },
  { wiredValue: true, valueText: '${key}=${value}' },
])('names a child whose text needs a key before changing the Object to an Array', fields => {
  const rows: TreeRow[] = [
    root,
    { id: 'm', parent: TREE_ROOT, kind: 'text', value: '', name: 'member', ...fields },
  ];
  const edit = { action: 'setTreeKind', row: TREE_ROOT, kind: 'array' } as const;
  expect(treeEditProblem(rows, edit)).toEqual({
    key: 'kindLosesKey',
    values: { row: fields.wiredName ? 'row 1 of the root' : '$.member' },
  });
  expect(editTreeRows(rows, edit)).toBeUndefined();
});

it('explains a duplicate past the slot limit and a move into a wired container', () => {
  const rows: TreeRow[] = [
    root,
    ...Array.from(
      { length: TREE_SLOTS_MAX / 2 },
      (_, index): TreeRow => ({
        id: 'r' + index,
        parent: TREE_ROOT,
        kind: 'object',
        wiredValue: true,
        wiredName: true,
      })
    ),
  ];
  const duplicate = { action: 'duplicateTreeRow', row: 'r0' } as const;
  const move = { action: 'moveTreeRow', row: 'r1', parent: 'r0', index: 0 } as const;
  expect(treeEditProblem(rows, duplicate)?.key).toBe('limits.slots');
  expect(editTreeRows(rows, duplicate)).toBeUndefined();
  expect(treeEditProblem(rows, move)?.key).toBe('limits.wiredContainer');
  expect(editTreeRows(rows, move)).toBeUndefined();
});

it('takes a value wire only while a container is empty', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const object = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  store().editTree(id, { action: 'setTreeKind', row: object, kind: 'object' });
  const child = selected(store().editTree(id, { action: 'addTreeRow', parent: object }));
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const target = { node: id, port: object + ':value' };
  expect(canConnect(store(), from, target)).toBe(false);
  expect(store().connect(from, target)).toBe(false);
  expect(
    store().editTree(
      id,
      { action: 'wireTreeCell', row: object, cell: 'value' },
      { from, pickedUp: null, sockets: {} }
    )
  ).toBeUndefined();
  store().editTree(id, { action: 'removeTreeRow', row: child });
  expect(store().connect(from, target)).toBe(true);
  expect(store().editTree(id, { action: 'addTreeRow', parent: object })).toBeUndefined();
  expect(treeProducer(storedTree(id).rows).slots.get(target.port)).toBe('slot1');
});

it('prefers the lit socket over the released cell or blank outline', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const frame = document.createElement('div');
  frame.setAttribute('data-bm-tree-node', id);
  frame.innerHTML = '<div data-bm-tree-rows></div>';
  const list = frame.firstElementChild;
  assert(list);
  expect(
    dropOnTree(
      {
        from: { node: input, port: 'out' },
        to: { node: id, port: row + ':name' },
        pickedUp: null,
        sockets: {},
        releaseTarget: list,
      },
      i18n.t.bind(i18n),
      jest.fn()
    )
  ).toBe(true);
  expect(storedTree(id).rows).toHaveLength(2);
  expect(store().edges[0].to.port).toBe(row + ':name');
});

it('copies both incoming wires with a fresh object key and undoes the duplicate as one edit', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const from = { node: store().addNode({ kind: 'input' }, { x: 0, y: 0 }), port: 'out' };
  expect(store().connect(from, { node: id, port: row + ':name' })).toBe(true);
  expect(store().connect(from, { node: id, port: row + ':value' })).toBe(true);
  flushHistory();
  const copy = selected(store().editTree(id, { action: 'duplicateTreeRow', row }));
  flushHistory();
  expect(
    store()
      .edges.filter(edge => edge.to.port.startsWith(copy + ':'))
      .map(edge => edge.from)
  ).toEqual([from, from]);
  expect(storedTree(id).rows.find(item => item.id === copy)?.keyText).toBe('${key} 2');
  expect(applyHistory('undo')).toBe(true);
  expect(store().edges).toHaveLength(2);
  expect(storedTree(id).rows).toHaveLength(2);
});

it.each([{ wiredName: true }, { value: '${key}' }, { name: '${value}', wiredValue: true }])(
  'refuses to move a row that needs a key to an array',
  fields => {
    const rows: TreeRow[] = [
      root,
      { id: 'member', parent: TREE_ROOT, kind: 'text', name: 'member', value: '', ...fields },
      { id: 'array', parent: TREE_ROOT, kind: 'array', name: 'array' },
    ];
    expect(
      editTreeRows(rows, { action: 'moveTreeRow', row: 'member', parent: 'array', index: 0 })
    ).toBeUndefined();
  }
);

it('unwires a cell back to its literal and undoes the entire edit', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const wire = { from, pickedUp: null, sockets: { fromTwin: true as const } };
  store().editTree(id, { action: 'setTreeValue', row, fields: { value: 'literal' } });
  expect(store().editTree(id, { action: 'wireTreeCell', row, cell: 'name' }, wire)).toBeUndefined();
  expect(store().editTree(id, { action: 'wireTreeCell', row, cell: 'value' }, wire)).toEqual({
    selected: row,
  });
  store().editTree(id, { action: 'setTreeValue', row, fields: { valueText: 'user-${value}' } });
  flushHistory();
  store().editTree(id, { action: 'unwireTreeCell', row, cell: 'value' });
  flushHistory();
  expect(store().edges).toHaveLength(0);
  expect(storedTree(id).rows[1]).toMatchObject({ name: 'field', value: 'literal' });
  expect(storedTree(id).rows[1].wiredValue).toBeUndefined();
  expect(treeRemovedWires.get(storedTree(id).rows)).toBeUndefined();
  expect(applyHistory('undo')).toBe(true);
  expect(store().edges[0]).toMatchObject({ from, fromTwin: true });
  expect(storedTree(id).rows[1].valueText).toBe('user-${value}');
});

it.each(['name', 'value'] as const)(
  'keeps the first bytes rule on a %s wire and undoes it with the wire',
  cell => {
    const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
    const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
    const receiver = { node: id, port: row + ':' + cell };
    const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const other = store().addNode({ kind: 'op', op: 'encode.base64.encode' }, { x: 0, y: 0 });
    const choice = () => storedTree(id).rows[1];
    store().editTree(id, { action: 'setTreeRule', row, fields: { bytes: 'hex' } });
    flushHistory();

    expect(store().connect({ node: input, port: 'out' }, receiver)).toBe(true);
    const pending = choice().bytesPending;
    assert(pending);
    expect(pending.role).toBe(cell);
    expect(projectGraph(currentSheet()).nodes[id]).toMatchObject({
      params: { template: expect.stringContaining('"bytes":"detect"') },
    });
    const detector = treeDetectId(id, receiver.port);
    expect(projectGraph(currentSheet(), () => null).nodes[detector]).toBeUndefined();
    expect(projectGraph(currentSheet()).nodes[detector]).toMatchObject({
      op: 'text.encoding.detect',
    });
    finishTreeBytes(id, pending.token, 'text');
    expect(choice()).toMatchObject({ bytes: 'text', bytesPending: undefined });
    expect(projectGraph(currentSheet()).nodes[id]).toMatchObject({
      params: { template: expect.not.stringContaining('"bytes":"detect"') },
    });
    expect(applyHistory('undo')).toBe(true);
    expect(store().edges).toHaveLength(0);
    expect(choice()).toMatchObject({ bytes: 'hex' });
    expect(applyHistory('redo')).toBe(true);
    expect(choice()).toMatchObject({ bytes: 'text', bytesPending: undefined });

    expect(store().connect({ node: other, port: 'out' }, receiver)).toBe(true);
    const replacement = choice().bytesPending;
    assert(replacement);
    expect(replacement.token).not.toBe(pending.token);
    finishTreeBytes(id, pending.token, 'hex');
    expect(choice().bytesPending).toBe(replacement);
    finishTreeBytes(id, replacement.token, 'base64');
    expect(choice().bytes).toBe('base64');
    expect(applyHistory('undo')).toBe(true);
    expect(choice()).toMatchObject({ bytes: 'text', bytesPending: undefined });
    expect(store().edges[0].from.node).toBe(input);
  }
);

it.each(['disconnect', 'source', 'edge edit'] as const)(
  'restores a Tree literal on %s and undoes it with its wire',
  removal => {
    const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
    const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
    const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
    const to = { node: id, port: row + ':value' };
    store().editTree(id, { action: 'setTreeValue', row, fields: { value: 'before' } });
    store().editTree(id, { action: 'setTreeRule', row, fields: { bytes: 'hex' } });
    expect(store().connect(from, to)).toBe(true);
    store().editTree(id, { action: 'setTreeValue', row, fields: { valueText: 'prefix-${value}' } });
    flushHistory();

    if (removal === 'disconnect') store().disconnect(to);
    else if (removal === 'source') store().removeNode(from.node);
    else useSheetStore.setState({ edges: [] });
    flushHistory();
    expect(storedTree(id).rows[1]).toMatchObject({
      wiredValue: undefined,
      valueText: undefined,
      value: 'before',
      bytes: 'hex',
    });
    expect(store().edges).toHaveLength(0);
    expect(applyHistory('undo')).toBe(true);
    expect(store().edges).toEqual([{ from, to }]);
    expect(storedTree(id).rows[1]).toMatchObject({
      wiredValue: true,
      valueText: 'prefix-${value}',
    });
  }
);

it('repairs dangling cells when reading the document and keeps the literals and bytes rule', () => {
  const manifest = createManifest();
  const sheet = manifest.sheets[0];
  const row: TreeRow = {
    id: 'member',
    parent: TREE_ROOT,
    kind: 'text',
    name: 'before',
    value: 'literal',
    wiredName: true,
    wiredValue: true,
    keyText: '${key}',
    valueText: '${value}',
    bytes: 'hex',
    bytesPending: { role: 'value', token: 'waiting' },
  };
  sheet.nodes = [nodeToDoc(tree([root, row]))];
  const loaded = documentSheetReader(specOf)(sheet);
  const node = loaded.nodes[0];
  assert(node.kind === 'tree');
  expect(node.rows[1]).toMatchObject({
    name: 'before',
    value: 'literal',
    bytes: 'hex',
    wiredName: undefined,
    wiredValue: undefined,
    keyText: undefined,
    valueText: undefined,
    bytesPending: undefined,
  });
});

it('makes a value wire with its row in one undo step and restores all wires after layout', () => {
  const id = store().addNode({ kind: 'tree' }, { x: 0, y: 0 });
  const row = selected(store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT }));
  const from = { node: store().addNode({ kind: 'input.number' }, { x: 0, y: 0 }), port: 'out' };
  const wire = { from, pickedUp: null, sockets: {} };
  flushHistory();
  store().editTree(id, { action: 'wireTreeCell', row, cell: 'value' }, wire);
  flushHistory();
  expect(storedTree(id).rows[1]).toMatchObject({ name: 'field', kind: 'text', wiredValue: true });
  expect(store().edges[0].to).toEqual({ node: id, port: `${row}:value` });
  expect(applyHistory('undo')).toBe(true);
  expect(storedTree(id).rows[1].kind).toBe('text');
  expect(store().edges).toHaveLength(0);
  expect(applyHistory('redo')).toBe(true);
  const added = selected(
    store().editTree(id, { action: 'addTreeRow', parent: TREE_ROOT, inputName: 'field' }, wire)
  );
  expect(storedTree(id).rows.at(-1)).toMatchObject({
    id: added,
    name: 'field 2',
    kind: 'text',
    wiredValue: true,
  });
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
      kind: 'text',
      value: '',
      wiredValue: true,
      wiredName: true,
      missing: 'omit',
      nameMissing: 'fail',
    },
  ];
  expect(treeOutline(rows)[1].location).toBe('row 1 of the root');
  expect(JSON.parse(treeProducer(rows).template).outline.children[0]).toEqual({
    kind: 'text',
    missing: 'omit',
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
      ...Array.from(
        { length: TREE_SLOTS_MAX / 2 + 1 },
        (_, i): TreeRow => ({
          id: 'value-' + i,
          parent: TREE_ROOT,
          kind: 'null',
          wiredName: true,
          wiredValue: true,
        })
      ),
    ],
  ],
  ['a scalar root', [{ ...root, kind: 'text', value: '' }]],
  ['an invalid JSON number', [root, { id: 'a', parent: TREE_ROOT, kind: 'number', value: 'abc' }]],
])('keeps a Tree with %s opaque', (_name, rows) => {
  const doc = nodeToDoc(tree(rows));
  const loaded = nodeFromDoc(doc);
  expect(loaded.kind).toBe('opaque');
  expect(nodeToDoc(loaded)).toEqual(doc);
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

it('opens a Tree without an outline as opaque, preserves its wire, and projects the other nodes', () => {
  const manifest = createManifest('tree-without-outline');
  const sheet = manifest.sheets[0];
  const old = {
    type: 'tree',
    id: 'old',
    x: 0,
    y: 0,
    width: 540,
    height: 300,
    kindVersion: 1,
    treeVersion: 1,
    rows: [
      { id: 'root', parent: null, kind: 'object' },
      { id: 'row', parent: 'root', kind: 'input', name: 'value' },
    ],
  };
  sheet.nodes = [
    old,
    { type: 'numberInput', id: 'number', x: 10, y: 10, text: '7', bits: 16, signed: false },
  ];
  const wire = { from: { node: 'number', port: 'out' }, to: { node: 'old', port: 'row:value' } };
  sheet.edges = [wire];
  const parsed = parseManifest(serializeManifest(manifest));
  assert(parsed.success);
  const loaded = documentSheetReader(specOf)(parsed.manifest.sheets[0]);
  expect(loaded.nodes.map(node => node.kind)).toEqual(['opaque', 'input.number']);
  expect(loaded.edges).toEqual([wire]);
  expect(nodeToDoc(loaded.nodes[0])).toEqual(old);
  const graph = graphProjection(specOf).projectGraph(loaded, () => null);
  expect(graph.nodes.number.type).toBe('input');
  expect(graph.nodes.old).toBeUndefined();
});

it.each([
  [
    'wiredKey',
    [
      { ...root, kind: 'array' },
      { id: 'r', parent: TREE_ROOT, kind: 'null', wiredName: true },
    ],
  ],
  [
    'wiredContainer',
    [
      root,
      { id: 'r', parent: TREE_ROOT, kind: 'object', wiredValue: true },
      { id: 'child', parent: 'r', kind: 'null' },
    ],
  ],
] as const)(
  'opens a document with a %s rule violation and preserves the raw Tree',
  (problem, rows) => {
    const manifest = createManifest('tree');
    const sheet = manifest.sheets[0];
    const invalid = { ...nodeToDoc(tree([...rows])), retained: { arbitrary: 'field' } };
    const wire = {
      from: { node: 'number', port: 'out' },
      to: { node: 'tree', port: 'r:' + (problem === 'wiredKey' ? 'name' : 'value') },
    };
    sheet.nodes = [
      invalid,
      { type: 'numberInput', id: 'number', x: 10, y: 10, text: '7', bits: 16, signed: false },
    ];
    sheet.edges = [wire];
    const parsed = parseManifest(serializeManifest(manifest));
    assert(parsed.success);
    const loaded = documentSheetReader(specOf)(parsed.manifest.sheets[0]);
    expect(loaded.nodes.map(node => node.kind)).toEqual(['opaque', 'input.number']);
    expect(treeDocumentProblem(invalid)).toBe(problem);
    expect(loaded.edges).toEqual([wire]);
    expect(nodeToDoc(loaded.nodes[0])).toEqual(invalid);
    expect(graphProjection(specOf).projectGraph(loaded, () => null).nodes.number.type).toBe(
      'input'
    );
  }
);

it.each([false, true])('projects a Tree in a Chain with pending=%s', pending => {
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
          valueType: pending ? 'bytes' : 'text',
        },
        nodeToDoc(
          tree(
            pending
              ? absentSpec.map(row =>
                  row.wiredValue
                    ? { ...row, bytesPending: { role: 'value', token: 'pending-bytes' } }
                    : row
                )
              : absentSpec
          )
        ),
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
  expect(graph.wires).toContainEqual({ from: 'input.out', to: 'tree.slot1' });
  expect(graph.nodes.tree).toMatchObject({
    params: { template: (pending ? expect : expect.not).stringContaining('"bytes":"detect"') },
  });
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
      'wireTreeCell',
      'unwireTreeCell',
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
    'Wire Tree cell',
    'Unwire Tree cell',
    'Lay out from JSON',
  ]);
});
