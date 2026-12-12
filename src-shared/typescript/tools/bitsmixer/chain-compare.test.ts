/** @jest-environment node */
import { canonicalChainFields, hashChain } from '../../format/bitsmixer/chains';
import type { ChainDoc } from '../../format/bitsmixer/schema';
import { compareVersions, diffIsEmpty, instanceLosses, promotedDefault } from './chain-compare';

const ID = `ch-${'1'.repeat(32)}`;
const xy = { x: 0, y: 0 };
const wire = (from: string, to: string, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});
type Nodes = ChainDoc['sheet']['nodes'];

const port = (id: string, side: 'in' | 'out', p: string, name: string, valueType = 'bytes') => ({
  id,
  ...xy,
  type: side === 'in' ? ('chainInput' as const) : ('chainOutput' as const),
  port: p,
  name,
  order: 0,
  valueType,
});
const op = (id: string, opId: string, params: Record<string, unknown> = {}) => ({
  id,
  ...xy,
  type: 'op' as const,
  op: opId,
  params,
});

function base(): ChainDoc {
  const d = {
    id: ID,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Strip and decode' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [
      { port: 'o1', node: 'c2' },
      { port: 'o2', node: 'c3' },
    ],
    params: [{ id: 'p1', name: 'Key', targets: [{ node: 'x', param: 'key' }] }],
    pair: null,
    sheet: {
      nodes: [
        port('c1', 'in', 'i1', 'PEM', 'text'),
        op('a', 'text.trim.whitespace'),
        op('b', 'encode.base64.decode'),
        op('x', 'bytes.xor.xor', { key: { hex: '5a' } }),
        op('r', 'bytes.order.reverse'),
        port('c2', 'out', 'o1', 'DER'),
        port('c3', 'out', 'o2', 'Masked'),
      ] as Nodes,
      edges: [
        wire('c1', 'a'),
        wire('a', 'b'),
        wire('b', 'x'),
        wire('x', 'r'),
        wire('r', 'c2'),
        wire('x', 'c3'),
      ],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as unknown as ChainDoc;
  return { ...d, hash: hashChain(d) };
}

const withNodes = (d: ChainDoc, fn: (n: Nodes) => Nodes, edges = d.sheet.edges): ChainDoc => {
  const next = { ...d, sheet: { ...d.sheet, nodes: fn(d.sheet.nodes), edges } };
  return { ...next, hash: hashChain(next) };
};

describe('two versions compared', () => {
  it('the same version, or one only moved, has nothing to show', () => {
    const d = base();
    expect(diffIsEmpty(compareVersions(d, d))).toBe(true);
    const moved = withNodes(d, n => n.map(x => (x.id === 'b' ? { ...x, x: 400, y: 90 } : x)));
    expect(diffIsEmpty(compareVersions(d, moved))).toBe(true);
  });

  it('ports added, removed, renamed and retyped, matched by id', () => {
    const d = base();
    const s = withNodes(
      d,
      n =>
        [
          ...n
            .filter(x => x.id !== 'c3')
            .map(x =>
              x.id === 'c1'
                ? { ...x, name: 'Key text', valueType: 'bytes' }
                : x.id === 'c2'
                  ? { ...x, name: 'Bytes' }
                  : x
            ),
          port('c4', 'in', 'i2', 'Salt'),
        ] as Nodes,
      [...d.sheet.edges.filter(e => e.to.node !== 'c3')]
    );
    const r = compareVersions(d, {
      ...s,
      inputs: [...s.inputs, { port: 'i2', node: 'c4' }],
      outputs: [{ port: 'o1', node: 'c2' }],
    });
    expect(r.ports.added).toMatchObject([{ port: 'i2', name: 'Salt', type: 'bytes' }]);
    expect(r.ports.removed).toMatchObject([{ port: 'o2', name: 'Masked', type: 'bytes' }]);
    expect(r.ports.renamed).toEqual([
      { port: 'i1', from: 'PEM', to: 'Key text' },
      { port: 'o1', from: 'DER', to: 'Bytes' },
    ]);
    expect(r.ports.retyped).toEqual([{ port: 'i1', name: 'Key text', from: 'text', to: 'bytes' }]);
    expect([...r.removedPorts]).toEqual(['o2']);
  });

  it('parameters added, removed, and a default changed', () => {
    const d = base();
    expect(promotedDefault(d, 'p1')).toEqual({ hex: '5a' });
    const keyChanged = withNodes(d, n =>
      n.map(x => (x.id === 'x' ? { ...x, params: { key: { hex: 'ff' } } } : x))
    );
    const r = compareVersions(d, keyChanged);
    expect(r.params.defaultChanged).toEqual([
      { id: 'p1', name: 'Key', from: { hex: '5a' }, to: { hex: 'ff' } },
    ]);
    // The key's node changed too: the default lives inside
    expect(r.inside).toEqual({ changed: 1, added: 0, removed: 0 });

    const other = {
      ...d,
      params: [{ id: 'p2', name: 'Unit', targets: [{ node: 'r', param: 'unit' }] }],
    };
    const r2 = compareVersions(d, other);
    expect(r2.params.added).toEqual([{ id: 'p2', name: 'Unit' }]);
    expect(r2.params.removed).toEqual([{ id: 'p1', name: 'Key' }]);
    expect(r2.removedPorts).toEqual(new Set(['p1']));
  });

  it('inside: "4 nodes changed, 1 added", a wire counted at the node it goes into', () => {
    const d = base();
    const s = withNodes(
      d,
      n =>
        [
          ...n.map(x =>
            x.id === 'a' || x.id === 'b' || x.id === 'r' ? { ...x, params: { changed: true } } : x
          ),
          op('z', 'bytes.order.reverse'),
        ] as Nodes,
      // x reads from a now: x changed by its wire
      d.sheet.edges.map(e => (e.to.node === 'x' ? wire('a', 'x') : e))
    );
    expect(compareVersions(d, s).inside).toEqual({ changed: 4, added: 1, removed: 0 });
    expect(compareVersions(s, d).inside).toEqual({ changed: 4, added: 0, removed: 1 });
  });

  it('chains inside: another version, one added, one gone', () => {
    const inner = (node: string, hash: string) => ({
      id: node,
      ...xy,
      type: 'chain' as const,
      chain: `ch-${'9'.repeat(32)}`,
      hash,
      params: {},
    });
    const h1 = `sha256:${'1'.repeat(64)}`;
    const h2 = `sha256:${'2'.repeat(64)}`;
    const d = withNodes(base(), n => [...n, inner('n7', h1), inner('n8', h1)] as Nodes);
    const s = withNodes(base(), n => [...n, inner('n7', h2), inner('n9', h1)] as Nodes);
    const r = compareVersions(d, s);
    expect(r.chains).toEqual([
      {
        node: 'n7',
        change: 'changed',
        here: { id: `ch-${'9'.repeat(32)}`, hash: h1 },
        source: { id: `ch-${'9'.repeat(32)}`, hash: h2 },
      },
      { node: 'n9', change: 'added', source: { id: `ch-${'9'.repeat(32)}`, hash: h1 } },
      { node: 'n8', change: 'removed', here: { id: `ch-${'9'.repeat(32)}`, hash: h1 } },
    ]);
  });
});

describe('what the instances being updated lose', () => {
  const sheets = [
    {
      place: 'Sheet 1',
      nodes: [{ id: 'n5', params: { p1: 'aa', p2: 'kept' } }, { id: 'hv' }, { id: 'n6' }],
      edges: [
        { from: { node: 'n5', port: 'o2' }, to: { node: 'hv', port: 'in' } },
        { from: { node: 'n5', port: 'o1' }, to: { node: 'tv', port: 'in' } },
        { from: { node: 'n6', port: 'o2' }, to: { node: 'hv2', port: 'in' } },
        { from: { node: 'k', port: 'out' }, to: { node: 'n5', port: 'p1' } },
      ],
    },
    {
      place: 'Sheet 2',
      nodes: [{ id: 'n5', params: {} }],
      edges: [{ from: { node: 'n5', port: 'o2' }, to: { node: 'hv', port: 'in' } }],
    },
  ];

  it('only the wires on removed ports of the instances updated, and their values', () => {
    const one = instanceLosses(sheets, (k, n) => k === 0 && n === 'n5', new Set(['o2', 'p1']));
    expect(one.wires.map(w => [w.place, w.wire.to.node, w.wire.from.port])).toEqual([
      ['Sheet 1', 'hv', 'o2'],
      ['Sheet 1', 'n5', 'out'],
    ]);
    expect(one.values).toEqual([{ place: 'Sheet 1', instance: 'n5', param: 'p1', value: 'aa' }]);
    const all = instanceLosses(sheets, (_k, n) => n === 'n5' || n === 'n6', new Set(['o2']));
    expect(all.wires.map(w => `${w.place} ${w.wire.to.node}`)).toEqual([
      'Sheet 1 hv',
      'Sheet 1 hv2',
      'Sheet 2 hv',
    ]);
    expect(instanceLosses(sheets, () => true, new Set())).toEqual({ wires: [], values: [] });
  });
});

describe('the fields used to identify a version', () => {
  const d = base();
  const node = (id: string, patch: object) =>
    withNodes(d, nodes => nodes.map(n => (n.id === id ? { ...n, ...patch } : n)));
  const rewired = (
    fn: (e: ChainDoc['sheet']['edges'][number]) => ChainDoc['sheet']['edges'][number]
  ) => withNodes(d, n => n, d.sheet.edges.map(fn));
  type Field = keyof ReturnType<typeof canonicalChainFields>;
  type Section = (diff: ReturnType<typeof compareVersions>) => unknown;
  /** Each field the hash covers, changed alone, and the section of the diff that shows it */
  const table: Record<Field, [string, ChainDoc, Section][]> = {
    nodes: [
      [
        'a node added',
        withNodes(d, n => [...n, op('z', 'bytes.order.reverse')]),
        r => r.inside.added,
      ],
      ['a node removed', withNodes(d, n => n.filter(x => x.id !== 'r')), r => r.inside.removed],
      ['a node’s type', node('a', { type: 'monitor', monitorType: 'hex' }), r => r.inside.changed],
      ['an op', node('a', { op: 'text.trim.start' }), r => r.inside.changed],
      ['an op’s settings', node('r', { params: { unit: 2 } }), r => r.inside.changed],
      ['an input’s type', node('c1', { valueType: 'bytes' }), r => r.ports.retyped.length],
      [
        'an input’s default',
        node('c1', { default: { form: 'text', value: 'hello' } }),
        r => r.ports.settings.length,
      ],
      [
        'an input’s test',
        node('c1', { test: { form: 'text', value: 'test' } }),
        r => r.ports.settings.length,
      ],
      ['an output’s port', node('c3', { port: 'o9' }), r => r.ports.added.length],
    ],
    wires: [
      [
        'a wire into an op',
        rewired(e => (e.to.node === 'r' ? wire('b', 'r') : e)),
        r => r.inside.changed,
      ],
      [
        'a wire into an output',
        rewired(e => (e.to.node === 'c2' ? wire('x', 'c2') : e)),
        r => r.outputWires.length,
      ],
      [
        'a converter',
        {
          ...withNodes(
            d,
            n => n,
            d.sheet.edges.filter(e => e.to.node !== 'a')
          ),
          sheet: {
            ...d.sheet,
            edges: d.sheet.edges.filter(e => e.to.node !== 'a'),
            convertedEdges: [
              {
                ...wire('c1', 'a'),
                converter: { op: 'text.encode', opVersion: 1, params: { encoding: 'utf-16le' } },
              },
            ],
          },
        } as ChainDoc,
        r => r.inside.changed,
      ],
    ],
    inputs: [
      [
        'an input’s node',
        { ...d, inputs: [{ port: 'i1', node: 'alternate' }] },
        r => r.ports.interfaceChanged,
      ],
    ],
    outputs: [
      [
        'an output’s node',
        { ...d, outputs: [{ port: 'o1', node: 'c3' }, d.outputs[1]] },
        r => r.ports.interfaceChanged,
      ],
    ],
    params: [
      [
        'a parameter added',
        {
          ...d,
          params: [
            ...d.params,
            { id: 'p2', name: 'Unit', targets: [{ node: 'r', param: 'unit' }] },
          ],
        },
        r => r.params.added.length,
      ],
      ['a parameter removed', { ...d, params: [] }, r => r.params.removed.length],
      [
        'a parameter retargeted',
        { ...d, params: [{ ...d.params[0], targets: [{ node: 'b', param: 'key' }] }] },
        r => r.params.targetsChanged.length,
      ],
      [
        'a parameter’s extra target',
        {
          ...d,
          params: [
            { ...d.params[0], targets: [...d.params[0].targets, { node: 'b', param: 'key' }] },
          ],
        },
        r => r.params.targetsChanged.length,
      ],
    ],
    pair: [
      ['the bypass and repeat pair', { ...d, pair: { from: 'i1', to: 'o1' } }, r => r.pairChanged],
    ],
    sources: [
      [
        'a constant',
        { ...d, sources: [{ id: 's1', kind: 'data', form: 'hex', value: '00' }] } as ChainDoc,
        r => r.constantsChanged,
      ],
    ],
  };

  it('has a change for every field', () => {
    for (const field of Object.keys(canonicalChainFields(d)))
      expect(table[field as Field]?.length).toBeGreaterThan(0);
  });

  const cases = (Object.entries(table) as [Field, [string, ChainDoc, Section][]][]).flatMap(
    ([field, changes]) =>
      changes.map(([name, source, section]) => [field, name, source, section] as const)
  );
  it.each(cases)('%s: shows %s', (_field, _name, source, section) => {
    const hash = hashChain(source);
    expect(hash).not.toBe(d.hash);
    const diff = compareVersions(d, { ...source, hash });
    expect(diffIsEmpty(diff)).toBe(false);
    expect(section(diff)).toBeTruthy();
  });

  it('counts a changed instance once', () => {
    const nested = { ...xy, id: 'nested', type: 'chain', chain: ID, hash: d.hash } as Nodes[number];
    const here = withNodes(d, n => [...n, nested]);
    const source = withNodes(here, n =>
      n.map(x => (x.id === nested.id ? { ...x, hash: 'sha256:' + '0'.repeat(64) } : x))
    );
    const diff = compareVersions(here, source);
    expect(diff.chains).toHaveLength(1);
    expect(diff.inside).toEqual({ added: 0, removed: 0, changed: 0 });
  });
});
