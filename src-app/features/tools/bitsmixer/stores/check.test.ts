/**
 * The Check monitor: what each type offers, each row's hidden ops, the quantifiers, why a
 * row isn't checked, the summary, a wire removed and a source deleted, saving, the row limit.
 */
import type { BmGraph, BmInputValue, BmNode } from '@shared/tools/bitsmixer/client/types';
import { diffGraphs, projectGraph as project, checkGraphsOf } from '@/bitsmixer/engine/graph-glue';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import {
  MAX_ROWS,
  asUtf8,
  caseFold,
  comparable,
  isCheckStripNode,
  propsOf,
  rowNodeId,
  sameOperand,
  summaryId,
  testsOf,
  typedBytesHex,
  uintValueHex,
  whyNotChecked,
  type CheckRow,
  type CheckTest,
} from '@shared/tools/bitsmixer/projection/check';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from './engine-store';
import { useSourceStore } from './source-store';
import { useSheetStore } from './sheet-store';
import type { BmSheet, CheckMonitorNode } from '@shared/tools/bitsmixer/projection/sheet';

const VALUES: Record<string, BmInputValue> = { s1: { file: 'f1' }, s2: { file: 'f2' } };
const valueOf = (id: string | null) => (id ? (VALUES[id] ?? null) : null);
const graphsOf = (s: BmSheet) => checkGraphsOf(s, valueOf);
const projectGraph = (s: BmSheet) =>
  project(s, id => (id ? (VALUES[id] ?? null) : null), {}, {}, {}, {}, {});

/**
 * A sheet: a text (Decode text of a file) on a, a record (Parse JSON of it) on b, a number (a
 * Number input) on c, a list of numbers (a List input) on d, a bool (Compare) on e
 */
function sheet(rows: Omit<CheckRow, 'id'>[], inputs = ['a', 'b', 'c', 'd', 'e']): BmSheet {
  const check: CheckMonitorNode = {
    id: 'c1',
    x: 0,
    y: 0,
    kind: 'monitor.check',
    width: 500,
    height: 300,
    inputs,
    rows: rows.map((r, i) => ({ id: `r${i + 1}`, ...r })),
  };
  return {
    nodes: [
      { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
      { id: 'dec', x: 0, y: 0, kind: 'op', op: 'text.encoding.decode', params: {} },
      { id: 'json', x: 0, y: 0, kind: 'op', op: 'parse.json.parse', params: {} },
      { id: 'num', x: 0, y: 0, kind: 'input.number', text: '7', bits: 8, signed: false },
      {
        id: 'list',
        x: 0,
        y: 0,
        kind: 'input.list',
        source: 's2',
        itemType: 'number',
        mark: 'dot',
        group: 'none',
        as: 'automatic',
      },
      {
        id: 'cmp',
        x: 0,
        y: 0,
        kind: 'op',
        op: 'math.compare.compare',
        params: { operation: 'eq' },
      },
      check,
    ],
    edges: [
      { from: { node: 'f', port: 'out' }, to: { node: 'dec', port: 'in' } },
      { from: { node: 'dec', port: 'out' }, to: { node: 'json', port: 'in' } },
      { from: { node: 'num', port: 'out' }, to: { node: 'cmp', port: 'a' } },
      { from: { node: 'num', port: 'out' }, to: { node: 'cmp', port: 'b' } },
      { from: { node: 'dec', port: 'out' }, to: { node: 'c1', port: 'a' } },
      { from: { node: 'json', port: 'out' }, to: { node: 'c1', port: 'b' } },
      { from: { node: 'num', port: 'out' }, to: { node: 'c1', port: 'c' } },
      { from: { node: 'list', port: 'out' }, to: { node: 'c1', port: 'd' } },
      { from: { node: 'cmp', port: 'out' }, to: { node: 'c1', port: 'e' } },
    ].filter(e => e.to.node !== 'c1' || inputs.includes(e.to.port)),
  };
}

const typed = (text: string, extra: object = {}) => ({ kind: 'typed' as const, text, ...extra });
const id = (role: string, row = 'r1') => rowNodeId('c1', row, role);
const opOf = (g: BmGraph, n: string) => {
  const x = g.nodes[n] as BmNode | undefined;
  return x?.type === 'op' ? x.op : x?.type;
};
const wired = (g: BmGraph, from: string, to: string) =>
  (g.wires ?? []).some(w => w.from === from && w.to === to);

/** The sheet with another letter, f, wired from the same source as `from` (a second operand) */
function twin(rows: Omit<CheckRow, 'id'>[], from: string): BmSheet {
  const s = sheet(rows, ['a', 'b', 'c', 'd', 'e', 'f']);
  return {
    ...s,
    edges: [...s.edges, { from: { node: from, port: 'out' }, to: { node: 'c1', port: 'f' } }],
  };
}

describe('what each type offers (design 3.1, 3.2)', () => {
  it('lists the properties of each type', () => {
    expect(propsOf('bytes')).toEqual(['value', 'size']);
    expect(propsOf('text')).toEqual(['value', 'length', 'size']);
    expect(propsOf('number')).toEqual(['value']);
    expect(propsOf('bool')).toEqual(['value']);
    expect(propsOf('list<number>')).toEqual(['items', 'count', 'first', 'last', 'item', 'value']);
    expect(propsOf('record')).toEqual(['path', 'matches', 'value']);
  });

  it('offers only the tests a type has', () => {
    expect(testsOf('bytes')).toEqual(['eq', 'ne', 'contains', 'starts', 'ends', 'empty', 'utf8']);
    expect(testsOf('text')).toEqual([
      'eq',
      'ne',
      'lt',
      'le',
      'gt',
      'ge',
      'contains',
      'starts',
      'ends',
      'matches',
      'isNumber',
      'empty',
    ]);
    expect(testsOf('number')).toEqual(['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'within']);
    expect(testsOf('bool')).toEqual(['eq', 'ne']);
    // A list's value: is empty only (its items take the item's tests)
    expect(testsOf('list<text>')).toEqual(['empty']);
    // A record whole: = and ≠ against another record, by value
    expect(testsOf('record')).toEqual(['eq', 'ne']);
    // A path: exists, is missing, is of type, and its items' type's tests
    expect(testsOf('list<number>', { input: 'b', prop: 'path', itemType: 'number' })).toEqual([
      'exists',
      'missing',
      'ofType',
      'eq',
      'ne',
      'lt',
      'le',
      'gt',
      'ge',
      'within',
    ]);
  });

  it('never offers what doesn’t apply', () => {
    expect(testsOf('number')).not.toContain('contains');
    expect(testsOf('number')).not.toContain('matches');
    expect(testsOf('text')).not.toContain('within');
    expect(testsOf('bytes')).not.toContain('lt');
    expect(testsOf('bytes')).not.toContain('matches');
    expect(testsOf('bool')).not.toContain('gt');
  });
});

describe("each row's hidden ops (design 4)", () => {
  it('a text contains: Contains text on the source, its find typed', () => {
    const g = projectGraph(
      sheet([
        {
          what: { input: 'a', prop: 'value' },
          test: 'contains',
          against: typed('world'),
          ignoreCase: true,
        },
      ])
    );
    expect(opOf(g, id('T'))).toBe('text.test.contains');
    expect((g.nodes[id('T')] as { params: object }).params).toEqual({
      find: 'world',
      where: 'anywhere',
      ignoreCase: true,
    });
    expect(wired(g, 'dec.out', `${id('T')}.in`)).toBe(true);
    expect(wired(g, `${id('T')}.out`, `${summaryId('c1')}.row1`)).toBe(true);
  });

  it('a length against a typed number: Length, the number read by Text to number, Compare', () => {
    const g = projectGraph(
      sheet([
        {
          what: { input: 'a', prop: 'length' },
          test: 'ge',
          against: typed('5'),
          reader: { mark: 'comma' },
        },
      ])
    );
    expect(opOf(g, id('L'))).toBe('text.measure.length');
    expect(g.nodes[id('rv')]).toEqual({ type: 'input', value: { text: '5', valueType: 'text' } });
    expect(opOf(g, id('R'))).toBe('bridge.text.to-number');
    expect((g.nodes[id('R')] as { params: Record<string, unknown> }).params.mark).toBe('comma');
    expect(opOf(g, id('T'))).toBe('math.compare.compare');
    expect(wired(g, `${id('L')}.out`, `${id('T')}.a`)).toBe(true);
    expect(wired(g, `${id('R')}.out`, `${id('T')}.b`)).toBe(true);
  });

  it('bytes = typed hex: Equal, its Same for read for the words; ≠ adds Not', () => {
    const eq = projectGraph(
      sheet([
        {
          what: { input: 'a', prop: 'value' },
          test: 'eq',
          against: typed('68 65', { form: 'hex' }),
        },
      ])
    );
    expect(opOf(eq, id('T'))).toBe('bytes.test.equal');
    expect(
      graphsOf(sheet([{ what: { input: 'a', prop: 'value' }, test: 'eq', against: typed('x') }]))
        .get('c1')
        ?.rows.get('r1')?.same
    ).toBe(id('T'));
    const ne = projectGraph(
      sheet([{ what: { input: 'a', prop: 'value' }, test: 'ne', against: typed('x') }])
    );
    expect(opOf(ne, id('x'))).toBe('math.logic.not');
    expect(wired(ne, `${id('x')}.out`, `${summaryId('c1')}.row1`)).toBe(true);
  });

  it('starts with on a text: Contains text at the start; on bytes typed as text, Contains bytes', () => {
    const g = projectGraph(
      sheet([{ what: { input: 'a', prop: 'value' }, test: 'starts', against: typed('{') }])
    );
    expect((g.nodes[id('T')] as { params: Record<string, unknown> }).params.where).toBe('start');
    expect(typedBytesHex('89 50 4E 47', 'hex')).toBe('89504e47');
    expect(typedBytesHex('0x8950,4e47', 'hex')).toBe('89504e47');
    expect(typedBytesHex('PNG', 'text')).toBe('504e47');
    expect(typedBytesHex('8', 'hex')).toBeNull();
  });

  it('ignore case: text = and < fold through Compare text', () => {
    const params = (g: BmGraph, n: string) => (g.nodes[n] as { params: object }).params;
    const eq = projectGraph(
      sheet([
        { what: { input: 'a', prop: 'value' }, test: 'eq', against: typed('Ω'), ignoreCase: true },
      ])
    );
    expect(opOf(eq, id('T'))).toBe('text.compare.compare');
    expect(params(eq, id('T'))).toEqual({ operation: 'eq', ignoreCase: true });
    expect(wired(eq, 'dec.out', `${id('T')}.a`)).toBe(true);
    expect(
      graphsOf(
        sheet([
          {
            what: { input: 'a', prop: 'value' },
            test: 'eq',
            against: typed('x'),
            ignoreCase: true,
          },
        ])
      )
        .get('c1')
        ?.rows.get('r1')?.same
    ).toBeUndefined();
    const ne = projectGraph(
      sheet([
        { what: { input: 'a', prop: 'value' }, test: 'ne', against: typed('x'), ignoreCase: true },
      ])
    );
    expect(params(ne, id('T'))).toEqual({ operation: 'ne', ignoreCase: true });
    expect(opOf(ne, id('x'))).toBeUndefined();
    const lt = projectGraph(
      sheet([
        { what: { input: 'a', prop: 'value' }, test: 'lt', against: typed('m'), ignoreCase: true },
      ])
    );
    expect(params(lt, id('T'))).toEqual({ operation: 'lt', ignoreCase: true });
    // Off: the ops and parameters of before
    const off = projectGraph(
      sheet([{ what: { input: 'a', prop: 'value' }, test: 'lt', against: typed('m') }])
    );
    expect(params(off, id('T'))).toEqual({ operation: 'lt' });
  });

  it('ignore ASCII case on bytes: Equal and Contains bytes take it; off, the same as before', () => {
    const params = (g: BmGraph, n: string) => (g.nodes[n] as { params: object }).params;
    const bytesSheet = (row: Omit<CheckRow, 'id'>) => {
      const s = sheet([row], ['a']);
      s.edges = s.edges.map(e =>
        e.to.node === 'c1' ? { ...e, from: { node: 'f', port: 'out' } } : e
      );
      return s;
    };
    const what = { input: 'a', prop: 'value' } as const;
    const hash = 'ABCDEF0123';
    const eq = projectGraph(
      bytesSheet({ what, test: 'eq', against: typed(hash, { form: 'text' }), ignoreCase: true })
    );
    expect(opOf(eq, id('T'))).toBe('bytes.test.equal');
    expect(params(eq, id('T'))).toEqual({ ignoreCase: true });
    expect(wired(eq, 'f.out', `${id('T')}.a`)).toBe(true);
    const plain = projectGraph(
      bytesSheet({ what, test: 'eq', against: typed(hash, { form: 'text' }) })
    );
    expect(params(plain, id('T'))).toEqual({});
    const ends = projectGraph(
      bytesSheet({ what, test: 'ends', against: typed('0123', { form: 'text' }), ignoreCase: true })
    );
    expect(opOf(ends, id('T'))).toBe('bytes.test.contains');
    expect(params(ends, id('T'))).toEqual({
      pattern: { hex: '30313233' },
      where: 'end',
      ignoreCase: true,
    });
  });

  it('which rows have Ignore case: text every comparison, bytes = ≠ and the contains', () => {
    expect(
      ['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'contains', 'starts', 'ends'].map(t =>
        caseFold(t as CheckTest, 'text')
      )
    ).toEqual(Array(9).fill('unicode'));
    expect(caseFold('matches', 'text')).toBeNull();
    expect(
      ['eq', 'ne', 'contains', 'starts', 'ends'].map(t => caseFold(t as CheckTest, 'bytes'))
    ).toEqual(Array(5).fill('ascii'));
    expect(caseFold('lt', 'bytes')).toBeNull();
    expect(caseFold('eq', 'number')).toBeNull();
    expect(caseFold('eq', 'bool')).toBeNull();
  });

  it('a number within another input: Within, the tolerance typed', () => {
    const s = twin(
      [
        {
          what: { input: 'c', prop: 'value' },
          test: 'within',
          against: { kind: 'input', operand: { input: 'f', prop: 'value' } },
          tolerance: '0.005',
        },
      ],
      'num'
    );
    const g = projectGraph(s);
    expect(opOf(g, id('T'))).toBe('math.compare.within');
    expect((g.nodes[id('T')] as { params: Record<string, unknown> }).params.tolerance).toBe(
      '0.005'
    );
    expect(wired(g, 'num.out', `${id('T')}.a`)).toBe(true);
    expect(wired(g, 'num.out', `${id('T')}.b`)).toBe(true);
  });

  it('a bool = true is the Not of its Not; = false is its Not; = another bool is Logic XOR and Not', () => {
    const t = projectGraph(
      sheet([
        { what: { input: 'e', prop: 'value' }, test: 'eq', against: typed('true', { bool: true }) },
      ])
    );
    // The row's own op, whatever port the value comes from: the monitor reads its strip
    expect(wired(t, 'cmp.out', `${id('x')}.a`)).toBe(true);
    expect(opOf(t, id('x'))).toBe('math.logic.not');
    expect(opOf(t, id('T'))).toBe('math.logic.not');
    expect(wired(t, `${id('T')}.out`, `${summaryId('c1')}.row1`)).toBe(true);
    expect(isCheckStripNode(id('T'))).toBe(true);
    expect(isCheckStripNode(id('x'))).toBe(true);
    const f = projectGraph(
      sheet([
        {
          what: { input: 'e', prop: 'value' },
          test: 'eq',
          against: typed('false', { bool: false }),
        },
      ])
    );
    expect(opOf(f, id('T'))).toBe('math.logic.not');
    const x = projectGraph(
      twin(
        [
          {
            what: { input: 'e', prop: 'value' },
            test: 'eq',
            against: { kind: 'input', operand: { input: 'f', prop: 'value' } },
          },
        ],
        'cmp'
      )
    );
    expect(opOf(x, id('T'))).toBe('math.logic.two');
    expect(opOf(x, id('x'))).toBe('math.logic.not');
  });

  it('a path: Query with the path and its item type, its Values the left value', () => {
    const g = projectGraph(
      sheet([
        {
          what: { input: 'b', prop: 'path', path: '$.items[*].price', itemType: 'number' },
          test: 'gt',
          against: typed('5'),
        },
      ])
    );
    expect(opOf(g, id('q'))).toBe('record.path.query');
    expect((g.nodes[id('q')] as { params: object }).params).toEqual({
      expression: '$.items[*].price',
      itemType: 'number',
    });
    expect(wired(g, `${id('q')}.values`, `${id('T')}.a`)).toBe(true);
  });

  it('a path compared with: its first match, of the row’s type (b ≈ within 0.005 of a $.total)', () => {
    const s = sheet([
      {
        what: { input: 'c', prop: 'value' },
        test: 'within',
        against: {
          kind: 'input',
          operand: { input: 'b', prop: 'path', path: '$.total', itemType: 'number' },
        },
        tolerance: '0.005',
      },
    ]);
    const g = projectGraph(s);
    expect(opOf(g, id('rq'))).toBe('record.path.query');
    expect(opOf(g, id('R'))).toBe('list.shape.first');
    expect(wired(g, `${id('rq')}.values`, `${id('R')}.in`)).toBe(true);
    expect(wired(g, `${id('R')}.out`, `${id('T')}.b`)).toBe(true);
    expect(graphsOf(s).get('c1')?.notChecked.size).toBe(0);
  });

  it('exists and is missing: the Query’s count against 0; is of type: the kinds of its matches', () => {
    const e = projectGraph(
      sheet([{ what: { input: 'b', prop: 'path', path: '$.debug' }, test: 'missing' }])
    );
    expect(wired(e, `${id('q')}.count`, `${id('T')}.a`)).toBe(true);
    expect((e.nodes[id('T')] as { params: object }).params).toEqual({ operation: 'eq' });
    expect(e.nodes[id('z')]).toEqual({
      type: 'input',
      value: { hex: '0000080000', valueType: 'number' },
    });
    const k = projectGraph(
      sheet([
        {
          what: { input: 'b', prop: 'path', path: '$.port' },
          test: 'ofType',
          against: typed('number'),
        },
      ])
    );
    expect(opOf(k, id('k'))).toBe('record.path.kinds');
    expect(wired(k, `${id('q')}.out`, `${id('k')}.in`)).toBe(true);
    expect(opOf(k, id('T'))).toBe('text.compare.compare');
    expect(opOf(k, id('F'))).toBe('list.reduce.bools');
  });

  it('is empty: a value’s Size, a list’s Count, against 0', () => {
    const t = projectGraph(sheet([{ what: { input: 'a', prop: 'value' }, test: 'empty' }]));
    expect(opOf(t, id('s'))).toBe('bytes.measure.size');
    const l = projectGraph(sheet([{ what: { input: 'd', prop: 'value' }, test: 'empty' }]));
    expect(opOf(l, id('s'))).toBe('list.shape.count');
  });

  it('a list’s count, first, last and item n: their list ops', () => {
    const ops = ['count', 'first', 'last', 'item'].map(prop => {
      const g = projectGraph(
        sheet([
          {
            what: { input: 'd', prop: prop as 'count', index: -1 },
            test: 'gt',
            against: typed('0'),
          },
        ])
      );
      return [opOf(g, id('L')), (g.nodes[id('L')] as { params: object }).params];
    });
    expect(ops).toEqual([
      ['list.shape.count', {}],
      ['list.shape.first', {}],
      ['list.shape.last', {}],
      ['list.shape.item-at', { index: -1 }],
    ]);
  });
});

describe('the quantifiers (design 3.4)', () => {
  const row = (quant?: CheckRow['quant'], n?: number) =>
    projectGraph(
      sheet([
        {
          what: { input: 'd', prop: 'items' },
          test: 'gt',
          against: typed('0'),
          ...(quant ? { quant } : {}),
          ...(n !== undefined ? { n } : {}),
        },
      ])
    );

  it('all (the default): the test per item, then All', () => {
    const g = row();
    expect(wired(g, 'list.out', `${id('T')}.a`)).toBe(true);
    expect(opOf(g, id('F'))).toBe('list.reduce.bools');
    expect((g.nodes[id('F')] as { params: object }).params).toEqual({ by: 'all' });
  });

  it('any: Any', () => {
    expect((row('any').nodes[id('F')] as { params: object }).params).toEqual({ by: 'any' });
  });

  it('none: Any, then Not', () => {
    const g = row('none');
    expect((g.nodes[id('a')] as { params: object }).params).toEqual({ by: 'any' });
    expect(opOf(g, id('F'))).toBe('math.logic.not');
  });

  it('exactly n: the trues kept by Filter, counted, compared with n', () => {
    const g = row('exactly', 3);
    expect(opOf(g, id('f'))).toBe('list.choose.filter');
    expect(wired(g, `${id('T')}.out`, `${id('f')}.in`)).toBe(true);
    expect(wired(g, `${id('T')}.out`, `${id('f')}.keep`)).toBe(true);
    expect(opOf(g, id('c'))).toBe('list.shape.count');
    expect(g.nodes[id('n')]).toEqual({
      type: 'input',
      value: { hex: uintValueHex(3), valueType: 'number' },
    });
    expect(opOf(g, id('F'))).toBe('math.compare.compare');
  });

  it('the number values a row types are the engine’s', () => {
    expect(uintValueHex(0)).toBe('0000080000');
    expect(uintValueHex(255)).toBe('00000800ff');
    expect(uintValueHex(256)).toBe('000010000001');
    expect(uintValueHex(65536)).toBe('0000200000000100');
  });
});

describe('a row that can’t be checked (design 5): no hidden ops, counted', () => {
  const inputs = (types: Record<string, string>) => ({
    type: (l: string) => types[l],
    noValue: () => false,
  });

  it('says why', () => {
    const w = (row: Omit<CheckRow, 'id'>, types: Record<string, string>) =>
      whyNotChecked({ id: 'r', ...row }, inputs(types));
    expect(w({ what: { input: 'a', prop: 'value' }, test: 'eq', against: typed('1') }, {})).toEqual(
      { key: 'notWired', values: { input: 'a' } }
    );
    expect(
      w({ what: { input: 'a', prop: 'length' }, test: 'eq', against: typed('1') }, { a: 'bytes' })
        ?.key
    ).toBe('noProp');
    expect(
      w({ what: { input: 'a', prop: 'value' }, test: 'within', against: typed('1') }, { a: 'text' })
        ?.key
    ).toBe('noTest');
    expect(
      w(
        {
          what: { input: 'a', prop: 'value' },
          test: 'eq',
          against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
        },
        { a: 'text', b: 'number' }
      )
    ).toEqual({
      key: 'types',
      values: { input: 'a', type: 'text', other: 'b', otherType: 'number' },
    });
    expect(
      w({ what: { input: 'a', prop: 'value' }, test: 'eq', against: typed('') }, { a: 'number' })
        ?.key
    ).toBe('noAgainst');
    expect(
      w(
        { what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('zz') },
        { a: 'bytes' }
      )?.key
    ).toBe('notHex');
    expect(
      w(
        { what: { input: 'a', prop: 'items' }, test: 'gt', against: typed('1'), quant: 'exactly' },
        { a: 'list<number>' }
      )?.key
    ).toBe('noCount');
    expect(
      w(
        {
          what: { input: 'a', prop: 'value' },
          test: 'contains',
          against: { kind: 'input', operand: { input: 'a', prop: 'value' } },
        },
        { a: 'text' }
      )?.key
    ).toBe('typedOnly');
    expect(
      w(
        { what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('x') },
        { a: 'text' }
      )
    ).toBeNull();
  });

  it('has no hidden ops, and the summary counts it', () => {
    const s = sheet([
      { what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('x') },
      {
        what: { input: 'c', prop: 'value' },
        test: 'eq',
        against: { kind: 'input', operand: { input: 'a', prop: 'value' } },
      },
    ]);
    const g = projectGraph(s);
    expect(Object.keys(g.nodes).filter(k => k.includes('~row~r2~'))).toEqual([]);
    expect((g.nodes[summaryId('c1')] as { params: object }).params).toEqual({
      rows: 1,
      notChecked: 1,
    });
    expect(graphsOf(s).get('c1')?.notChecked.get('r2')?.key).toBe('types');
  });

  it('the same operand on both sides: refused with words; another property of it is checked', () => {
    const w = (what: CheckRow['what'], operand: CheckRow['what'], types: Record<string, string>) =>
      whyNotChecked(
        { id: 'r', what, test: 'eq', against: { kind: 'input', operand } },
        inputs(types)
      );
    expect(w({ input: 'a', prop: 'value' }, { input: 'a', prop: 'value' }, { a: 'text' })).toEqual({
      key: 'sameOperand',
      values: { input: 'a' },
    });
    expect(
      w({ input: 'a', prop: 'length' }, { input: 'a', prop: 'size' }, { a: 'text' })
    ).toBeNull();
    const list = { a: 'list<text>' };
    expect(w({ input: 'a', prop: 'first' }, { input: 'a', prop: 'last' }, list)).toBeNull();
    expect(
      w({ input: 'a', prop: 'item', index: 1 }, { input: 'a', prop: 'item', index: 1 }, list)?.key
    ).toBe('sameOperand');
    expect(
      w({ input: 'a', prop: 'item', index: 1 }, { input: 'a', prop: 'item', index: 2 }, list)
    ).toBeNull();
    const path = (p: string) => ({
      input: 'a',
      prop: 'path' as const,
      path: p,
      itemType: 'number' as const,
    });
    expect(w(path('$.a'), path('$.a'), { a: 'record' })?.key).toBe('sameOperand');
    expect(w(path('$.a'), path('$.b'), { a: 'record' })).toBeNull();
    expect(
      w({ input: 'a', prop: 'value' }, { input: 'a', prop: 'value' }, { a: 'record' })?.key
    ).toBe('sameOperand');
  });

  it('a list’s first is its item 0, its last its item -1: the same operand', () => {
    const list = { a: 'list<text>' };
    const first = { input: 'a', prop: 'first' as const };
    const last = { input: 'a', prop: 'last' as const };
    const item = (index: number) => ({ input: 'a', prop: 'item' as const, index });
    expect(sameOperand(first, item(0))).toBe(true);
    expect(sameOperand(item(-1), last)).toBe(true);
    expect(sameOperand(first, item(-1))).toBe(false);
    expect(sameOperand(first, last)).toBe(false);
    const w = (what: CheckRow['what'], operand: CheckRow['what']) =>
      whyNotChecked(
        { id: 'r', what, test: 'eq', against: { kind: 'input', operand } },
        inputs(list)
      );
    expect(w(first, item(0))).toEqual({ key: 'sameOperand', values: { input: 'a' } });
    expect(w(item(-1), last)).toEqual({ key: 'sameOperand', values: { input: 'a' } });
    expect(w(first, item(1))).toBeNull();
  });

  it('a saved a = a row loads, isn’t checked, and says why', () => {
    const s = sheet([
      {
        what: { input: 'a', prop: 'value' },
        test: 'eq',
        against: { kind: 'input', operand: { input: 'a', prop: 'value' } },
      },
    ]);
    const saved = nodeToDoc(s.nodes.find(n => n.id === 'c1') as CheckMonitorNode);
    const loaded = nodeFromDoc(JSON.parse(JSON.stringify(saved)) as typeof saved);
    expect(loaded.kind).toBe('monitor.check');
    const back: BmSheet = {
      nodes: s.nodes.map(n => (n.id === 'c1' ? (loaded as CheckMonitorNode) : n)),
      edges: s.edges,
    };
    const g = projectGraph(back);
    expect(Object.keys(g.nodes).filter(k => k.includes('~row~r1~'))).toEqual([]);
    expect(graphsOf(back).get('c1')?.notChecked.get('r1')).toEqual({
      key: 'sameOperand',
      values: { input: 'a' },
    });
  });

  it('a disabled row isn’t counted at all', () => {
    const s = sheet([
      {
        what: { input: 'a', prop: 'value' },
        test: 'contains',
        against: typed('x'),
        disabled: true,
      },
      { what: { input: 'z', prop: 'value' }, test: 'eq', against: typed('1'), disabled: true },
    ]);
    expect((projectGraph(s).nodes[summaryId('c1')] as { params: object }).params).toEqual({
      rows: 0,
      notChecked: 0,
    });
  });
});

describe('a row whose value comes from a Tree view’s pin', () => {
  /** The record's pin, through a Decode text into the Check's a */
  const behindPin = (pin = { path: '$.note', type: 'bytes' }, source = 'json'): BmSheet => {
    const s = sheet(
      [{ what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('x') }],
      ['a']
    );
    const wire = (from: string, port: string, to: string, into: string) => ({
      from: { node: from, port },
      to: { node: to, port: into },
    });
    return {
      nodes: [
        ...s.nodes,
        {
          ...{ id: 'tree', x: 0, y: 0, kind: 'monitor.tree', width: 300, height: 200 },
          pins: [{ id: 'p1', name: 'note', ...pin }],
        } as BmSheet['nodes'][number],
        { id: 'after', x: 0, y: 0, kind: 'op', op: 'text.encoding.decode', params: {} },
      ],
      edges: [
        ...s.edges.filter(e => e.to.node !== 'c1'),
        wire(source, 'out', 'tree', 'in'),
        wire('tree', 'p1', 'after', 'in'),
        wire('after', 'out', 'c1', 'a'),
      ],
    };
  };
  const PIN = pinNodeId('tree', 'p1');
  const answered = (result: object | null) =>
    useEngineStore
      .getState()
      .setResult(
        PIN,
        result && { head: new Uint8Array(1), size: 1, known: 1, state: 'done', ...result }
      );
  afterEach(() => answered(null));

  it('is checked in the engine’s graph before the pin has answered', () => {
    const g = projectGraph(behindPin());
    expect((g.nodes[summaryId('c1')] as { params: object }).params).toEqual({
      rows: 1,
      notChecked: 0,
    });
    expect(wired(g, 'after.out', `${id('T')}.in`)).toBe(true);
    expect(graphsOf(behindPin()).get('c1')?.notChecked.size).toBe(0);
  });

  it('gives the engine the same graph whatever the pin answers', () => {
    const before = projectGraph(behindPin());
    answered({});
    expect(projectGraph(behindPin())).toEqual(before);
    answered({ state: 'error', error: { key: 'engine.errors.inputMissing', values: {} } });
    expect(projectGraph(behindPin())).toEqual(before);
  });

  it('isn’t checked when the pin has no op in the engine: a path that is no item of a list', () => {
    const s = behindPin({ path: '$.note', type: 'number' }, 'list');
    expect(projectGraph(s).nodes[PIN]).toBeUndefined();
    expect(graphsOf(s).get('c1')?.notChecked.get('r1')?.key).toBe('noValue');
  });
});

it('checks a row once its source has a value, though the sheet stays the same', () => {
  const s = sheet(
    [{ what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('x') }],
    ['a']
  );
  const sources = useSourceStore.getState();
  const put = (value: BmInputValue | null) =>
    sources.put('s1', {
      ref: { id: 's1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: '' },
      ...{ value, size: 1, state: value ? 'ready' : 'missing' },
    });
  const why = () => checkGraphsOf(s).get('c1')?.notChecked.get('r1')?.key;
  try {
    put(null);
    expect(why()).toBe('noValue');
    put({ text: 'x', valueType: 'text' });
    expect(why()).toBeUndefined();
    put(null);
    expect(why()).toBe('noValue');
  } finally {
    sources.remove('s1');
  }
});

describe('the summary and the outputs (design 6)', () => {
  it('takes each checked row’s last op, in order, and gives the node’s outputs', () => {
    const s = sheet([
      { what: { input: 'a', prop: 'value' }, test: 'contains', against: typed('x') },
      { what: { input: 'q', prop: 'value' }, test: 'eq', against: typed('1') },
      { what: { input: 'c', prop: 'value' }, test: 'gt', against: typed('1') },
    ]);
    s.nodes.push({ id: 'out', x: 0, y: 0, kind: 'op', op: 'math.logic.not', params: {} });
    s.edges.push({ from: { node: 'c1', port: 'passed' }, to: { node: 'out', port: 'a' } });
    const g = projectGraph(s);
    expect(opOf(g, summaryId('c1'))).toBe('math.logic.checks');
    expect((g.nodes[summaryId('c1')] as { params: object }).params).toEqual({
      rows: 2,
      notChecked: 1,
    });
    expect(wired(g, `${id('T')}.out`, `${summaryId('c1')}.row1`)).toBe(true);
    expect(wired(g, `${id('T', 'r3')}.out`, `${summaryId('c1')}.row2`)).toBe(true);
    // A wire from the node's passed is the summary's
    expect(wired(g, `${summaryId('c1')}.passed`, 'out.a')).toBe(true);
  });
});

describe('a wire removed, a source deleted (design 5), and the limit', () => {
  beforeEach(() => useSheetStore.getState().reset());

  const build = () => {
    const s = useSheetStore.getState();
    const i = s.addNode({ kind: 'input.number' }, { x: 0, y: 0 });
    const c = s.addNode({ kind: 'monitor.check' }, { x: 0, y: 0 });
    expect(useSheetStore.getState().connect({ node: i, port: 'out' }, { node: c, port: 'a' })).toBe(
      true
    );
    return { i, c };
  };
  const check = (c: string) =>
    useSheetStore.getState().nodes.find(n => n.id === c) as CheckMonitorNode;

  it('keeps the letter while a row uses it; the rows aren’t checked, passed false; a wire back restores them', () => {
    const { i, c } = build();
    expect(check(c).inputs).toEqual(['a']);
    useSheetStore
      .getState()
      .addCheckRow(c, { what: { input: 'a', prop: 'value' }, test: 'gt', against: typed('1') });
    let g = checkGraphsOf(useSheetStore.getState()).get(c);
    expect(g?.rows.size).toBe(1);
    useSheetStore.getState().disconnect({ node: c, port: 'a' });
    expect(check(c).inputs).toEqual(['a']);
    g = checkGraphsOf(useSheetStore.getState()).get(c);
    expect(g?.rows.size).toBe(0);
    expect(g?.notChecked.get('r1')).toEqual({ key: 'notWired', values: { input: 'a' } });
    expect((g?.nodes[summaryId(c)] as { params: object }).params).toEqual({
      rows: 0,
      notChecked: 1,
    });
    // Anything wired into the port brings them back
    useSheetStore.getState().connect({ node: i, port: 'out' }, { node: c, port: 'a' });
    expect(checkGraphsOf(useSheetStore.getState()).get(c)?.rows.size).toBe(1);
  });

  it('a letter no row uses goes with its wire; the empty port is the next letter', () => {
    const { c } = build();
    useSheetStore.getState().disconnect({ node: c, port: 'a' });
    expect(check(c).inputs).toEqual([]);
  });

  it('a source deleted is a wire removed', () => {
    const { i, c } = build();
    useSheetStore
      .getState()
      .addCheckRow(c, { what: { input: 'a', prop: 'value' }, test: 'gt', against: typed('1') });
    useSheetStore.getState().removeNode(i);
    expect(check(c).inputs).toEqual(['a']);
    expect(checkGraphsOf(useSheetStore.getState()).get(c)?.notChecked.get('r1')?.key).toBe(
      'notWired'
    );
    // Removing the last row that used it lets the letter go
    useSheetStore.getState().removeCheckRow(c, 'r1');
    expect(check(c).inputs).toEqual([]);
  });

  it('takes 64 rows and refuses the 65th', () => {
    const { c } = build();
    for (let k = 0; k < MAX_ROWS; k++) {
      expect(
        useSheetStore.getState().addCheckRow(c, {
          what: { input: 'a', prop: 'value' },
          test: 'gt',
          against: typed(String(k)),
        })
      ).not.toBeNull();
    }
    expect(
      useSheetStore
        .getState()
        .addCheckRow(c, { what: { input: 'a', prop: 'value' }, test: 'gt', against: typed('0') })
    ).toBeNull();
    expect(check(c).rows).toHaveLength(64);
    expect(useSheetStore.getState().duplicateCheckRow(c, 'r1')).toBeNull();
    expect(
      (checkGraphsOf(useSheetStore.getState()).get(c)?.nodes[summaryId(c)] as { params: object })
        .params
    ).toEqual({ rows: 64, notChecked: 0 });
  });

  it('moves, duplicates and renames rows, keeping their ids', () => {
    const { c } = build();
    for (const k of ['1', '2', '3'])
      useSheetStore
        .getState()
        .addCheckRow(c, { what: { input: 'a', prop: 'value' }, test: 'gt', against: typed(k) });
    useSheetStore.getState().moveCheckRow(c, 'r3', 0);
    expect(check(c).rows.map(r => r.id)).toEqual(['r3', 'r1', 'r2']);
    const d = useSheetStore.getState().duplicateCheckRow(c, 'r1');
    expect(check(c).rows.map(r => r.id)).toEqual(['r3', 'r1', d, 'r2']);
    useSheetStore.getState().updateCheckRow(c, 'r2', { name: 'PNG signature' });
    expect(check(c).rows.find(r => r.id === 'r2')?.name).toBe('PNG signature');
  });
});

describe('saving (DOCUMENT.md, checkVersion)', () => {
  it('round trips a Check monitor through the manifest', () => {
    const node: CheckMonitorNode = {
      id: 'n9',
      x: 1,
      y: 2,
      kind: 'monitor.check',
      width: 520,
      height: 300,
      inputs: ['a', 'b'],
      rows: [
        {
          id: 'r1',
          what: { input: 'a', prop: 'path', path: '$.items[*].price', itemType: 'number' },
          test: 'gt',
          against: typed('0'),
          quant: 'all',
        },
        {
          id: 'r2',
          name: 'PNG signature',
          what: { input: 'b', prop: 'value' },
          test: 'starts',
          against: typed('89 50 4E 47', { form: 'hex' }),
        },
        {
          id: 'r3',
          disabled: true,
          what: { input: 'a', prop: 'path', path: '$.total', itemType: 'number' },
          test: 'within',
          against: { kind: 'input', operand: { input: 'b', prop: 'size' } },
          tolerance: '0.005',
        },
      ],
      extra: { future: 1 },
    };
    const doc = nodeToDoc(node);
    expect(doc).toMatchObject({
      type: 'monitor',
      monitorType: 'check',
      kindVersion: 1,
      checkVersion: 1,
      future: 1,
    });
    expect(nodeFromDoc(doc)).toEqual(node);
  });

  it('a later checkVersion is kept whole, opaque', () => {
    const doc = {
      id: 'n1',
      type: 'monitor',
      monitorType: 'check',
      kindVersion: 1,
      checkVersion: 2,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rows: [{ id: 'r1', test: 'later' }],
    };
    expect(nodeFromDoc(doc as never).kind).toBe('opaque');
  });
});

describe('the edits reach the engine upstream first', () => {
  it('connects a node’s inputs before what reads it, whatever their ids', () => {
    const prev: BmGraph = { nodes: {}, wires: [] };
    const next: BmGraph = {
      nodes: {
        a: { type: 'input', value: { text: 'x', valueType: 'text' } },
        z: { type: 'op', op: 'list.split.split', params: {} },
        m: { type: 'op', op: 'encode.url.decode', params: {} },
        b: { type: 'op', op: 'list.join.join', params: {} },
      },
      // Sorted by their target, as projectGraph gives them: b's wire first
      wires: [
        { from: 'm.out', to: 'b.in' },
        { from: 'z.out', to: 'm.in' },
        { from: 'a.out', to: 'z.in' },
      ],
    };
    const connects = diffGraphs(prev, next).flatMap(e => ('connect' in e ? [e.connect.to] : []));
    expect(connects).toEqual(['z.in', 'm.in', 'b.in']);
  });
});

describe('against another input: text with bytes, a record with a record', () => {
  /** The sheet with the file's bytes on x and its JSON parsed again on y */
  function more(rows: Omit<CheckRow, 'id'>[]): BmSheet {
    const s = sheet(rows, ['a', 'b', 'x', 'y']);
    const check = s.nodes.find(n => n.id === 'c1') as CheckMonitorNode;
    check.inputs = ['a', 'b', 'x', 'y'];
    return {
      nodes: [
        ...s.nodes,
        { id: 'json2', x: 0, y: 0, kind: 'op', op: 'parse.json.parse', params: {} },
      ],
      edges: [
        ...s.edges,
        { from: { node: 'dec', port: 'out' }, to: { node: 'json2', port: 'in' } },
        { from: { node: 'f', port: 'out' }, to: { node: 'c1', port: 'x' } },
        { from: { node: 'json2', port: 'out' }, to: { node: 'c1', port: 'y' } },
      ],
    };
  }
  const input = (l: string) => ({
    kind: 'input' as const,
    operand: { input: l, prop: 'value' as const },
  });

  it('text and bytes compare by = and ≠ only, the text as its UTF-8 bytes', () => {
    expect(asUtf8('text', 'bytes')).toBe(true);
    expect(asUtf8('bytes', 'text')).toBe(true);
    expect(asUtf8('text', 'text')).toBe(false);
    expect(asUtf8('text', 'number')).toBe(false);
    expect(comparable('eq', 'text', 'bytes')).toBe(true);
    expect(comparable('ne', 'bytes', 'text')).toBe(true);
    expect(comparable('lt', 'text', 'bytes')).toBe(false);
    expect(comparable('eq', 'record', 'record')).toBe(true);
    expect(comparable('eq', 'record', 'text')).toBe(false);
  });

  it('text = bytes: Equal on the text and the bytes; ≠ adds Not; Ignore case folds ASCII there', () => {
    const eq = projectGraph(
      more([{ what: { input: 'a', prop: 'value' }, test: 'eq', against: input('x') }])
    );
    expect(opOf(eq, id('T'))).toBe('bytes.test.equal');
    expect(wired(eq, 'dec.out', `${id('T')}.a`)).toBe(true);
    expect(wired(eq, 'f.out', `${id('T')}.b`)).toBe(true);
    const ne = projectGraph(
      more([
        { what: { input: 'x', prop: 'value' }, test: 'ne', against: input('a'), ignoreCase: true },
      ])
    );
    expect(opOf(ne, id('T'))).toBe('bytes.test.equal');
    expect((ne.nodes[id('T')] as { params: Record<string, unknown> }).params.ignoreCase).toBe(true);
    expect(opOf(ne, id('x'))).toBe('math.logic.not');
    const folded = projectGraph(
      more([
        { what: { input: 'a', prop: 'value' }, test: 'eq', against: input('x'), ignoreCase: true },
      ])
    );
    expect(opOf(folded, id('T'))).toBe('bytes.test.equal');
  });

  it('a record = a record: Equal records; ≠ adds Not; typed, nothing to compare with', () => {
    const eq = projectGraph(
      more([{ what: { input: 'b', prop: 'value' }, test: 'eq', against: input('y') }])
    );
    expect(opOf(eq, id('T'))).toBe('record.test.equal');
    expect(wired(eq, 'json.out', `${id('T')}.a`)).toBe(true);
    expect(wired(eq, 'json2.out', `${id('T')}.b`)).toBe(true);
    const ne = projectGraph(
      more([{ what: { input: 'b', prop: 'value' }, test: 'ne', against: input('y') }])
    );
    expect(opOf(ne, id('x'))).toBe('math.logic.not');
    const inputs = {
      type: (l: string) => ({ b: 'record', y: 'record', a: 'text' })[l],
      noValue: () => false,
    };
    expect(
      whyNotChecked(
        { id: 'r', what: { input: 'b', prop: 'value' }, test: 'eq', against: typed('x') },
        inputs
      )?.key
    ).toBe('recordAgainst');
    expect(
      whyNotChecked(
        { id: 'r', what: { input: 'b', prop: 'value' }, test: 'eq', against: input('a') },
        inputs
      )?.key
    ).toBe('types');
    expect(
      whyNotChecked(
        { id: 'r', what: { input: 'b', prop: 'value' }, test: 'eq', against: input('y') },
        inputs
      )
    ).toBeNull();
  });
});
