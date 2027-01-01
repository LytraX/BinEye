import '@shared/i18n/init';
import { errorText, opTitle, registerOpTexts, setWireEndOfDiagnostic } from './ops';
import type { BmSheet, BmUiNode } from './projection/sheet';
import { wireEndText } from './wire-end-text';

registerOpTexts();

const at = { x: 0, y: 0 };
const input = (id: string, name?: string) => ({ id, ...at, kind: 'input', source: null, name });
const op = (id: string, name: string) => ({
  id,
  ...at,
  kind: 'op',
  op: name,
  params: {},
  forms: {},
});
const definition = {
  id: 'chain-1',
  hash: 'h',
  card: { name: 'Pack' },
  inputs: [{ port: 'i1', node: 'a' }],
  outputs: [{ port: 'o1', node: 'z' }],
  params: [],
  sheet: {
    nodes: [
      { id: 'a', type: 'chainInput', port: 'i1', valueType: 'bytes', order: 0, name: 'Data' },
      { id: 'z', type: 'chainOutput', port: 'o1', valueType: 'text', order: 1, name: 'Packed' },
    ],
    edges: [],
  },
};
const outer = { ...definition, id: 'chain-2', hash: 'outer', card: { name: 'Outer' } };
const sheet = {
  nodes: [
    input('n1', 'Text'),
    input('n2'),
    op('n3', 'list.join.join'),
    op('n4', 'bits.logic.xor'),
    { id: 'c', ...at, kind: 'chain', definition, params: {}, forms: {} },
    { id: 'd', ...at, kind: 'chain', definition: outer, params: {}, forms: {} },
  ],
  edges: [],
  chains: {
    names: { h: 'Pack', outer: 'Outer' },
    graph: {
      h: {
        id: 'chain-1',
        nodes: {
          a: { type: 'chainInput', port: 'i1', valueType: 'bytes' },
          n3: { type: 'op', op: 'encode.hex.encode' },
          j: { type: 'op', op: 'list.join.join' },
        },
        wires: [],
        outputs: [{ port: 'o1', from: 'n3.out', valueType: 'text' }],
        params: [],
      },
      outer: {
        id: 'chain-2',
        nodes: {
          a: { type: 'chainInput', port: 'i1', valueType: 'bytes' },
          n3: { type: 'chain', chain: 'h' },
          n4: { type: 'op', op: 'encode.hex.encode' },
        },
        wires: [],
        outputs: [{ port: 'o1', from: 'n3.o1', valueType: 'text' }],
        params: [],
      },
    },
  },
} as unknown as BmSheet;
const title = (node: BmUiNode) =>
  node.kind === 'chain'
    ? node.definition.card.name
    : 'name' in node && node.name
      ? node.name
      : node.kind === 'op'
        ? opTitle(node.op)
        : node.kind;
const end = (name: string, node?: string, definition?: string) =>
  wireEndText(sheet, name, node, title, definition);

it('names an end by its node’s title and its port’s label', () => {
  expect(end('n1.out', 'n3')).toBe('Text');
  expect(end('n3.in', 'n3')).toBe('Join · Items');
  expect(end('n4.key', 'n4')).toBe('XOR · Key');
  expect(end('n9.in', 'n9')).toBeUndefined();
});

it('names a chain’s own nodes by the chain, whatever the sheet has under the same id', () => {
  expect(end('n3.out', 'c', 'h')).toBe('Hex encode · Hex');
  expect(end('c/j.in', 'c/j')).toBe('Join · Items');
  expect(end('a.out', 'c', 'h')).toBe('Pack · Data');
  expect(end('n3.in', 'c')).toBe('Join · Items');
  expect(end('n3.in', 'c/j')).toBe('Hex encode · Bytes');
});

it('names a wire of a chain inside a chain by the chain that has it, whatever the outer one has', () => {
  expect(end('a.out', 'd', 'h')).toBe('Pack · Data');
  expect(end('n3.in', 'd', 'h')).toBe('Hex encode · Bytes');
  expect(end('n3.o1', 'd', 'outer')).toBe('Pack · Packed');
  expect(end('n4.in', 'd', 'outer')).toBe('Hex encode · Bytes');
  expect(end('o1', 'd', 'h')).toBe('Pack · Packed');
});

it('names what comes out of a chain by the chain and its output', () => {
  expect(end('c/n3.out', 'n3')).toBe('Pack · Packed');
  expect(end('d/n3/n3.out', 'n3')).toBe('Outer · Packed');
  expect(end('d/n3/n3.out', 'd/n4')).toBe('Pack · Packed');
  expect(end('c/n3.out', 'c/j')).toBe('Hex encode · Hex');
});

it('says a wire’s types in the sheet’s words', () => {
  setWireEndOfDiagnostic(end);
  const values = { from: 'n1.out', fromType: 'bytes', to: 'n3.in', toType: 'list' };
  expect(errorText({ key: 'engine.errors.graphTypeMismatch', values, node: 'n3' })).toBe(
    'Text gives bytes, and Join · Items takes a list'
  );
});

it('names an op this build doesn’t have by its id', () => {
  expect(opTitle('parse.json.future')).toBe('parse.json.future');
});

it('never says an inner name of the engine', () => {
  const said = (key: string, node: string) =>
    errorText({ key: `engine.errors.${key}`, values: { node, port: 'out' }, node });
  expect(said('graphUnknownNode', 'n3~a~detect')).toBe('The value couldn’t be read');
  expect(said('graphUnknownNode', 'n3')).toBe('The value couldn’t be read');
  expect(said('graphUnknownPort', 'n3~a~detect')).toBe('The value couldn’t be read');
});
