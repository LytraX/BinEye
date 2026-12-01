import * as openChain from '@/bitsmixer/stores/open-chain';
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
  ).toEqual(['properties', 'rename', 'duplicate', 'add', 'export', 'delete']);
  expect(keys(words, { place: 'picker', chain })).toEqual([
    'properties',
    'duplicate',
    'add',
    'export',
    'delete',
  ]);
  expect(keys(words, { place: 'breadcrumb', version, lineage, properties: noop })).toEqual([
    'properties',
    'duplicate',
    'add',
    'export',
    'delete',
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

it('explains unavailable built-in actions where they apply', () => {
  const builtIn = { ...version, id: 'encode.test.chain' };
  const picker = chainActions(words, {
    place: 'picker',
    chain: { ...chain, id: builtIn.id, version: builtIn, origin: 'builtIn' },
  });
  const instance = chainActions(words, {
    place: 'instance',
    nodeId: 'n1',
    version: builtIn,
    lineage: null,
    readOnly: true,
  });
  expect(picker.map(a => a.key)).toEqual(['properties', 'duplicate', 'export', 'delete']);
  const reason = { disabled: true, detail: 'tools.bitsmixer.chainEdit.builtInLabel' };
  expect(picker.find(a => a.key === 'delete')).toMatchObject(reason);
  expect(instance.find(a => a.key === 'rename')).toMatchObject(reason);
});

it('keeps the library rename visible with its reason while a card is being edited', () => {
  const actions = chainActions(words, {
    place: 'library',
    version,
    uses: [],
    rename: noop,
    remove: noop,
    beforeDuplicate: noop,
    editing: true,
  });
  expect(actions.find(a => a.key === 'rename')).toMatchObject({
    disabled: true,
    detail: 'tools.bitsmixer.library.place.renameEditing',
  });
});

it('gives the same use reason for document deletion wherever it is offered', () => {
  const refusal = jest.spyOn(openChain, 'deleteRefusal').mockReturnValue({
    kind: 'used',
    count: 1,
    places: ['Sheet 1'],
  });
  const t = (key: string, values?: Record<string, unknown>) =>
    key + (values ? ' ' + String(values.count) + ' ' + String(values.places) : '');
  try {
    const places: Parameters<typeof chainActions>[1][] = [
      { place: 'instance', version, nodeId: 'n1', lineage, readOnly: false },
      { place: 'breadcrumb', version, lineage, properties: noop },
      { place: 'picker', chain },
    ];
    for (const context of places) {
      expect(chainActions(t, context).find(a => a.key === 'delete')).toMatchObject({
        disabled: true,
        detail: 'tools.bitsmixer.picker.chains.deleteUsed 1 Sheet 1',
      });
    }
  } finally {
    refusal.mockRestore();
  }
});
