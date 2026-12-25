/** What a bypassed chain passes on: its main input's value, or that input's default with no wire */
import { opSpecs } from 'virtual:bitsmixer-ops';
import type { BmChain } from '../client/types';
import { graphProjection } from './graph';
import { portRules } from './ports';
import type { BmSheet, BmUiNode } from './sheet';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => specs.get(id);
const { projectGraph } = graphProjection(specOf);
const { flowOf, missingInput, outputTypeOf, wireEmpty } = portRules(specOf);

const at = { x: 0, y: 0 };
const INNER = `sha256:${'1'.repeat(64)}`;
const OUTER = `sha256:${'2'.repeat(64)}`;
const main = { type: 'chainInput', id: 'i1', port: 'i1', valueType: 'bytes', order: 0, name: 'In' };
const definition = (defaulted: boolean, second: string) => ({
  hash: INNER,
  params: [],
  pair: { from: 'i1', to: 'o1' },
  sheet: {
    nodes: [
      { ...main, ...(defaulted ? { default: { form: 'hex', value: '01' } } : {}) },
      { type: 'chainOutput', id: 'o1', port: 'o1', valueType: 'bytes', order: 0, name: 'Out' },
      { type: 'chainOutput', id: 'o2', port: 'o2', valueType: second, order: 1, name: 'More' },
    ],
    edges: [],
  },
});
const boundary = (defaulted: boolean) => ({
  type: 'chainInput',
  port: 'i1',
  valueType: 'bytes',
  ...(defaulted ? { default: { hex: '01' } } : {}),
});
const graphs = (defaulted: boolean) =>
  ({
    [INNER]: {
      nodes: { i1: boundary(defaulted) },
      wires: [],
      outputs: [{ port: 'o1', from: 'i1.out', valueType: 'bytes' }],
      params: [],
      pair: { from: 'i1', to: 'o1' },
    },
    [OUTER]: {
      nodes: { i1: boundary(false), c: { type: 'chain', chain: INNER, params: {}, bypass: true } },
      wires: [],
      outputs: [{ port: 'o1', from: 'c.o1', valueType: 'bytes' }],
      params: [],
    },
  }) as unknown as Record<string, BmChain>;

const instance = (hash: string, defaulted: boolean, bypass: boolean, second = 'number') =>
  ({
    ...{ kind: 'chain', id: 'chain', params: {}, repeat: null, raw: { bypass }, ...at },
    definition: { ...definition(defaulted, second), hash },
  }) as unknown as BmUiNode;
const sheetOf = (chain: BmUiNode, defaulted: boolean, wired = false): BmSheet =>
  ({
    nodes: [
      { kind: 'input.list', id: 'items', source: 's', itemType: 'bytes', ...at },
      chain,
      { kind: 'op', id: 'after', op: 'bytes.order.reverse', params: {}, ...at },
    ],
    edges: [
      ...(wired
        ? [{ id: 'w', from: { node: 'items', port: 'out' }, to: { node: 'chain', port: 'i1' } }]
        : []),
      { id: 'a', from: { node: 'chain', port: 'o1' }, to: { node: 'after', port: 'in' } },
    ],
    chains: { graph: graphs(defaulted), names: {} },
  }) as unknown as BmSheet;

it.each([
  ['the default of its main input', INNER, true, true, null],
  ['nothing without one', INNER, false, true, 'i1'],
])('passes on %s', (_, hash, defaulted, bypass, missing) => {
  const sheet = sheetOf(instance(hash, defaulted, bypass), defaulted);
  expect(missingInput(sheet, 'chain')).toBe(missing);
  expect(wireEmpty(sheet, sheet.edges[0])).toBe(missing !== null);
});

it.each([true, false])('does so inside another chain, default: %s', defaulted => {
  const outer = {
    ...(instance(OUTER, true, false) as object),
    kind: 'chain',
  } as unknown as BmUiNode;
  const sheet = sheetOf(outer, defaulted);
  expect(wireEmpty(sheet, sheet.edges[0])).toBe(!defaulted);
});

it.each(['image', 'record', 'list<bytes>'])('passes a list on beside an output of %s', second => {
  const sheet = sheetOf(instance(INNER, false, true, second), false, true);
  expect(flowOf(sheet, 'chain').typing?.ok).toBe(true);
  expect(outputTypeOf(sheet, { node: 'chain', port: 'o1' })).toBe('list<bytes>');
  const graph = projectGraph(sheet, () => ({ text: '01' }));
  expect(graph.wires).toContainEqual({ from: 'items.out', to: 'chain.i1' });
});
