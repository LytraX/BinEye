import { hashChain, readChains } from '@shared/format/bitsmixer/chains';
import { createManifest } from '@shared/format/bitsmixer/new-document';
import type { ChainDoc, SheetDoc } from '@shared/format/bitsmixer/schema';
import { i18n } from '@i18n';
import { lostChainValues } from '@/bitsmixer/features/document/lost-values';
import { fromManifest } from '@/bitsmixer/features/document/manifest-glue';
import { projectGraph } from './graph-glue';

const xy = { x: 0, y: 0 };
const hash = 'sha256:' + '0'.repeat(64);
const wire = (from: string, to: string, out = 'out', input = 'in') => ({
  from: { node: from, port: out },
  to: { node: to, port: input },
});
const passThrough = (valueType: string, fallback: { form: string; value: unknown }) => ({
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
const instance = (id: string, d: Pick<ChainDoc, 'id' | 'hash'>) => ({
  id,
  type: 'chain' as const,
  chain: d.id,
  hash: d.hash,
  params: {},
  ...xy,
});

const malformed = [
  ['number', { form: 'number', value: 'not a number' }],
  ['list<number>', { form: 'list', value: '2\nno' }],
  ['list<bool>', { form: 'list', value: 'true\nmaybe' }],
  ['list<bytes>', { form: 'list', value: '00\nF' }],
] as const;

function sheet(id: string, nodes: SheetDoc['nodes']): SheetDoc {
  return { id, displayName: id, pan: xy, zoom: 1, nodes, edges: [] };
}

it.each(malformed)(
  'opens a sheet with an invalid %s default and keeps independent nodes in the graph',
  (type, fallback) => {
    const bad = passThrough(type, fallback);
    const unrelated = {
      id: 'reverse',
      type: 'op' as const,
      op: 'bytes.order.reverse',
      opVersion: 1,
      params: {},
      ...xy,
    };
    const { sheets } = fromManifest({
      ...createManifest(),
      sheets: [sheet('test', [instance('bad', bad), unrelated])],
      chains: [bad],
    });
    expect(sheets[0].nodes[0]).toMatchObject({
      kind: 'opaque',
      chainNotice: {
        values: { detail: expect.stringContaining('default must match the port type') },
      },
    });
    const graph = projectGraph(sheets[0]);
    expect(graph.chains).toBeUndefined();
    expect(graph.nodes).toEqual({
      reverse: expect.objectContaining({ type: 'op', op: unrelated.op }),
    });
  }
);

it('sends only versions reached by the shown sheet, including nested uses, with a malformed old version present', () => {
  const child = passThrough('bytes', { form: 'text', value: 'current' }) as unknown as ChainDoc;
  child.hash = hashChain(child);
  const old = { ...passThrough('number', malformed[0][1]), hash: 'sha256:' + 'a'.repeat(64) };
  const unrelated = passThrough('bytes', { form: 'text', value: 'other' }) as unknown as ChainDoc;
  unrelated.id = 'ch-' + '2'.repeat(32);
  unrelated.hash = hashChain(unrelated);
  const parent = {
    ...child,
    id: 'ch-' + '3'.repeat(32),
    sheet: {
      ...child.sheet,
      nodes: [...child.sheet.nodes, instance('nested', child)],
      edges: [wire('nested', 'out', 'o1')],
    },
  };
  parent.hash = hashChain(parent);
  const { sheets } = fromManifest({
    ...createManifest(),
    sheets: [
      sheet('first', [instance('used', parent)]),
      sheet('second', [instance('other', unrelated)]),
    ],
    chains: [old, parent, child, unrelated],
  });
  expect(Object.keys(sheets[0].chains?.graph ?? {})).toHaveLength(3);
  expect(Object.keys(projectGraph(sheets[0]).chains ?? {}).sort()).toEqual(
    [parent.hash, child.hash].sort()
  );
  expect(Object.keys(projectGraph(sheets[1]).chains ?? {})).toEqual([unrelated.hash]);
});

it('uses the localized chain title when the save guard finds a missing value', () => {
  const chain = passThrough('bytes', { form: 'text', value: 'default' }) as unknown as ChainDoc;
  chain.sheet.nodes.push({ id: 'input', type: 'input', source: 'data', ...xy });
  chain.sources.push({
    id: 'data',
    kind: 'data',
    kindVersion: 1,
    mode: 'inline',
    form: 'text',
    value: 'input',
  });
  chain.hash = hashChain(chain);
  const catalogue = readChains([chain]);
  const [entry] = catalogue.entries;
  if (!entry || !('definition' in entry)) throw new Error('The fixture must be readable');
  entry.definition.sources = [];
  i18n.addResource(
    'en',
    'translation',
    `tools.bitsmixer.chains.${chain.id}.title`,
    'Localized chain'
  );
  expect(lostChainValues(catalogue)).toEqual([
    { sheet: 'Localized chain', node: 'input', kind: 'input', source: 'data' },
  ]);
});
