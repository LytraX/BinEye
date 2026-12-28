import type { BmGraph } from './types';
import { ValueNeeds } from './value-needs';

const input = { type: 'input', value: { text: '' } } as const;
const op = { type: 'op', op: 'bits.logic.xor' } as const;
const boundary = (port: string) => ({ type: 'chainInput', port, valueType: 'bytes' }) as const;
const wire = (from: string, to: string) => ({ from, to });

/**
 * `one` gives `made`, `other` gives `rest`: the chain `c` works on each apart, and `inner` alone in it goes
 * nowhere. `inner` has a parameter that `size` is wired into
 */
const GRAPH: BmGraph = {
  nodes: {
    one: input,
    other: input,
    size: input,
    x: op,
    y: op,
    z: op,
    c: { type: 'chain', chain: 'h', params: {} },
  },
  wires: [
    wire('one.out', 'x.in'),
    wire('x.out', 'c.a'),
    wire('other.out', 'c.b'),
    wire('size.out', 'c.p'),
    wire('c.made', 'y.in'),
    wire('c.rest', 'z.in'),
  ],
  chains: {
    h: {
      id: 'h',
      nodes: { a: boundary('a'), b: boundary('b'), first: op, second: op, inner: op },
      wires: [wire('a.out', 'first.in'), wire('b.out', 'second.in'), wire('first.out', 'inner.in')],
      outputs: [
        { port: 'made', from: 'first.out', valueType: 'bytes' },
        { port: 'rest', from: 'second.out', valueType: 'bytes' },
      ],
      params: [{ id: 'p', targets: ['inner.key'] }],
    },
  },
};

const needs = new ValueNeeds(GRAPH);
const has = (node: string, other: string, port?: string, otherPort?: string) =>
  needs.has({ node, port }, { node: other, port: otherPort });

it('knows what comes before a node, not after it nor beside it', () => {
  expect([has('x', 'one'), has('y', 'one'), has('y', 'x', undefined, 'out')]).toEqual([
    true,
    true,
    true,
  ]);
  expect([has('one', 'x'), has('x', 'other'), has('x', 'x'), has('gone', 'x')]).toEqual([
    false,
    false,
    false,
    false,
  ]);
});

it('follows a chain’s output to what gives it', () => {
  expect([has('z', 'other'), has('z', 'one'), has('y', 'other')]).toEqual([true, false, false]);
  expect([has('y', 'c', undefined, 'made'), has('y', 'c', undefined, 'rest')]).toEqual([
    true,
    false,
  ]);
  expect([has('c', 'c/first', 'made'), has('c', 'c/first', 'rest')]).toEqual([true, false]);
});

it('follows a node inside an instance out of it', () => {
  expect([has('c/first', 'one'), has('c/first', 'other'), has('c/inner', 'c/first')]).toEqual([
    true,
    false,
    true,
  ]);
  // Its parameter, and a node that no output is made of
  expect([has('c/inner', 'size'), has('c/first', 'size'), has('y', 'c/inner')]).toEqual([
    true,
    false,
    false,
  ]);
});

it('takes the outputs of an op for one run, and those of an instance for several', () => {
  const same = (node: string) => needs.isSameRun({ node, port: 'made' }, { node, port: 'rest' });
  expect([same('x'), same('c')]).toEqual([true, false]);
});
