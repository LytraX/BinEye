/** An example's lists as the app's List node holds them: its text, an item a line */
import type { OpExample, OpSpec } from '../tools/bitsmixer/op-spec';
import type { Drawing } from './drawing';
import { exampleDocument } from './example-document';

type ListValue = Extract<OpExample['graph']['nodes'][string], { type: 'input' }>['value'] & {
  list: unknown;
};

/** The document of an example that is one list */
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
  const noOp = (id: string): OpSpec => {
    throw new Error(`no op ${id}`);
  };
  return exampleDocument('An op', example, drawing, noOp);
}

/** The List node's item type and text for an example's list */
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
