import { hashChain, readChains } from '@shared/format/bitsmixer/chains';
import { createManifest } from '@shared/format/bitsmixer/new-document';
import {
  ChainInputNodeSchema,
  type ChainDoc,
  type SheetDoc,
} from '@shared/format/bitsmixer/schema';
import { inputDefault, projectDefinition } from '@shared/tools/bitsmixer/projection';
import { fromManifest } from '@/bitsmixer/features/document/manifest-glue';
import { projectGraph } from './graph-glue';
import { specOf } from './ops';

const xy = { x: 0, y: 0 };
const hash = 'sha256:' + '0'.repeat(64);
const wire = (from: string, to: string, out = 'out', input = 'in') => ({
  from: { node: from, port: out },
  to: { node: to, port: input },
});
const passThrough = (valueType: string, fallback: { form: string; value: unknown }) => ({
  id: 'ch-' + '1'.repeat(32),
  hash,
  defVersion: 1,
  history: [],
  card: { name: 'PEM decoder' },
  inputs: [{ port: 'i1', node: 'in' }],
  outputs: [{ port: 'o1', node: 'out' }],
  params: [],
  pair: null,
  sheet: {
    nodes: [
      {
        type: 'chainInput',
        id: 'in',
        port: 'i1',
        valueType,
        order: 0,
        name: 'PEM',
        default: fallback,
        ...xy,
      },
      { type: 'chainOutput', id: 'out', port: 'o1', valueType, order: 0, name: 'Result', ...xy },
    ],
    edges: [wire('in', 'out')],
  },
  sources: [],
  view: { zoom: 1, pan: xy },
});
const instance = (id: string, d: Pick<ChainDoc, 'id' | 'hash'>) => ({
  id,
  type: 'chain' as const,
  chain: d.id,
  hash: d.hash,
  params: {},
  ...xy,
});

it('projects typed scalar forms through the corresponding input readers', () => {
  const node = (type: string, form: string, value: unknown) =>
    ChainInputNodeSchema.parse({
      type: 'chainInput',
      id: 'input',
      port: 'i1',
      valueType: type,
      order: 0,
      name: 'Input',
      default: { form, value },
      ...xy,
    });
  expect(inputDefault(node('number', 'hex', ' -2A '))).toEqual({
    text: '-0x2A',
    valueType: 'number',
  });
  expect(inputDefault(node('number', 'number', '1.0e+30'))).toEqual({
    text: '1.0e+30',
    valueType: 'number',
  });
  expect(inputDefault(node('bool', 'bool', false))).toEqual({ hex: '00', valueType: 'bool' });
  expect(inputDefault(node('text', 'text', ''))).toEqual({ text: '', valueType: 'text' });
  expect(inputDefault(node('bytes', 'hex', '00ff'))).toEqual({ hex: '00ff', valueType: 'bytes' });
  expect(inputDefault(node('list<bytes>', 'list', '00 ff'))).toBeUndefined();
});

it('projects list defaults, explicit sources, reroutes, converters, normalized repeat, monitors and promotions', () => {
  const d = passThrough('list<number>', {
    form: 'list',
    value: '0x2a\r\n-2',
  }) as unknown as ChainDoc;
  d.sheet.nodes.push(
    { type: 'reroute', id: 'dot', ...xy },
    { type: 'numberInput', id: 'numb', bits: 32, signed: false, text: '42', ...xy },
    { type: 'listInput', id: 'list', itemType: 'text', source: 'lines', ...xy },
    { type: 'input', id: 'data', source: 'lines', ...xy },
    { type: 'op', id: 'trim', op: 'text.trim.trim', opVersion: 1, params: {}, ...xy },
    {
      type: 'op',
      id: 'slice',
      op: 'bytes.range.slice',
      opVersion: 1,
      params: {},
      repeat: { until: 'count', max: 2, sizeForm: 'KiB' },
      limits: { maxOutput: 5 },
      ...xy,
    },
    {
      type: 'monitor',
      id: 'monitor',
      monitorType: 'text',
      width: 320,
      height: 200,
      encoding: 'utf-8',
      ...xy,
    },
    {
      type: 'monitor',
      id: 'tree',
      monitorType: 'tree',
      kindVersion: 2,
      width: 340,
      height: 200,
      pins: [{ id: 'pin', name: 'First item', path: '[0]', type: 'text' }],
      ...xy,
    },
    {
      type: 'chainOutput',
      id: 'blank',
      port: 'o2',
      valueType: 'bytes',
      name: 'Empty',
      order: 1,
      ...xy,
    }
  );
  d.sources.push({
    id: 'lines',
    kindVersion: 1,
    kind: 'data',
    mode: 'inline',
    form: 'text',
    value: ' z ',
  });
  d.params = [{ id: 'p1', name: 'Offset', targets: [{ node: 'slice', param: 'start' }] }];
  d.sheet.edges.push(
    wire('data', 'dot'),
    wire('dot', 'trim'),
    wire('trim', 'monitor'),
    wire('list', 'tree')
  );
  const result = projectDefinition(d, readChains([]), specOf);
  expect(result.nodes.in).toEqual({
    type: 'chainInput',
    port: 'i1',
    valueType: 'list<number>',
    defaultFrom: 'in~lines.out',
  });
  expect(result.nodes['in~lines']).toMatchObject({
    type: 'op',
    op: 'list.make.lines',
    params: { itemType: 'number' },
  });
  expect(result.nodes['in~text']).toEqual({
    type: 'input',
    value: { text: '0x2a\r\n-2', valueType: 'text' },
  });
  expect(result.nodes.numb).toEqual({
    type: 'input',
    value: { hex: '000020002a000000', valueType: 'number' },
  });
  expect(result.nodes.list).toMatchObject({
    op: 'list.make.lines',
    params: { itemType: 'text', as: 'automatic' },
  });
  expect(result.nodes['monitor~lines']).toMatchObject({ op: 'text.lines.index' });
  expect(result.nodes['tree~pin~pin']).toMatchObject({
    op: 'list.shape.item-at',
    params: { index: 0 },
  });
  expect(result.nodes['trim~conv~in']).toMatchObject({
    op: 'text.encoding.decode',
    params: { encoding: 'utf-8' },
  });
  expect(result.nodes.slice).toMatchObject({
    repeat: { until: 'count', max: 2, pass: 'last', text: false },
  });
  expect(result.nodes.slice).not.toHaveProperty('limits');
  expect(result.nodes.dot).toBeUndefined();
  expect(result.wires).toEqual(
    expect.arrayContaining([
      { from: 'data.out', to: 'trim~conv~in.in' },
      { from: 'trim~conv~in.out', to: 'trim.in' },
      { from: 'in~text.out', to: 'in~lines.in' },
    ])
  );
  expect(result.outputs).toEqual([
    { port: 'o1', from: 'in.out', valueType: 'list<number>' },
    { port: 'o2', valueType: 'bytes' },
  ]);
  expect(result.params).toEqual([{ id: 'p1', targets: ['slice.start'] }]);
});

const malformed = [
  ['number', { form: 'number', value: 'not a number' }],
  ['list<number>', { form: 'list', value: '2\nno' }],
  ['list<bool>', { form: 'list', value: 'true\nmaybe' }],
  ['list<bytes>', { form: 'list', value: '00\nF' }],
] as const;

function sheet(id: string, nodes: SheetDoc['nodes']): SheetDoc {
  return { id, displayName: id, pan: xy, zoom: 1, nodes, edges: [] };
}

it.each(malformed)(
  'opens a sheet with an invalid %s default and keeps independent nodes in the graph',
  (type, fallback) => {
    const bad = passThrough(type, fallback);
    const unrelated = {
      id: 'reverse',
      type: 'op' as const,
      op: 'bytes.order.reverse',
      opVersion: 1,
      params: {},
      ...xy,
    };
    const { sheets } = fromManifest({
      ...createManifest(),
      sheets: [sheet('test', [instance('bad', bad), unrelated])],
      chains: [bad],
    });
    expect(sheets[0].nodes[0]).toMatchObject({
      kind: 'opaque',
      chainNotice: {
        values: { detail: expect.stringContaining('default must match the port type') },
      },
    });
    const graph = projectGraph(sheets[0]);
    expect(graph.chains).toBeUndefined();
    expect(graph.nodes).toEqual({
      reverse: expect.objectContaining({ type: 'op', op: unrelated.op }),
    });
  }
);

it('sends only versions reached by the shown sheet, including nested uses, with a malformed old version present', () => {
  const child = passThrough('bytes', { form: 'text', value: 'current' }) as unknown as ChainDoc;
  child.hash = hashChain(child);
  const old = { ...passThrough('number', malformed[0][1]), hash: 'sha256:' + 'a'.repeat(64) };
  const unrelated = passThrough('bytes', { form: 'text', value: 'other' }) as unknown as ChainDoc;
  unrelated.id = 'ch-' + '2'.repeat(32);
  unrelated.hash = hashChain(unrelated);
  const parent = {
    ...child,
    id: 'ch-' + '3'.repeat(32),
    sheet: {
      ...child.sheet,
      nodes: [...child.sheet.nodes, instance('nested', child)],
      edges: [wire('nested', 'out', 'o1')],
    },
  };
  parent.hash = hashChain(parent);
  const { sheets } = fromManifest({
    ...createManifest(),
    sheets: [
      sheet('first', [instance('used', parent)]),
      sheet('second', [instance('other', unrelated)]),
    ],
    chains: [old, parent, child, unrelated],
  });
  expect(Object.keys(sheets[0].chains?.graph ?? {})).toHaveLength(3);
  expect(Object.keys(projectGraph(sheets[0]).chains ?? {}).sort()).toEqual(
    [parent.hash, child.hash].sort()
  );
  expect(Object.keys(projectGraph(sheets[1]).chains ?? {})).toEqual([unrelated.hash]);
});
