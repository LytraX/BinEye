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
function actionsFor(places: { version: ChainDoc; chain: ListedChain; lineage: Lineage | null }) {
  const { version, chain, lineage } = places;
  return {
    instance: chainActions(words, {
      place: 'instance',
      version,
      nodeId: 'n1',
      lineage,
      readOnly: false,
    }),
    picker: chainActions(words, { place: 'picker', chain }),
    breadcrumb: chainActions(words, { place: 'breadcrumb', version, lineage, properties: noop }),
    library: chainActions(words, {
      place: 'library',
      version,
      uses: [],
      rename: noop,
      remove: noop,
      beforeDuplicate: noop,
      editing: false,
    }),
  };
}

const keys = (actions: ReturnType<typeof chainActions>) => actions.map(a => a.key);

it('offers document chain actions according to their four surfaces', () => {
  const { instance, picker, breadcrumb, library } = actionsFor({ version, chain, lineage });
  expect(keys(instance)).toEqual(['properties', 'rename', 'duplicate', 'add', 'export']);
  expect(keys(picker)).toEqual(['properties', 'duplicate', 'add', 'export', 'delete']);
  expect(keys(breadcrumb)).toEqual(['properties', 'duplicate', 'add', 'export']);
  expect(keys(library)).toEqual(['rename', 'duplicate', 'export', 'remove']);
});

it('offers built-in chain actions according to their four surfaces', () => {
  const builtIn = { ...version, id: 'encode.test.chain' };
  const entry: ListedChain = {
    ...chain,
    id: builtIn.id,
    version: builtIn,
    origin: 'builtIn',
    inDocument: [],
  };
  const { instance, picker, breadcrumb, library } = actionsFor({
    version: builtIn,
    chain: entry,
    lineage: null,
  });
  expect(keys(instance)).toEqual(['properties', 'duplicate', 'export']);
  expect(keys(picker)).toEqual(['properties', 'duplicate', 'export']);
  expect(keys(breadcrumb)).toEqual(['properties', 'duplicate', 'export']);
  expect(keys(library)).toEqual(['duplicate', 'export']);
});

it('explains why a read-only document chain cannot be renamed', () => {
  const actions = chainActions(words, {
    place: 'instance',
    version,
    nodeId: 'n1',
    lineage,
    readOnly: true,
  });
  expect(actions.find(a => a.key === 'rename')).toMatchObject({
    disabled: true,
    detail: 'tools.bitsmixer.chainEdit.renameReadOnlyShort',
    hint: 'tools.bitsmixer.chainEdit.renameReadOnly',
  });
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
    detail: 'tools.bitsmixer.library.place.renameEditingShort',
    hint: 'tools.bitsmixer.library.place.renameEditing',
  });
});

it('explains why a picker chain cannot be deleted right now', () => {
  const refusal = jest.spyOn(openChain, 'deleteRefusal');
  const t = (key: string, values?: Record<string, unknown>) =>
    [key, values?.count, values?.places]
      .filter(x => typeof x === 'number' || typeof x === 'string')
      .join(' ');
  const action = () => chainActions(t, { place: 'picker', chain }).find(a => a.key === 'delete');
  try {
    refusal.mockReturnValue({ kind: 'used', count: 1, places: ['Sheet 1'] });
    expect(action()).toMatchObject({
      disabled: true,
      detail: 'tools.bitsmixer.picker.chains.deleteUsedShort 1',
      hint: 'tools.bitsmixer.picker.chains.deleteUsed 1 Sheet 1',
    });
    refusal.mockReturnValue({ kind: 'open' });
    expect(action()).toMatchObject({
      disabled: true,
      detail: 'tools.bitsmixer.picker.chains.deleteOpenShort',
      hint: 'tools.bitsmixer.picker.chains.deleteOpen',
    });
  } finally {
    refusal.mockRestore();
  }
});
