import type { BmChain, BmGraph } from '../../tools/bitsmixer/client/types';
import { opSpecs } from 'virtual:bitsmixer-ops';
import { nodesBefore } from './nodes-before';

const op = (name: string, rest: object = {}) => ({ type: 'op' as const, op: name, ...rest });
const value = { type: 'input' as const, value: { hex: '' } };
const boundary = (port: string) => ({
  type: 'chainInput' as const,
  port,
  valueType: 'bytes' as const,
});
const wire = (from: string, to: string) => ({ from, to });

/** x → a → A, y → b → B; b has a promoted parameter */
const twoWays: BmChain = {
  id: 'c',
  nodes: {
    ...{ x: boundary('x'), y: boundary('y') },
    ...{ a: op('hash.sha1.digest'), b: op('hash.sha1.digest') },
  },
  wires: [wire('x.out', 'a.in'), wire('y.out', 'b.in')],
  outputs: [
    { port: 'A', from: 'a.out', valueType: 'bytes' },
    { port: 'B', from: 'b.out', valueType: 'bytes' },
  ],
  params: [{ id: 'p', targets: ['b.size'] }],
};

const graphOf = (instance: object, chain: Partial<BmChain> = {}): BmGraph => ({
  nodes: {
    ...{ inX: value, inY: value, size: value },
    c: { type: 'chain', chain: 'c', params: {}, ...instance },
  },
  wires: [wire('inX.out', 'c.x'), wire('inY.out', 'c.y'), wire('size.out', 'c.p')],
  chains: { c: { ...twoWays, ...chain } },
});

const before = (graph: BmGraph, node: string, port: string) =>
  nodesBefore(graph, id => opSpecs.find(spec => spec.id === id), { node, port })
    .map(([path]) => path)
    .sort();

describe('nodesBefore', () => {
  it("leaves out what feeds only a chain's other output, inside it and outside", () => {
    expect(before(graphOf({}), 'c', 'A')).toEqual(['c', 'c/a', 'c/x', 'inX']);
    expect(before(graphOf({}), 'c', 'B')).toEqual(['c', 'c/b', 'c/y', 'inY', 'size']);
  });

  it("takes in what a repeated chain's next pass starts from", () => {
    const graph = graphOf({ repeat: { count: 2 } }, { pair: { from: 'x', to: 'B' } });
    expect(before(graph, 'c', 'A')).toContain('c/b');
  });

  it('follows only the input that a bypassed node passes on', () => {
    const chain = graphOf({ bypass: true }, { pair: { from: 'x', to: 'A' } });
    expect(before(chain, 'c', 'A')).toEqual(['c', 'inX']);
    const graph: BmGraph = {
      nodes: { data: value, key: value, mac: op('hash.hmac.digest', { bypass: true }) },
      wires: [wire('data.out', 'mac.in'), wire('key.out', 'mac.key')],
    };
    expect(before(graph, 'mac', 'out')).toEqual(['data', 'mac']);
  });
});
