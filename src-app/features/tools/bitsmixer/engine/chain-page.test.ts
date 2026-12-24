import type { BmChain, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { applyEdit, diffGraphs } from './graph-glue';
import { i18n } from '@i18n';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { canConnect, dropRefusal, missingInput } from '@/bitsmixer/stores/ports';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import {
  chainErrorTarget,
  chainErrorText,
  chainNameAt,
  chainPath,
} from '@shared/tools/bitsmixer/chain-path';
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

it('invalidates a value when only a nested definition becomes available under the same hash', () => {
  const outer: BmChain = {
    ...definition,
    nodes: { part: { type: 'chain', chain: 'inner', params: {} } },
  };
  const prev = graph('outer', outer);
  const next = { ...prev, chains: { ...prev.chains, inner: definition } };
  const a = valueKeys(prev);
  const b = valueKeys(next);
  expect(b.input).toBe(a.input);
  expect(b.instance).not.toBe(a.instance);
  expect(b.after).not.toBe(a.after);
});

const outerDoc = {
  id: 'ch-00000000000000000000000000000001',
  hash: 'outer',
  card: { name: 'Parcel' },
  params: [],
  sheet: {
    nodes: [
      {
        id: 'in',
        type: 'chainInput',
        port: 'i1',
        order: 0,
        valueType: 'bytes',
        name: 'PEM',
        default: { form: 'text', value: 'default' },
      },
      { id: 'out', type: 'chainOutput', port: 'o1', order: 0, valueType: 'bytes', name: 'Payload' },
    ],
  },
} as unknown as ChainDoc;

const instance = {
  id: 'instance',
  x: 0,
  y: 0,
  kind: 'chain' as const,
  definition: outerDoc,
  params: {},
  raw: {
    type: 'chain' as const,
    chain: outerDoc.id,
    hash: outerDoc.hash,
    id: 'instance',
    x: 0,
    y: 0,
    params: {},
  },
};

it('walks nested version hashes and uses the shipped title for each level and each error value', () => {
  const builtin = 'encode.proof.decoder';
  i18n.addResource(
    'en',
    'translation',
    'tools.bitsmixer.ops.encode.base64.decode.title',
    'Base64 decode'
  );
  i18n.addResource(
    'en',
    'translation',
    'tools.bitsmixer.engine.errors.chainUnknown',
    "This document doesn't have {{chain}} at this version"
  );
  i18n.addResource(
    'en',
    'translation',
    `tools.bitsmixer.chains.${builtin}.title`,
    'Localized decoder'
  );
  const sheet: BmSheet = {
    nodes: [instance],
    edges: [],
    chains: {
      names: { outer: 'Parcel', child: 'Saved decoder' },
      graph: {
        outer: {
          ...definition,
          id: outerDoc.id,
          nodes: { sub: { type: 'chain', chain: 'child', params: {} } },
        },
        child: {
          ...definition,
          id: builtin,
          nodes: { decode: { type: 'op', op: 'encode.base64.decode' } },
        },
      },
    },
  };
  expect(chainNameAt(sheet, 'child')).toBe('Localized decoder');
  expect(chainPath(sheet, 'instance', 'instance/sub/decode')?.titles).toEqual([
    'Parcel',
    'Localized decoder',
    'Base64 decode',
  ]);
  expect(
    chainErrorText(sheet, 'instance', {
      key: 'engine.errors.chainUnknown',
      node: 'instance/sub/decode',
      values: { chain: 'child', item: '2', items: '3000' },
    })
  ).toMatch(
    /^Item 2 of 3,000: Parcel \u203a Localized decoder \u203a Base64 decode: .*Localized decoder/
  );
});

it('connects the chain output, takes a list at a single-value port (the chain runs per item), and uses a default only with no wire', () => {
  const sheet: BmSheet = {
    nodes: [
      instance,
      { id: 'source', kind: 'file', source: null, x: 0, y: 0 },
      {
        id: 'list',
        kind: 'input.list',
        source: 'ls',
        itemType: 'bytes',
        mark: 'dot',
        group: 'none',
        as: 'automatic',
        x: 0,
        y: 0,
      },
      { id: 'op', kind: 'op', op: 'bytes.order.reverse', params: {}, x: 0, y: 0 },
    ],
    edges: [],
  };
  const input = { node: 'instance', port: 'i1' };
  const list = { node: 'list', port: 'out' };
  const from = { node: 'source', port: 'out' };
  expect(canConnect(sheet, { node: 'instance', port: 'o1' }, { node: 'op', port: 'in' })).toBe(
    true
  );
  expect(canConnect(sheet, from, input)).toBe(true);
  expect(dropRefusal(sheet, from, input)).toBeNull();
  expect(canConnect(sheet, list, input)).toBe(true);
  expect(dropRefusal(sheet, list, input)).toBeNull();
  expect(missingInput(sheet, 'instance', undefined, { source: () => false })).toBeNull();
  expect(
    missingInput({ ...sheet, edges: [{ from, to: input }] }, 'instance', undefined, {
      source: () => false,
    })
  ).toBe('i1');
  // Per item: each output a list of its type
  const perItem = { ...sheet, edges: [{ from: list, to: input }] };
  expect(outputTypeOf(perItem, { node: 'instance', port: 'o1' })).toBe('list<bytes>');
  expect(missingInput(perItem, 'instance', undefined, { source: () => true })).toBeNull();
});

it('takes a list on a port with a localized label, with no refusal to name it', () => {
  const id = 'encode.proof.labels';
  const chain = { ...instance, definition: { ...outerDoc, id } };
  const port = { port: 'i1', name: 'PEM' };
  i18n.addResource(
    'en',
    'translation',
    'tools.bitsmixer.chains.encode.proof.labels.ports.i1.label',
    'Localized input'
  );
  expect(chainPortLabel(chain.definition, port, 'en')).toBe('Localized input');
  expect(chainPortLabel(chain.definition, { port: 'o1', name: 'Payload' }, 'en')).toBe('Payload');
  const list = {
    kind: 'input.list',
    id: 'list',
    itemType: 'bytes',
    source: 'ls',
    mark: 'dot',
    group: 'none',
    as: 'automatic',
    x: 0,
    y: 0,
  } as const;
  expect(
    dropRefusal(
      { nodes: [chain, list], edges: [] },
      { node: list.id, port: 'out' },
      { node: chain.id, port: 'i1' }
    )
  ).toBeNull();
});
