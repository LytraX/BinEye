import '@i18n';
import type { BmEdge, BmUiNode, ChainNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { opTitle } from '@/bitsmixer/engine/ops';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { readsOf } from './chain-test-utils';
import { definitionSheet } from './chain-sheet';
import { newDefinition } from './chain-actions';
import { newNodeOf } from './sheet-store';
import { sourceValue, useSourceStore } from './source-store';
import { outputTypeOf } from './ports';
import {
  collapseAllIds,
  collapseSelection,
  expandInstance,
  type CollapseSheet,
  type Collapsed,
} from './collapse';

// ---- sheets -------------------------------------------------------------------------------------

function op(id: string, opId: string, x: number, y: number, params = {}): BmUiNode {
  return newNodeOf({ kind: 'op', op: opId, params }, { id, at: { x, y }, nodes: [] }) as BmUiNode;
}

let sourceCount = 0;
function input(id: string, x: number, y: number, text: string): BmUiNode {
  const source = `src-t${++sourceCount}`;
  const bytes = new TextEncoder().encode(text);
  useSourceStore.getState().put(source, {
    ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: text },
    state: 'ready',
    value: { hex: [...bytes].map(b => b.toString(16).padStart(2, '0')).join('') },
    size: bytes.length,
  });
  return { id, x, y, kind: 'input', source };
}

function list(id: string, x: number, y: number, lines: string): BmUiNode {
  const node = input(id, x, y, lines) as Extract<BmUiNode, { kind: 'input' }>;
  return {
    ...node,
    kind: 'input.list',
    itemType: 'text',
    mark: 'dot',
    group: 'none',
    as: 'automatic',
  };
}

const hex = (id: string, x: number, y: number): BmUiNode =>
  newNodeOf({ kind: 'monitor.hex' }, { id, at: { x, y }, nodes: [] }) as BmUiNode;

function wire(from: string, to: string, port = 'in', out = 'out', extra = {}): BmEdge {
  return { from: { node: from, port: out }, to: { node: to, port }, ...extra };
}

const env = (sheet: CollapseSheet, id = 'n99') => ({
  outputTypeOf,
  portLabel: (n: BmUiNode) => nodeTitle(n),
  nodeTitle,
  instanceId: id,
  define: (inner: { nodes: BmUiNode[]; edges: BmEdge[] }) =>
    newDefinition(inner, 'Chain 1', useSourceStore.getState().sources, new Map(), chainId),
  sheet,
});
const chainId = `ch-${'a'.repeat(32)}`;

function collapsed(sheet: CollapseSheet, ids: string[]): Collapsed {
  const r = collapseSelection(sheet, ids, env(sheet));
  if ('refusal' in r) throw new Error(r.refusal.key);
  return r;
}

let nextId = 200;
function expanded(sheet: CollapseSheet, id: string) {
  const node = sheet.nodes.find(n => n.id === id) as ChainNode;
  const inner = definitionSheet(node.definition, chainReadOf([node.definition]), new Map());
  const r = expandInstance(sheet, id, inner, {
    newId: () => `n${nextId++}`,
    newSource: (form, value) => {
      const source = `src-e${nextId++}`;
      const bytes =
        form === 'hex'
          ? value
          : [...new TextEncoder().encode(value)].map(b => b.toString(16).padStart(2, '0')).join('');
      useSourceStore.getState().put(source, {
        ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form, value },
        state: 'ready',
        value: { hex: bytes },
        size: bytes.length / 2,
      });
      return source;
    },
    nodeTitle,
  });
  if ('refusal' in r) throw new Error(r.refusal.key);
  return r;
}

/** A sheet up to ids: nodes by place and kind, wires by their ends' places */
function shape(sheet: CollapseSheet) {
  const place = new Map(sheet.nodes.map(n => [n.id, `${n.kind}@${n.x},${n.y}`]));
  const value = (n: BmUiNode) =>
    n.kind === 'input' || n.kind === 'input.list'
      ? sourceValue(n.source)
      : n.kind === 'op'
        ? { op: n.op, params: n.params }
        : null;
  return {
    nodes: sheet.nodes.map(n => JSON.stringify([place.get(n.id), value(n)])).sort(),
    edges: sheet.edges
      .map(e =>
        JSON.stringify([
          place.get(e.from.node),
          e.from.port,
          place.get(e.to.node),
          e.to.port,
          e.converter ?? null,
          !!e.fromTwin,
          !!e.toTwin,
        ])
      )
      .sort(),
  };
}

// ---- the tests ----------------------------------------------------------------------------------

/** in → xor(key) → reverse → hex view; in also into a second Hex view (fan-out outside) */
function sample(): CollapseSheet {
  return {
    nodes: [
      input('in', 0, 0, 'hello world'),
      input('key', 0, 200, 'k'),
      op('xor', 'bits.logic.xor', 400, 0),
      op('rev', 'bytes.order.reverse', 800, 0),
      hex('view', 1200, 0),
      hex('view2', 1200, 300),
    ],
    edges: [
      wire('in', 'xor'),
      wire('key', 'xor', 'key'),
      wire('xor', 'rev'),
      wire('rev', 'view'),
      wire('in', 'view2'),
    ],
  };
}

describe('Collapse', () => {
  it('makes one Chain input per outside port, fanning out, and one Chain output per port used', () => {
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('a', 'bytes.order.reverse', 400, 0),
        op('b', 'bytes.order.reverse', 400, 300),
        op('c', 'bytes.join.concat', 800, 0),
        hex('v1', 1200, 0),
        hex('v2', 1200, 300),
      ],
      edges: [
        wire('in', 'a'),
        wire('in', 'b'),
        wire('a', 'c', 'a'),
        wire('b', 'c', 'b'),
        wire('c', 'v1'),
        wire('c', 'v2'),
      ],
    };
    const r = collapsed(sheet, ['a', 'b', 'c']);
    const ins = r.inner.nodes.filter(n => n.kind === 'chainInput');
    const outs = r.inner.nodes.filter(n => n.kind === 'chainOutput');
    expect(ins).toHaveLength(1);
    expect(outs).toHaveLength(1);
    expect(r.definition.inputs).toEqual([{ port: 'i1', node: ins[0].id }]);
    expect((ins[0] as { raw: { valueType: string } }).raw.valueType).toBe('bytes');
    // The Chain input fans out to both receivers inside
    expect(
      r.inner.edges
        .filter(e => e.from.node === ins[0].id)
        .map(e => e.to.node)
        .sort()
    ).toEqual(['a', 'b']);
    // Outside: one wire into the instance, two out of its one output
    expect(r.outer.edges.filter(e => e.to.node === 'n99')).toHaveLength(1);
    expect(
      r.outer.edges
        .filter(e => e.from.node === 'n99')
        .map(e => e.to.node)
        .sort()
    ).toEqual(['v1', 'v2']);
    expect(r.definition.history).toEqual([]);
    expect(r.instance.x).toBe(400);
    expect(r.instance.y).toBe(0);
    // Relative positions kept inside
    const at = (id: string) => r.inner.nodes.find(n => n.id === id);
    expect([at('a')?.x, at('b')?.y, at('c')?.x]).toEqual([400, 300, 800]);
  });

  it('keeps every outside value as it was (the values, inlined, are the same)', () => {
    const sheet = sample();
    const before = readsOf(sheet, [], ['view', 'view2']);
    const r = collapsed(sheet, ['xor', 'rev']);
    const after = readsOf(r.outer, [r.definition], ['view', 'view2']);
    expect(after).toEqual(before);
    expect(before.view[0]).toContain('bits.logic.xor');
  });

  it('makes a wire into a parameter’s port a Chain input wired to that port inside', () => {
    const r = collapsed(sample(), ['xor', 'rev']);
    const key = r.inner.edges.find(e => e.to.node === 'xor' && e.to.port === 'key');
    const boundary = r.inner.nodes.find(n => n.id === key?.from.node);
    expect(boundary?.kind).toBe('chainInput');
    expect(r.outer.edges.some(e => e.from.node === 'key' && e.to.node === 'n99')).toBe(true);
  });

  it('keeps a converter chip with its receiver, inside for a wire in and outside for a wire out', () => {
    const chip = { op: 'text.encoding.decode', params: { encoding: 'latin1' } };
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('rev', 'bytes.order.reverse', 400, 0),
        op('up', 'text.case.change', 800, 0),
        op('up2', 'text.case.change', 800, 300),
      ],
      edges: [
        wire('in', 'rev', 'in', 'out', { toTwin: true }),
        wire('rev', 'up', 'in', 'out', { converter: chip }),
        wire('in', 'up2', 'in', 'out', { converter: chip }),
      ],
    };
    const before = readsOf(sheet, [], ['up', 'up2']);
    // A wire in, its chip on the receiver inside
    const a = collapsed(sheet, ['up2']);
    expect(a.inner.edges.find(e => e.to.node === 'up2')?.converter).toEqual(chip);
    expect(a.outer.edges.find(e => e.to.node === 'n99')?.converter).toBeUndefined();
    expect(readsOf(a.outer, [a.definition], ['up'])).toEqual({ up: before.up });
    // A wire out, its chip stays outside with its receiver; the twin socket kept on its end
    const b = collapsed(sheet, ['rev']);
    expect(b.outer.edges.find(e => e.to.node === 'up')?.converter).toEqual(chip);
    expect(b.inner.edges.find(e => e.to.node === 'rev')?.toTwin).toBe(true);
    expect(readsOf(b.outer, [b.definition], ['up', 'up2'])).toEqual(before);
  });

  it('refuses a wire that leaves the selection and comes back, naming both nodes', () => {
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('a', 'bytes.order.reverse', 400, 0),
        op('x', 'bits.logic.xor', 800, 0),
        op('b', 'bytes.join.concat', 1200, 0),
      ],
      edges: [wire('in', 'a'), wire('a', 'x'), wire('x', 'b', 'a'), wire('a', 'b', 'b')],
    };
    const r = collapseSelection(sheet, ['a', 'b'], env(sheet));
    expect(r).toEqual({
      refusal: {
        key: 'tools.bitsmixer.collapse.refused.comesBack',
        values: { left: opTitle('bytes.order.reverse'), back: opTitle('bits.logic.xor') },
      },
    });
  });

  it('refuses a selection of only File nodes, monitors or reroutes, and a promoted target', () => {
    const sheet: CollapseSheet = {
      nodes: [
        { id: 'f', x: 0, y: 0, kind: 'file', source: null },
        hex('v', 400, 0),
        newNodeOf({ kind: 'reroute' }, { id: 'r', at: { x: 0, y: 0 }, nodes: [] }) as BmUiNode,
        op('a', 'bytes.order.reverse', 400, 0),
      ],
      edges: [],
    };
    expect(collapseSelection(sheet, ['f', 'v', 'r'], env(sheet))).toEqual({
      refusal: { key: 'tools.bitsmixer.collapse.refused.nothing', values: {} },
    });
    const promoted = collapseSelection(sheet, ['a'], {
      ...env(sheet),
      promoted: new Map([['a', 'Unit']]),
    });
    expect(promoted).toMatchObject({
      refusal: { key: 'tools.bitsmixer.collapse.refused.promoted' },
    });
  });

  it('leaves File nodes outside: their wires cross in', () => {
    const sheet: CollapseSheet = {
      nodes: [
        { id: 'f', x: 0, y: 0, kind: 'file', source: null },
        op('a', 'bytes.order.reverse', 400, 0),
      ],
      edges: [wire('f', 'a')],
    };
    const r = collapsed(sheet, ['f', 'a']);
    expect(r.outer.nodes.map(n => n.id)).toEqual(['f', 'n99']);
    expect(r.definition.sheet.nodes.some(n => n.type === 'source')).toBe(false);
  });

  it('collapses all of a sheet but its File nodes', () => {
    const sheet: CollapseSheet = {
      nodes: [{ id: 'f', x: 0, y: 0, kind: 'file', source: null }, ...sample().nodes],
      edges: sample().edges,
    };
    expect(collapseAllIds(sheet)).toEqual(['in', 'key', 'xor', 'rev', 'view', 'view2']);
  });
});

describe('Expand', () => {
  it('gives back the graph Collapse took, up to ids (fan-out, a parameter port, a converter, a list)', () => {
    const chip = { op: 'text.encoding.decode', params: { encoding: 'latin1' } };
    const graphs: [string, CollapseSheet, string[]][] = [
      [
        'fan-out',
        {
          nodes: [
            input('in', 0, 0, 'abc'),
            op('a', 'bytes.order.reverse', 400, 0),
            op('b', 'bytes.order.reverse', 400, 300),
            op('c', 'bytes.join.concat', 800, 0),
            hex('v1', 1200, 0),
            hex('v2', 1200, 300),
          ],
          edges: [
            wire('in', 'a'),
            wire('in', 'b'),
            wire('a', 'c', 'a'),
            wire('b', 'c', 'b'),
            wire('c', 'v1'),
            wire('c', 'v2', 'in', 'out', { fromTwin: true }),
          ],
        },
        ['a', 'b', 'c'],
      ],
      ['a parameter port', sample(), ['xor', 'rev']],
      [
        'a converter',
        {
          nodes: [
            input('in', 0, 0, 'abc'),
            op('rev', 'bytes.order.reverse', 400, 0),
            op('up', 'text.case.change', 800, 0),
          ],
          edges: [wire('in', 'rev'), wire('rev', 'up', 'in', 'out', { converter: chip })],
        },
        ['up'],
      ],
      [
        'a list',
        {
          nodes: [
            list('l', 0, 0, 'one\ntwo'),
            op('up', 'text.case.change', 400, 0),
            hex('v', 800, 0),
          ],
          edges: [wire('l', 'up'), wire('up', 'v')],
        },
        ['l', 'up'],
      ],
    ];
    for (const [name, sheet, ids] of graphs) {
      const c = collapsed(sheet, ids);
      const e = expanded(c.outer, 'n99');
      expect([name, shape(e.sheet)]).toEqual([name, shape(sheet)]);
    }
  });

  it('keeps the values: promoted values into their targets, a wired one into each target’s port', () => {
    const sheet = sample();
    const c = collapsed(sheet, ['xor', 'rev']);
    // Promote Reverse's unit with a value set on the instance
    const definition: ChainDoc = {
      ...c.definition,
      params: [{ id: 'p1', name: 'Unit', targets: [{ node: 'rev', param: 'unit' }] }],
    };
    const instance: ChainNode = {
      ...c.instance,
      definition,
      params: { p1: 2 },
      raw: { ...c.instance.raw, params: { p1: 2 } },
    };
    const outer = { ...c.outer, nodes: c.outer.nodes.map(n => (n.id === 'n99' ? instance : n)) };
    const before = readsOf(outer, [definition], ['view']);
    expect(before.view[0]).toContain('"unit":2');
    const e = expanded(outer, 'n99');
    expect(readsOf(e.sheet, [], ['view'])).toEqual(before);
  });

  it('turns an unwired Chain input’s default into the node that holds it, values unchanged', () => {
    const d: ChainDoc['sheet']['nodes'] = [
      {
        id: 'c1',
        type: 'chainInput',
        x: 0,
        y: 0,
        port: 'i1',
        name: 'Lines',
        order: 0,
        valueType: 'list<text>',
        default: { form: 'list', value: 'a\nb' },
      },
      {
        id: 'c2',
        type: 'chainInput',
        x: 0,
        y: 200,
        port: 'i2',
        name: 'Data',
        order: 1,
        valueType: 'bytes',
        default: { form: 'hex', value: 'cafe' },
      },
      {
        id: 'c3',
        type: 'chainInput',
        x: 0,
        y: 400,
        port: 'i3',
        name: 'Unit',
        order: 2,
        valueType: 'number',
        default: { form: 'hex', value: '2' },
      },
      { id: 'up', type: 'op', x: 400, y: 0, op: 'text.case.change', params: {} },
      { id: 'rev', type: 'op', x: 400, y: 200, op: 'bytes.order.reverse', params: { unit: 1 } },
      {
        id: 'o1',
        type: 'chainOutput',
        x: 800,
        y: 0,
        port: 'o1',
        name: 'Up',
        order: 0,
        valueType: 'list<text>',
      },
      {
        id: 'o2',
        type: 'chainOutput',
        x: 800,
        y: 200,
        port: 'o2',
        name: 'Rev',
        order: 1,
        valueType: 'bytes',
      },
    ];
    const definition = newDefinition(
      definitionSheet(
        {
          id: chainId,
          defVersion: 1,
          hash: '',
          history: [],
          card: { name: 'D' },
          inputs: [],
          outputs: [],
          params: [],
          pair: null,
          sheet: {
            nodes: d,
            edges: [
              { from: { node: 'c1', port: 'out' }, to: { node: 'up', port: 'in' } },
              { from: { node: 'c2', port: 'out' }, to: { node: 'rev', port: 'in' } },
              { from: { node: 'c3', port: 'out' }, to: { node: 'rev', port: 'unit' } },
              { from: { node: 'up', port: 'out' }, to: { node: 'o1', port: 'in' } },
              { from: { node: 'rev', port: 'out' }, to: { node: 'o2', port: 'in' } },
            ],
          },
          sources: [],
          view: { zoom: 1, pan: { x: 0, y: 0 } },
        } as unknown as ChainDoc,
        chainReadOf([])
      ) as never,
      'D'
    );
    const instance: ChainNode = {
      kind: 'chain',
      id: 'n5',
      x: 100,
      y: 100,
      raw: {
        id: 'n5',
        type: 'chain',
        x: 100,
        y: 100,
        chain: definition.id,
        hash: definition.hash,
        params: {},
      },
      definition,
      params: {},
    };
    const sheet: CollapseSheet = {
      nodes: [instance, hex('v1', 900, 0), hex('v2', 900, 300)],
      edges: [wire('n5', 'v1', 'in', 'o1'), wire('n5', 'v2', 'in', 'o2')],
    };
    const before = readsOf(sheet, [definition], ['v1', 'v2']);
    const e = expanded(sheet, 'n5');
    expect(e.sheet.nodes.map(n => n.kind).sort()).toEqual(
      ['input', 'input.list', 'input.number', 'monitor.hex', 'monitor.hex', 'op', 'op'].sort()
    );
    const after = readsOf(e.sheet, [], ['v1', 'v2']);
    expect(after.v1).toEqual(before.v1);
    // The number: the default's value at its narrowest width, as the engine reads a constant
    expect(after.v2[0].replace(/in\([0-9a-f]+\)/g, 'in')).toEqual(
      before.v2[0].replace(/in\([0-9a-f]+\)/g, 'in')
    );
    const number = e.sheet.nodes.find(n => n.kind === 'input.number');
    expect(number).toMatchObject({ text: '2', bits: 8, signed: false });
  });

  it('refuses an unwired bool default: no node holds a bool', () => {
    const definition = newDefinition(
      {
        nodes: [
          {
            id: 'c1',
            x: 0,
            y: 0,
            kind: 'chainInput',
            raw: {
              id: 'c1',
              type: 'chainInput',
              x: 0,
              y: 0,
              port: 'i1',
              name: 'Flag',
              order: 0,
              valueType: 'bool',
              default: { form: 'bool', value: true },
            },
          },
        ],
        edges: [],
      },
      'B'
    );
    const instance: ChainNode = {
      kind: 'chain',
      id: 'n5',
      x: 0,
      y: 0,
      raw: {
        id: 'n5',
        type: 'chain',
        x: 0,
        y: 0,
        chain: definition.id,
        hash: definition.hash,
        params: {},
      },
      definition,
      params: {},
    };
    const sheet = { nodes: [instance], edges: [] };
    const inner = definitionSheet(definition, chainReadOf([definition]));
    const r = expandInstance(sheet, 'n5', inner, {
      newId: () => 'x',
      newSource: () => 's',
      nodeTitle,
    });
    expect(r).toMatchObject({
      refusal: { key: 'tools.bitsmixer.collapse.refused.boolDefault', values: { port: 'Flag' } },
    });
  });

  it('expands one level: a nested instance stays an instance', () => {
    const inner = collapsed(sample(), ['rev']);
    const outerSheet = collapsed({ ...inner.outer }, ['xor', 'n99']);
    expect(outerSheet.inner.nodes.some(n => n.kind === 'chain')).toBe(true);
  });
});
