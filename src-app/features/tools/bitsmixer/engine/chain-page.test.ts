import type { BmChain, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { applyEdit, diffGraphs } from './graph-glue';
import { chainErrorTarget } from './chain-path';
import { valueKeys, windowValueKey } from './value-keys';

const definition: BmChain = {
  id: 'example',
  nodes: {
    source: { type: 'chainInput', port: 'i1', valueType: 'bytes' },
    reverse: { type: 'op', op: 'bytes.order.reverse' },
  },
  wires: [{ from: 'source.out', to: 'reverse.in' }],
  outputs: [{ port: 'o1', from: 'reverse.out', valueType: 'bytes' }],
  params: [{ id: 'p1', targets: ['reverse.unit'] }],
};

function graph(hash: string, chain: BmChain): BmGraph {
  return {
    chains: { [hash]: chain },
    nodes: {
      input: { type: 'input', value: { text: 'abcd' } },
      instance: { type: 'chain', chain: hash, params: {} },
      after: { type: 'op', op: 'bytes.order.reverse' },
    },
    wires: [
      { from: 'instance.o1', to: 'after.in' },
      { from: 'input.out', to: 'instance.i1' },
    ],
  };
}

it('installs a definition, changes an instance and its wires, then drops the old version', () => {
  const prev = graph('old', definition);
  prev.nodes.instance = { type: 'chain', chain: 'old', params: { p1: 2 } };
  const next = graph('new', { ...definition, params: [] });
  const edits = diffGraphs(prev, next);
  expect(edits[0]).toEqual({ setChain: { hash: 'new', chain: next.chains?.new } });
  expect(edits[1]).toHaveProperty('setNodeChain.chain', 'new');
  expect(edits.at(-1)).toEqual({ dropChain: 'old' });
  expect(edits.reduce(applyEdit, prev)).toEqual(next);
});

it('keys the instance outputs and inner windows separately, and invalidates downstream on edits', () => {
  const prev = graph('old', definition);
  const next = graph('old', definition);
  next.nodes.input = { type: 'input', value: { text: 'efgh' } };
  const a = valueKeys(prev);
  const b = valueKeys(next);
  expect(windowValueKey(a, 'instance', 'o1')).not.toBe(windowValueKey(a, 'instance', 'o2'));
  expect(windowValueKey(a, 'instance/reverse')).not.toBe(windowValueKey(b, 'instance/reverse'));
  expect(b.after).not.toBe(a.after);
});

it('resolves an error path to the definition to open and the node to focus', () => {
  expect(chainErrorTarget('n5', 'n5/n3/n2')).toEqual({
    instance: 'n5',
    path: 'n5/n3',
    node: 'n2',
  });
  expect(chainErrorTarget('n5', 'n5/n2')).toEqual({ instance: 'n5', path: 'n5', node: 'n2' });
  for (const path of [undefined, 'n50/n2', 'n5', 'n5//n2', 'n5/']) {
    expect(chainErrorTarget('n5', path)).toBeNull();
  }
});
