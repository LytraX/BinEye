import { opSpecs } from 'virtual:bitsmixer-ops';
import { readChains } from '../../../format/bitsmixer/chains';
import { ChainInputNodeSchema, type ChainDoc } from '../../../format/bitsmixer/schema';
import { inputDefault, listReadingParams, projectDefinition } from './index';
import { lineIndexId, listDefaultId, listTextId } from './hidden-ids';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const xy = { x: 0, y: 0 };
const hash = 'sha256:' + '0'.repeat(64);
const wire = (from: string, to: string, out = 'out', input = 'in') => ({
  from: { node: from, port: out },
  to: { node: to, port: input },
});
const passThrough = (
  valueType: string,
  fallback: {
    form: string;
    value: unknown;
    numberReading?: { bits: number; signed: boolean; widthChosen?: boolean };
  }
) => ({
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
  expect(inputDefault(node('number', 'hex', '0b1'))).toEqual({
    text: '0x0b1',
    valueType: 'number',
  });
  expect(inputDefault(node('number', 'hex', '0bad'))).toEqual({
    text: '0x0bad',
    valueType: 'number',
  });
  expect(() => node('number', 'hex', '0o7')).toThrow();
  expect(inputDefault(node('number', 'number', '1.0e+30'))).toEqual({
    text: '1.0e+30',
    valueType: 'number',
  });
  expect(inputDefault(node('bool', 'bool', false))).toEqual({ hex: '00', valueType: 'bool' });
  expect(inputDefault(node('text', 'text', ''))).toEqual({ text: '', valueType: 'text' });
  expect(inputDefault(node('bytes', 'hex', '00ff'))).toEqual({ hex: '00ff', valueType: 'bytes' });
  expect(inputDefault(node('list<bytes>', 'list', '00 ff'))).toBeUndefined();
});

it.each([
  [false, '00010800d6'],
  [true, '00032000d6ffffff'],
])('projects a Number input default with widthChosen=%s', (widthChosen, hex) => {
  const node = ChainInputNodeSchema.parse(
    passThrough('number', {
      form: 'number',
      value: '-42',
      numberReading: { bits: 32, signed: true, ...(widthChosen && { widthChosen: true }) },
    }).sheet.nodes[0]
  );
  expect(inputDefault(node)).toEqual({ hex, valueType: 'number' });
});

it('projects the saved List reader settings and fills only absent options', () => {
  const value = { form: 'list', value: '1.234,5' } as const;
  expect(listReadingParams(value)).toEqual({});
  expect(listReadingParams({ ...value, listReading: { mark: 'comma' } })).toEqual({
    mark: 'comma',
    group: 'none',
    as: 'automatic',
  });
  expect(
    listReadingParams({ ...value, listReading: { mark: 'comma', group: 'dot', as: 'floating' } })
  ).toEqual({ mark: 'comma', group: 'dot', as: 'floating' });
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
  const result = projectDefinition(d, readChains([]), id => specs.get(id));
  expect(result.nodes.in).toEqual({
    type: 'chainInput',
    port: 'i1',
    valueType: 'list<number>',
    defaultFrom: listDefaultId('in') + '.out',
  });
  expect(result.nodes[listDefaultId('in')]).toMatchObject({
    type: 'op',
    op: 'list.make.lines',
    params: { itemType: 'number' },
  });
  expect(result.nodes[listTextId('in')]).toEqual({
    type: 'input',
    value: { text: '0x2a\r\n-2', valueType: 'text' },
  });
  expect(result.nodes.numb).toEqual({
    type: 'input',
    value: { hex: '000008002a', valueType: 'number' },
  });
  expect(result.nodes.list).toMatchObject({
    op: 'list.make.lines',
    params: { itemType: 'text', as: 'automatic' },
  });
  expect(result.nodes[lineIndexId('monitor')]).toMatchObject({ op: 'text.lines.index' });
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
      { from: listTextId('in') + '.out', to: listDefaultId('in') + '.in' },
      { from: listTextId('list') + '.out', to: 'list.in' },
    ])
  );
  expect(result.outputs).toEqual([
    { port: 'o1', from: 'in.out', valueType: 'list<number>' },
    { port: 'o2', valueType: 'bytes' },
  ]);
  expect(result.params).toEqual([{ id: 'p1', targets: ['slice.start'] }]);
});

it('projects a Diff in Auto inside a definition, its outputs given with no view open', () => {
  const twoSides = (valueType: string, b: string) => {
    const d = passThrough(valueType, { form: valueType === 'text' ? 'text' : 'hex', value: '' });
    d.sheet.nodes.push(
      {
        type: 'chainInput',
        id: 'in2',
        port: 'i2',
        valueType: b,
        order: 1,
        name: 'Other',
        default: { form: b === 'text' ? 'text' : 'hex', value: '' },
        ...xy,
      },
      {
        type: 'monitor',
        id: 'd',
        monitorType: 'diff',
        kindVersion: 1,
        width: 840,
        height: 380,
        ...xy,
      } as never,
      {
        type: 'chainOutput',
        id: 'same',
        port: 'o2',
        valueType: 'bool',
        order: 1,
        name: 'Same',
        ...xy,
      },
      {
        type: 'chainOutput',
        id: 'changes',
        port: 'o3',
        valueType: 'number',
        order: 2,
        name: 'Changes',
        ...xy,
      }
    );
    d.inputs.push({ port: 'i2', node: 'in2' });
    d.outputs.push({ port: 'o2', node: 'same' }, { port: 'o3', node: 'changes' });
    d.sheet.edges.push(
      wire('in', 'd', 'out', 'a'),
      wire('in2', 'd', 'out', 'b'),
      wire('d', 'same', 'same'),
      wire('d', 'changes', 'changes')
    );
    return projectDefinition(d as unknown as ChainDoc, readChains([]), id => specs.get(id));
  };
  // Two values of bytes: Auto, both diffs gated by each side's Detect encoding, the outputs the
  // pick's
  const bytes = twoSides('bytes', 'bytes');
  expect(bytes.nodes['d~diff']).toMatchObject({ type: 'op', op: 'text.diff.lines' });
  expect(bytes.nodes['d~bytes']).toMatchObject({ type: 'op', op: 'bytes.diff.ranges' });
  expect(bytes.nodes['d~b~detect']).toMatchObject({ type: 'op', op: 'text.encoding.detect' });
  expect(bytes.wires).toEqual(
    expect.arrayContaining([
      { from: 'd~a~detect.found', to: 'd~diff.textA' },
      { from: 'd~b~detect.found', to: 'd~bytes.textB' },
      { from: 'd~a~detect.found', to: 'd~pick.textA' },
    ])
  );
  expect(bytes.outputs).toEqual(
    expect.arrayContaining([
      { port: 'o2', from: 'd~pick.same', valueType: 'bool' },
      { port: 'o3', from: 'd~pick.changes', valueType: 'number' },
    ])
  );
  // Bytes against a text: only the bytes are detected, the line diff reads them in their encoding
  const mixed = twoSides('bytes', 'text');
  expect(mixed.nodes['d~a~detect']).toBeDefined();
  expect(mixed.nodes['d~b~detect']).toBeUndefined();
  expect(mixed.wires).toEqual(
    expect.arrayContaining([
      { from: 'in.out', to: 'd~a~detect.in' },
      { from: 'in.out', to: 'd~diff.a' },
      { from: 'd~a~detect.encoding', to: 'd~diff.encodingA' },
      { from: 'in2.out', to: 'd~diff.b' },
    ])
  );
  expect(mixed.outputs).toEqual(
    expect.arrayContaining([{ port: 'o3', from: 'd~pick.changes', valueType: 'number' }])
  );
  // Two texts: Lines, nothing to detect or gate
  const texts = twoSides('text', 'text');
  expect(texts.nodes['d~bytes']).toBeUndefined();
  expect(Object.keys(texts.nodes).some(id => id.endsWith('~detect'))).toBe(false);
});
