import '@i18n';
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
  outputs: [],
  params: [],
  sheet: {
    nodes: [
      { id: 'a', type: 'chainInput', port: 'i1', valueType: 'bytes', order: 0, name: 'Data' },
    ],
    edges: [],
  },
};
const sheet = {
  nodes: [
    input('n1', 'Text'),
    input('n2'),
    op('n3', 'list.join.join'),
    op('n4', 'bits.logic.xor'),
    { id: 'c', ...at, kind: 'chain', definition, params: {}, forms: {} },
  ],
  edges: [],
  chains: {
    names: { h: 'Pack' },
    graph: {
      h: {
        id: 'chain-1',
        nodes: {
          a: { type: 'chainInput', port: 'i1', valueType: 'bytes' },
          n3: { type: 'op', op: 'encode.hex.encode' },
          j: { type: 'op', op: 'list.join.join' },
        },
        wires: [],
        outputs: [],
        params: [],
      },
    },
  },
} as unknown as BmSheet;
const title = (node: BmUiNode) =>
  'name' in node && node.name ? node.name : node.kind === 'op' ? opTitle(node.op) : node.kind;
const end = (name: string, node?: string) => wireEndText(sheet, name, node, title);

it('names an end by its node’s title and its port’s label', () => {
  expect(end('n1.out', 'n3')).toBe('Text');
  expect(end('n3.in', 'n3')).toBe('Join · Items');
  expect(end('n4.key', 'n4')).toBe('XOR · Key');
  expect(end('n9.in', 'n9')).toBeUndefined();
});

it('names a chain’s own nodes by the chain, whatever the sheet has under the same id', () => {
  expect(end('n3.out', 'c')).toBe('Hex encode · Hex');
  expect(end('c/j.in', 'c/j')).toBe('Join · Items');
  expect(end('a.out', 'c')).toBe('Pack · Data');
  expect(end('n3.in', 'c/j')).toBe('Hex encode · Bytes');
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
