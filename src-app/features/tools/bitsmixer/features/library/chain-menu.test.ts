import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { Lineage } from '@shared/tools/bitsmixer/chain-lineage';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { chainActions } from './chain-menu';

const words = (key: string) => key;
const noop = () => undefined;
const body: ChainDoc = {
  id: 'ch-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  defVersion: 1,
  hash: '',
  history: [],
  card: { name: 'Chain' },
  inputs: [],
  outputs: [],
  params: [],
  pair: null,
  sheet: { nodes: [], edges: [] },
  sources: [],
  view: { zoom: 1, pan: { x: 0, y: 0 } },
};
const version = { ...body, hash: hashChain(body) };
const lineage = { case: 'notInLibrary', origin: 'document' } as Lineage;
const chain: ListedChain = {
  key: `chain:${version.id}`,
  id: version.id,
  origin: 'document',
  place: 'document',
  version,
  uses: [],
  inDocument: [version],
  lineage,
};
const keys = (...args: Parameters<typeof chainActions>) => chainActions(...args).map(a => a.key);

it('shares the chain actions and includes only actions applicable in each place', () => {
  expect(
    keys(words, { place: 'instance', version, nodeId: 'n1', lineage, readOnly: false })
  ).toEqual(['properties', 'rename', 'duplicate', 'add', 'export']);
  expect(keys(words, { place: 'picker', chain })).toEqual([
    'properties',
    'rename',
    'duplicate',
    'add',
    'export',
    'delete',
  ]);
  expect(keys(words, { place: 'breadcrumb', version, lineage, properties: noop })).toEqual([
    'properties',
    'rename',
    'duplicate',
    'add',
    'export',
  ]);
  expect(
    keys(words, {
      place: 'library',
      version,
      uses: [],
      rename: noop,
      remove: noop,
      beforeDuplicate: noop,
      editing: false,
    })
  ).toEqual(['rename', 'duplicate', 'export', 'remove']);
});

it('offers Properties, Duplicate and Export for a built-in chain', () => {
  const builtIn = { ...version, id: 'encode.test.chain' };
  expect(
    keys(words, {
      place: 'picker',
      chain: { ...chain, id: builtIn.id, version: builtIn, origin: 'builtIn' },
    })
  ).toEqual(['properties', 'duplicate', 'export']);
});
