/** An example's lists as the app's List node holds them: its text, an item a line */
import type { OpExample, OpSpec, OpTexts } from '../tools/bitsmixer/op-spec';
import type { Drawing, DrawnOp } from './drawing';
import { exampleDocument } from './example-document';

type ListValue = Extract<OpExample['graph']['nodes'][string], { type: 'input' }>['value'] & {
  list: unknown;
};

function listDocument(list: ListValue['list']) {
  const example = {
    id: 'one',
    source: 'by hand',
    graph: { nodes: { items: { type: 'input', value: { list } } }, wires: [] },
    steps: [],
  } as unknown as OpExample;
  const drawing = {
    tool: 'bitsmixer',
    nodes: [{ id: 'items', kind: 'input', title: 'Items' }],
    wires: [],
  } as unknown as Drawing;
  const noOp = (id: string): DrawnOp => {
    throw new Error(`no op ${id}`);
  };
  return exampleDocument('An op', example, drawing, noOp);
}

function listNode(list: ListValue['list']) {
  const { sheets, sources } = listDocument(list);
  const node = sheets[0].nodes[0] as unknown as { type: string; itemType: string };
  const source = sources[0] as unknown as { form: string; value: string };
  return [node.type, node.itemType, source.form, source.value];
}

it('a list of numbers or bools is written in words', () => {
  const numbers = [
    { hex: '000008000a' },
    { hex: '00010800ff' },
    { hex: '010140000000000000003440' },
  ];
  expect(listNode({ type: 'number', items: numbers })).toEqual([
    'listInput',
    'number',
    'text',
    '10\n-1\n20.0',
  ]);
  const bools = [{ hex: '01' }, { hex: '00' }];
  expect(listNode({ type: 'bool', items: bools })[3]).toBe('true\nfalse');
});

it('a List node has the width that its place in the sheet counts on', () => {
  const { sheets } = listDocument({ type: 'text', items: [{ text: 'a' }] });
  expect(sheets[0].nodes[0]).toMatchObject({ type: 'listInput', width: 440 });
});

it('a list of bytes is in hex, however the example writes it', () => {
  expect(listNode({ type: 'bytes', items: [{ text: 'é' }, { text: 'z' }] })[3]).toBe('c3a9\n7a');
  expect(listNode({ type: 'bytes', items: [{ hex: 'ff00' }] })[3]).toBe('ff00');
});

it('an empty last item keeps its line, and an empty list has none', () => {
  expect(listNode({ type: 'text', items: [{ text: 'a' }, { text: '' }] })[3]).toBe('a\n\n');
  expect(listNode({ type: 'text', items: [{ text: '' }] })[3]).toBe('\n');
  expect(listNode({ type: 'text', items: [] })[3]).toBe('');
});

it('a value that no input node gives is refused', () => {
  expect(() => listNode({ type: 'text', items: [{ text: 'a\nb' }] })).toThrow(
    '"one": the input items: a List node has an item a line'
  );
});

it('a wire that passes a node goes around it by a Reroute', () => {
  const op = (id: string, inputs: string[]) =>
    ({
      id,
      version: 1,
      inputs: inputs.map(port => ({ id: port, type: 'text' })),
      outputs: [{ id: 'out', type: 'text' }],
      params: [],
    }) as unknown as OpSpec;
  const specs = [op('a.test', ['in']), op('a.pick', ['in', 'keep'])];
  const example = {
    id: 'one',
    source: 'by hand',
    graph: {
      nodes: {
        text: { type: 'input', value: { text: 'a', valueType: 'text' } },
        test: { type: 'op', op: 'a.test', opVersion: 1 },
        pick: { type: 'op', op: 'a.pick', opVersion: 1 },
      },
      wires: [
        { from: 'text.out', to: 'test.in' },
        { from: 'text.out', to: 'pick.in' },
        { from: 'test.out', to: 'pick.keep' },
      ],
    },
    steps: [],
  } as unknown as OpExample;
  const nodes = [
    { id: 'text', kind: 'input', title: 'Text' },
    { id: 'test', kind: 'op', title: 'Test' },
    { id: 'pick', kind: 'op', title: 'Pick' },
  ];
  const drawing = { tool: 'bitsmixer', nodes, wires: [] } as unknown as Drawing;
  const [sheet] = exampleDocument('An op', example, drawing, id => ({
    spec: specs.find(spec => spec.id === id) as OpSpec,
    texts: {} as OpTexts,
  })).sheets;
  const ends = sheet.edges.map(({ from, to }) => `${from.node} ${to.node}`);
  expect(ends.sort()).toEqual(['reroute1 pick', 'test pick', 'text reroute1', 'text test']);
  const at = (id: string) => sheet.nodes.find(node => node.id === id) as { x: number; y: number };
  // Its wire from the text is the flatter one: it goes over the node, and down after it
  expect(at('reroute1').x + 32).toBe(at('test').x + 300);
  expect(at('reroute1').y + 32).toBeLessThan(at('test').y);
});

it('a list is shown whole, in a Tree view', () => {
  const example = {
    id: 'one',
    source: 'by hand',
    graph: {
      nodes: { items: { type: 'input', value: { list: { type: 'text', items: [] } } } },
      wires: [],
    },
    steps: [],
  } as unknown as OpExample;
  const result = (id: string, type: string) => ({
    id,
    kind: 'result',
    title: id,
    inputs: [{ id: 'in', label: '', type, words: '' }],
    value: { form: 'text', text: 'a\nb' },
  });
  const drawing = {
    tool: 'bitsmixer',
    nodes: [result('all', 'list<text>'), result('one', 'text')],
    wires: [],
  } as unknown as Drawing;
  const [{ nodes }] = exampleDocument('An op', example, drawing, () => ({}) as DrawnOp).sheets;
  const kinds = nodes.map(node => (node as unknown as { monitorType: string }).monitorType);
  expect(kinds).toEqual(['tree', 'text']);
});

it('what an op feeds stands clear of it, however wide its choices make it', () => {
  const spec = {
    id: 'a.wide',
    version: 1,
    inputs: [],
    outputs: [{ id: 'out', type: 'text' }],
    params: [{ id: 'set', type: 'enum', values: ['one'], default: 'one', control: 'choice' }],
  } as unknown as OpSpec;
  const documentOf = (choice: string) => {
    const texts = {
      params: { set: { label: 'Set', values: { one: choice } } },
    } as unknown as OpTexts;
    const example = {
      id: 'one',
      source: 'by hand',
      graph: { nodes: { op: { type: 'op', op: 'a.wide', opVersion: 1 } }, wires: [] },
      steps: [],
    } as unknown as OpExample;
    const drawing = {
      tool: 'bitsmixer',
      nodes: [
        { id: 'op', kind: 'op', title: 'Wide' },
        {
          id: 'result',
          kind: 'result',
          title: 'Result',
          inputs: [{ id: 'in', label: '', type: 'text', words: '' }],
          value: { form: 'text', text: 'a' },
        },
      ],
      wires: [{ from: { node: 'op', port: 'out' }, to: { node: 'result', port: 'in' } }],
    } as unknown as Drawing;
    const [{ nodes }] = exampleDocument('An op', example, drawing, () => ({ spec, texts })).sheets;
    const x = (id: string) => (nodes.find(node => node.id === id) as { x: number }).x;
    return x('result') - x('op');
  };
  expect(documentOf('Short')).toBe(300 + 90);
  // 65 letters take the app's node to 604 px
  expect(documentOf('m'.repeat(65))).toBeGreaterThan(604 + 40);
});
