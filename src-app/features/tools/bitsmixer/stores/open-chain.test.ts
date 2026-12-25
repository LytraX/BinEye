import '@i18n';
import { chainHistory, chainsForWrite, chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { parseManifest } from '@shared/format/bitsmixer/parse';
import { serializeManifest } from '@shared/format/bitsmixer/serialize';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';
import { chainsForManifest, useChainsStore } from './chains';
import { addToLibrary, addVersions } from '@/bitsmixer/features/library/library-actions';
import {
  cantReadWhy,
  exportManifest,
  exportName,
  importable,
} from '@/bitsmixer/features/library/chain-files';
import {
  olderInners,
  showInstance,
  planUpdate,
  updateInner,
  whereUsed,
  writeCard,
} from '@/bitsmixer/features/library/library-place-actions';
import { readLibrary, useLibraryStore } from './library-store';
import { duplicateChain } from './chain-actions';
import * as builtinVersionsModule from './builtin-versions';
import { libraryItems } from '@/bitsmixer/features/library/chain-menu';
import { lineageOf } from '@shared/tools/bitsmixer/chain-lineage';
import * as libraryModule from '@/bitsmixer/features/library';
import * as checkModule from '@/bitsmixer/features/library/chain-checks';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useDocStore } from './doc-store';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { useSourceStore } from './source-store';
import { unsetSourceEverywhere } from './sheets-store';
import * as chainEdit from '@shared/tools/bitsmixer/chain-edit';
import { usePinDrafts, versionViewKey } from './pin-drafts';
import {
  chainInputEnd,
  bringVersions,
  openAlone,
  commitPendingTyping,
  editVersion,
  takeVersionFor,
  tabInstancesOf,
  copyOffered,
  onChainViewChanged,
  setWireSource,
  settle,
  engineScope,
  goTo,
  newChain,
  openInstance,
  openPath,
  copyHere,
  deleteChain,
  deleteRefusal,
  isScopedSource,
  scratchSource,
  dropScratch,
  useOpenChain,
  usesOf,
  type InstancePlace,
} from './open-chain';

const xy = (x = 0, y = 0) => ({ x, y });
const edge = (from: string, to: string, port = 'out', receiver = 'in') => ({
  from: { node: from, port },
  to: { node: to, port: receiver },
});
const chainId = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;

function definition(
  n: number,
  name: string,
  inner: ChainDoc['sheet']['nodes'],
  edges: ChainDoc['sheet']['edges'],
  extra: Partial<ChainDoc> = {}
): ChainDoc {
  const nodes: ChainDoc['sheet']['nodes'] = [
    {
      id: 'c1',
      type: 'chainInput',
      port: 'i1',
      name: 'Data',
      order: 0,
      valueType: 'bytes',
      ...xy(),
    },
    ...inner,
    {
      id: 'c2',
      type: 'chainOutput',
      port: 'o1',
      name: 'Out',
      order: 0,
      valueType: 'bytes',
      ...xy(600),
    },
  ];
  const d: ChainDoc = {
    id: chainId(n),
    defVersion: 1,
    hash: '',
    history: ['sha256:' + 'f'.repeat(64)],
    card: { name },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: { nodes, edges },
    sources: [],
    view: { zoom: 1, pan: xy() },
    ...extra,
  };
  return { ...d, hash: hashChain(d) };
}

const reverse = (id = 'rev') => ({
  id,
  type: 'op' as const,
  op: 'bytes.order.reverse',
  params: { unit: 1 },
  ...xy(300),
});
const instance = (d: ChainDoc, id: string) => ({
  id,
  type: 'chain' as const,
  chain: d.id,
  hash: d.hash,
  params: {},
  ...xy(),
});
const hex = (id: string) => ({
  id,
  type: 'monitor' as const,
  monitorType: 'hex',
  width: 300,
  height: 100,
  ...xy(),
});

const tag = definition(3, 'Tag', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
const tagOther = definition(
  3,
  'Tag',
  [reverse(), reverse('rev2')],
  [edge('c1', 'rev'), edge('rev', 'rev2'), edge('rev2', 'c2')]
);
const inner = definition(1, 'Base64 part', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
const outer = definition(
  2,
  'Strip PEM and decode',
  [instance(inner, 'part')],
  [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
);
const unused = definition(70, 'Unused here', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
const builtIn = (() => {
  const d = definition(9, 'Reverse to hex', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
  const b = {
    ...d,
    id: 'encode.fixture.reverse-hex',
    card: { name: 'Reverse to hex', category: 'encode' as const, colour: null },
  };
  return { ...b, hash: hashChain(b) };
})();

function load(): void {
  const manifest = {
    tool: 'bitsmixer',
    version: 1,
    id: 'doc-' + '1'.repeat(32),
    sources: [],
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1,
        pan: xy(),
        nodes: [
          instance(tag, 'n10'),
          instance(tag, 'n11'),
          instance(tag, 'n12'),
          instance(tagOther, 'n13'),
          instance(outer, 'n5'),
          instance(builtIn, 'n6'),
          hex('hx'),
        ],
        edges: [edge('n11', 'hx', 'o1')],
      },
      {
        id: 'sheet-2',
        displayName: 'Sheet 2',
        zoom: 1,
        pan: xy(),
        nodes: [instance(tag, 'n20'), hex('hx2')],
        edges: [edge('n20', 'hx2', 'o1')],
      },
    ],
    chains: [tag, tagOther, outer, inner, builtIn],
  } as unknown as ManifestDoc;
  const read = fromManifest(manifest);
  goTo(0);
  useChainsStore.getState().loadRead(chainsOf(manifest.chains));
  useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
}

const hashOf = (nodes: { id: string; kind: string }[], id: string) => {
  const n = nodes.find(x => x.id === id) as { definition?: ChainDoc } | undefined;
  return n?.definition?.hash;
};
const sheet = (id: string) => allSheets().find(s => s.id === id)?.nodes ?? [];

beforeEach(() => {
  load();
  useDocStore.getState().set({ message: null });
});

describe('an edit inside an instance', () => {
  it('moves every instance of the version, on every sheet, and no other', () => {
    expect(usesOf(tag)).toBe(4);
    expect(openInstance('n11')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    const versions = useChainsStore.getState().versions.filter(v => v.id === tag.id);
    // The old version went (nothing names it); tagOther, another version of the id, stays
    expect(versions.map(v => v.hash).sort()).toEqual(
      [useOpenChain.getState().levels[0].chain.hash, tagOther.hash].sort()
    );
    const now = useOpenChain.getState().levels[0].chain.hash;
    expect(now).not.toBe(tag.hash);
    goTo(0);
    for (const id of ['n10', 'n11', 'n12']) expect(hashOf(sheet('sheet-1'), id)).toBe(now);
    expect(hashOf(sheet('sheet-2'), 'n20')).toBe(now);
    expect(hashOf(sheet('sheet-1'), 'n13')).toBe(tagOther.hash);
    const edited = useChainsStore.getState().versions.find(v => v.hash === now) as ChainDoc;
    expect(edited.history).toEqual([tag.hash, ...tag.history]);
  });

  it('keeps a change of layout in the same version', () => {
    openInstance('n10');
    useSheetStore.getState().moveNode('rev', 333, 44);
    expect(useOpenChain.getState().levels[0].chain.hash).toBe(tag.hash);
    goTo(0);
    const n = sheet('sheet-1').find(x => x.id === 'n12') as { definition: ChainDoc };
    expect(n.definition.hash).toBe(tag.hash);
    expect(n.definition.sheet.nodes.find(x => x.id === 'rev')).toMatchObject({ x: 333, y: 44 });
  });

  it('gives the outer definition a new version when an inner one changes', () => {
    expect(openPath('n5/part')).toBe(true);
    expect(useOpenChain.getState().levels.map(l => l.instance)).toEqual(['n5', 'part']);
    expect(engineScope().prefix).toBe('n5/part/');
    useSheetStore.getState().setParam('rev', 'unit', 4);
    const [outerLevel, innerLevel] = useOpenChain.getState().levels;
    expect(innerLevel.chain.hash).not.toBe(inner.hash);
    expect(outerLevel.chain.hash).not.toBe(outer.hash);
    const outerNow = useChainsStore
      .getState()
      .versions.find(v => v.hash === outerLevel.chain.hash) as ChainDoc;
    expect(outerNow.history).toEqual([outer.hash, ...outer.history]);
    expect(outerNow.sheet.nodes.find(n => n.id === 'part')).toMatchObject({
      hash: innerLevel.chain.hash,
    });
    goTo(0);
    expect(hashOf(sheet('sheet-1'), 'n5')).toBe(outerLevel.chain.hash);
  });

  it('drops the wires on a removed port from every instance, saying so', () => {
    openInstance('n11');
    useSheetStore.getState().removeNode('c2');
    goTo(0);
    expect(useSheetStore.getState().edges.some(e => e.from.node === 'n11')).toBe(false);
    expect(sheet('sheet-2').length).toBe(2);
    expect(allSheets()[1].edges).toEqual([]);
    const message = useDocStore.getState().message?.text ?? '';
    expect(message).toContain('Hex view ← Out');
    expect(message).toContain('Sheet 2');
  });
});

describe('Use a copy here', () => {
  it('gives the instance a new lineage and keeps the others on the old version', () => {
    openInstance('n11');
    copyHere();
    const level = useOpenChain.getState().levels[0];
    expect(level.chain.id).toMatch(/^ch-[0-9a-f]{32}$/);
    expect(level.chain.id).not.toBe(tag.id);
    const copy = useChainsStore.getState().versions.find(v => v.id === level.chain.id) as ChainDoc;
    expect(copy.card.name).toBe('Tag copy');
    expect(copy.history).toEqual([]);
    // Editing goes on in the copy, its base the copy
    useSheetStore.getState().setParam('rev', 'unit', 8);
    const edited = useOpenChain.getState().levels[0].chain;
    const version = useChainsStore
      .getState()
      .versions.find(v => v.hash === edited.hash && v.id === edited.id) as ChainDoc;
    // The first edit records the copy's base
    expect(version.history).toEqual(chainHistory(copy.hash, copy.history));
    goTo(0);
    const nodes = sheet('sheet-1') as { id: string; definition?: ChainDoc }[];
    expect(nodes.find(n => n.id === 'n11')?.definition?.id).toBe(edited.id);
    for (const id of ['n10', 'n12'])
      expect(nodes.find(n => n.id === id)?.definition?.hash).toBe(tag.hash);
  });

  it('puts everything back when the outer definition refuses the copy', async () => {
    expect(openPath('n5/part')).toBe(true);
    const versions = useChainsStore.getState().versions;
    const { levels, above } = useOpenChain.getState();
    const refusal = { key: 'tools.bitsmixer.chainEdit.refused.depth' as const, values: {} };
    const spy = jest.spyOn(chainEdit, 'commitRefusal').mockReturnValueOnce(refusal);
    copyHere();
    spy.mockRestore();
    expect(useChainsStore.getState().versions.map(v => `${v.id} ${v.hash}`)).toEqual(
      versions.map(v => `${v.id} ${v.hash}`)
    );
    expect(useOpenChain.getState().levels).toEqual(levels);
    expect(useOpenChain.getState().above).toEqual(above);
    expect(useOpenChain.getState().refusal).toEqual(refusal);
    // The refused action's task over: the next test's refusals are actions of their own
    await new Promise(r => setTimeout(r, 0));
  });

  it('uses the next name after a library copy and a document duplicate', () => {
    const original = useLibraryStore.getState().entries;
    const libraryCopy = { ...tagOther, card: { name: 'Tag copy' } };
    useLibraryStore.setState({
      entries: [{ id: libraryCopy.id, ok: true, chain: libraryCopy, uses: [], revision: 'copy' }],
    });
    try {
      expect(duplicateChain(tag)).toBe(true);
      expect(useChainsStore.getState().versions.some(v => v.card.name === 'Tag copy 2')).toBe(true);
      goTo(0);
      openInstance('n11');
      expect(useOpenChain.getState().levels[0].chain.id).toBe(tag.id);
      copyHere();
      const level = useOpenChain.getState().levels[0];
      expect(useChainsStore.getState().versions.find(v => v.id === level.chain.id)).toMatchObject({
        card: { name: 'Tag copy 3' },
        history: [],
      });
    } finally {
      useLibraryStore.setState({ entries: original });
    }
  });

  it('makes a built-in chain the document’s with an independent history', () => {
    openInstance('n6');
    copyHere();
    const level = useOpenChain.getState().levels[0];
    const copy = useChainsStore.getState().versions.find(v => v.id === level.chain.id) as ChainDoc;
    expect(copy.id).toMatch(/^ch-/);
    expect(copy.history).toEqual([]);
    expect(copy.card.name).toBe('Reverse to hex copy');
  });
});

describe('refusals', () => {
  it('a built-in chain is read-only: an edit is refused and flashes once', () => {
    openInstance('n6');
    const before = useSheetStore.getState().nodes;
    const flash = useOpenChain.getState().flash;
    useSheetStore.getState().moveNode('rev', 999, 999);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    expect(
      useSheetStore.getState().connect({ node: 'c1', port: 'out' }, { node: 'c2', port: 'in' })
    ).toBe(false);
    expect(useSheetStore.getState().addNode({ kind: 'monitor.hex' }, xy())).toBe('');
    expect(useSheetStore.getState().nodes).toBe(before);
    // The four refused actions came in one task: one flash
    expect(useOpenChain.getState().flash).toBe(flash + 1);
    // Selecting still works
    useSheetStore.getState().select('rev', false);
    expect(useSheetStore.getState().selected).toEqual(['rev']);
  });

  it('a built-in chain keeps its nodes when several are deleted, and flashes once', async () => {
    await new Promise(r => setTimeout(r, 0));
    openInstance('n6');
    const { nodes, edges } = useSheetStore.getState();
    const flash = useOpenChain.getState().flash;
    const ids = nodes.map(node => node.id);
    ids.forEach(id => useSheetStore.getState().select(id, true));
    useSheetStore.getState().removeNodes(ids);
    expect(useSheetStore.getState()).toMatchObject({ nodes, edges, selected: ids });
    expect(useOpenChain.getState().flash).toBe(flash + 1);
  });

  it('a File node inside a definition is refused in words, the sheet as it was', () => {
    openInstance('n10');
    const before = useSheetStore.getState().nodes;
    useSheetStore.getState().addNode({ kind: 'file' }, xy());
    expect(useSheetStore.getState().nodes).toBe(before);
    expect(useOpenChain.getState().refusal?.key).toBe('tools.bitsmixer.chainEdit.refused.file');
    expect(useOpenChain.getState().levels[0].chain.hash).toBe(tag.hash);
  });
});

describe('ports and New chain', () => {
  it('gives a new port the next id never used in the chain, last in the order', () => {
    openInstance('n10');
    const a = useSheetStore.getState().addNode({ kind: 'chainInput' }, xy());
    const raw = (id: string) =>
      (
        useSheetStore.getState().nodes.find(n => n.id === id) as {
          raw: { port: string; order: number };
        }
      ).raw;
    expect(raw(a)).toMatchObject({ port: 'i2', order: 1 });
    useSheetStore.getState().removeNode(a);
    const b = useSheetStore.getState().addNode({ kind: 'chainInput' }, xy());
    expect(raw(b).port).toBe('i3');
  });

  it('sets a Chain input’s type from its first wire', () => {
    openInstance('n10');
    const id = useSheetStore.getState().addNode({ kind: 'chainInput' }, xy());
    const n = useSheetStore.getState().addNode({ kind: 'op', op: 'text.case.change' }, xy());
    expect(
      useSheetStore.getState().connect({ node: id, port: 'out' }, { node: n, port: 'in' })
    ).toBe(true);
    const raw = (
      useSheetStore.getState().nodes.find(x => x.id === id) as { raw: { valueType: string } }
    ).raw;
    expect(raw.valueType).toBe('text');
  });

  it('New chain opens an empty definition on its own, with one input and one output', () => {
    newChain();
    const { levels } = useOpenChain.getState();
    expect(levels).toHaveLength(1);
    expect(levels[0].instance).toBeNull();
    expect(useSheetStore.getState().nodes.map(n => n.kind)).toEqual(['chainInput', 'chainOutput']);
    expect(engineScope()).toMatchObject({ alone: true, prefix: '' });
    // The tab's sheet is what the document writes meanwhile
    expect(allSheets()[0].nodes.some(n => n.id === 'n10')).toBe(true);
  });

  it('a tab switch leaves the definition', () => {
    openInstance('n10');
    useSheetsStore.getState().select('sheet-2');
    expect(useOpenChain.getState().levels).toEqual([]);
    expect(useSheetStore.getState().nodes.map(n => n.id)).toEqual(['n20', 'hx2']);
  });
});

describe('what a commit tells and keeps', () => {
  it('commits a typed constant when the document reads it, and tells the document', () => {
    openInstance('n10');
    const id = useSheetStore.getState().addNode({ kind: 'input' }, xy());
    const source = (useSheetStore.getState().nodes.find(n => n.id === id) as { source: string })
      .source;
    useSourceStore.getState().put(source, {
      ref: {
        id: source,
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: '414243',
      },
      state: 'ready',
      value: { hex: '414243' },
      size: 3,
    });
    // Typing waits for its pause; the document's read commits it at once
    const before = useOpenChain.getState().levels[0].chain.hash;
    commitPendingTyping();
    const after = useOpenChain.getState().levels[0].chain.hash;
    expect(after).not.toBe(before);
    const version = useChainsStore.getState().versions.find(v => v.hash === after) as ChainDoc;
    expect(version.sources.map(s => (s as { value: string }).value)).toContain('414243');
  });

  it('keeps a pan inside a document chain with it, as a view change only', () => {
    openInstance('n10');
    const viewed = jest.fn();
    const offViewed = onChainViewChanged(viewed);
    useSheetStore.getState().setViewport({ x: 40, y: 50, zoom: 1.5 });
    goTo(0);
    expect(viewed).toHaveBeenCalled();
    const version = useChainsStore.getState().versions.find(v => v.hash === tag.hash) as ChainDoc;
    expect(version.view).toMatchObject({ zoom: 1.5, pan: { x: 40, y: 50 } });
    // With a real edit, the view goes with it
    openInstance('n10');
    useSheetStore.getState().moveNode('rev', 12, 34);
    offViewed();
  });

  it('never shows the document a definition’s own source going as its own', () => {
    openInstance('n10');
    useSheetStore.getState().addNode({ kind: 'input' }, xy());
    const field = scratchSource();
    useSourceStore.getState().put(field, {
      ref: { id: field, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
      state: 'ready',
      value: { hex: '78' },
      size: 1,
    });
    const unscoped: string[] = [];
    const off = useSourceStore.subscribe((now, before) => {
      for (const id of Object.keys(before.sources))
        if (!now.sources[id] && !isScopedSource(id)) unscoped.push(id);
    });
    dropScratch(field);
    goTo(0);
    off();
    expect(unscoped).toEqual([]);
  });

  it('keeps a version only an unreadable entry names', () => {
    // An older version of tag, named only by an unreadable entry
    const older0 = {
      ...tag,
      sheet: { ...tag.sheet, nodes: [...tag.sheet.nodes, reverse('extra')] },
    };
    const older = { ...older0, hash: hashChain(older0) };
    const latest = { ...tag, history: [older.hash] };
    const unreadable = {
      id: chainId(7),
      defVersion: 99,
      hash: 'x',
      sheet: { nodes: [instance(older, 'u')] },
    };
    useChainsStore.setState({ versions: [older, latest], unreadable: [unreadable], bases: {} });
    settle();
    expect(useChainsStore.getState().versions.some(v => v.hash === older.hash)).toBe(true);
    // With nothing naming it, the older version goes; the chain's latest stays
    useChainsStore.setState({ unreadable: [] });
    settle();
    expect(useChainsStore.getState().versions.map(v => v.hash)).toEqual([latest.hash]);
  });

  it('drops older versions nothing uses when a tab stops using them, the latest kept', () => {
    openInstance('n10');
    useSheetStore.getState().setParam('rev', 'unit', 2);
    const latest = useOpenChain.getState().levels[0].chain.hash;
    goTo(0);
    for (const id of ['n10', 'n11', 'n12', 'n13']) useSheetStore.getState().removeNode(id);
    useSheetsStore.getState().close('sheet-2');
    settle();
    const tags = useChainsStore.getState().versions.filter(v => v.id === tag.id);
    // The edited version names the old one in its history: the old one goes. tagOther is
    // another latest version of the same id (they diverged): it stays
    expect(tags.map(v => v.hash).sort()).toEqual([latest, tagOther.hash].sort());
  });
});

describe('built-in chains', () => {
  it('keeps a built-in chain view free and uncommitted, one flash per action', async () => {
    // A refusal of an earlier test's task is over
    await new Promise(r => setTimeout(r, 0));
    openInstance('n6');
    const flash = useOpenChain.getState().flash;
    useSheetStore.getState().setViewport({ x: 40, y: 50, zoom: 2 });
    useSheetStore.getState().setAdvanced('rev', true);
    expect(useSheetStore.getState().viewport.zoom).toBe(2);
    expect(useChainsStore.getState().versions.find(v => v.id === builtIn.id)?.view.zoom).toBe(1);
    expect(useOpenChain.getState().flash).toBe(flash);
    // One action trying several changes flashes once
    useSheetStore.getState().moveNode('rev', 1, 1);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    expect(useOpenChain.getState().flash).toBe(flash + 1);
  });

  it('lets an Image view in a built-in chain be looked at with other channels', async () => {
    await new Promise(r => setTimeout(r, 0));
    const looked = {
      ...builtIn,
      id: 'encode.fixture.looked',
      sheet: {
        ...builtIn.sheet,
        nodes: [
          ...builtIn.sheet.nodes,
          {
            id: 'pic',
            type: 'monitor',
            monitorType: 'image',
            kindVersion: 1,
            x: 0,
            y: 0,
            width: 360,
            height: 300,
          },
        ],
      },
    } as unknown as ChainDoc;
    const chain = { ...looked, hash: hashChain(looked) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, chain], bases: {} });
    useSheetStore.setState(s => ({
      nodes: [
        ...s.nodes,
        {
          id: 'nl',
          kind: 'chain' as const,
          x: 0,
          y: 0,
          raw: instance(chain, 'nl'),
          definition: chain,
          params: {},
        },
      ],
    }));
    openInstance('nl');
    const flash = useOpenChain.getState().flash;
    useSheetStore.getState().setImageChannels('pic', 'rgb');
    expect(useSheetStore.getState().nodes.find(n => n.id === 'pic')).toMatchObject({
      channels: 'rgb',
    });
    expect(useOpenChain.getState().flash).toBe(flash);
  });

  it('offers no copy of a chain held inside a built-in chain', () => {
    // A built-in chain holding a document chain: the inner level copied would edit the built-in one
    const holder0 = {
      ...builtIn,
      id: 'encode.fixture.holder',
      sheet: { ...builtIn.sheet, nodes: [...builtIn.sheet.nodes, instance(tag, 'held')] },
    } as ChainDoc;
    const holder = { ...holder0, hash: hashChain(holder0) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, holder], bases: {} });
    useSheetStore.setState(s => ({
      nodes: [
        ...s.nodes,
        {
          id: 'nh',
          kind: 'chain' as const,
          x: 0,
          y: 0,
          raw: instance(holder, 'nh'),
          definition: holder,
          params: {},
        },
      ],
    }));
    expect(openPath('nh/held')).toBe(true);
    expect(copyOffered()).toBe(false);
    const versions = useChainsStore.getState().versions.length;
    copyHere();
    expect(useChainsStore.getState().versions.length).toBe(versions);
    expect(useOpenChain.getState().levels[1].chain.id).toBe(tag.id);
  });
});

describe('leaving and reading levels', () => {
  it('never computes the definition as the tab while a level is left', () => {
    openInstance('n10');
    useSheetStore.getState().addNode({ kind: 'input' }, xy());
    const seen: string[][] = [];
    const off = useSourceStore.subscribe(() => {
      seen.push(engineScope().sheet.nodes.map(n => n.id));
    });
    goTo(0);
    off();
    expect(seen.length).toBeGreaterThan(0);
    // Every look at the engine's sheet while leaving saw the tab's nodes
    for (const ids of seen) expect(ids).toContain('n10');
  });

  it('clears the active tab File nodes on Remove the link while a definition is open', () => {
    goTo(0);
    const sources = useSourceStore.getState();
    const source = sources.newId();
    sources.put(source, {
      ref: {
        id: source,
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'a',
        fingerprint: { size: 1 },
      },
      state: 'ready',
      value: { file: 'a' },
      size: 1,
    });
    const file = useSheetStore.getState().addNode({ kind: 'file' }, xy());
    useSheetStore.getState().setSource(file, source);
    openInstance('n10');
    unsetSourceEverywhere(source);
    goTo(0);
    expect(useSheetStore.getState().nodes.find(n => n.id === file)).toMatchObject({ source: null });
  });

  it('words a wire gone with a port once, though a held level holds it too', () => {
    // Inside n5 › part: the part's output removed; the outer's wire part.o1 → c2 goes
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().removeNode('c2');
    const message = useDocStore.getState().message?.text ?? '';
    expect(message.match(/←/g)).toHaveLength(1);
  });

  it('reads a Chain input through its wire converter', () => {
    setWireSource(wireSource);
    goTo(0);
    // A text Chain input fed by bytes: the wire's Decode text runs
    const textIn = {
      ...tag,
      sheet: {
        ...tag.sheet,
        nodes: tag.sheet.nodes.map(n => (n.id === 'c1' ? { ...n, valueType: 'text' } : n)),
      },
    } as ChainDoc;
    const textTag = { ...textIn, hash: hashChain(textIn) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, textTag], bases: {} });
    const sources = useSourceStore.getState();
    const source = sources.newId();
    sources.put(source, {
      ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '41' },
      state: 'ready',
      value: { hex: '41' },
      size: 1,
    });
    useSheetStore.setState(s => ({
      nodes: [
        ...s.nodes,
        { id: 'src', kind: 'input' as const, x: 0, y: 0, source },
        {
          id: 'nt',
          kind: 'chain' as const,
          x: 0,
          y: 0,
          raw: instance(textTag, 'nt'),
          definition: textTag,
          params: {},
        },
      ],
      edges: [...s.edges, { from: { node: 'src', port: 'out' }, to: { node: 'nt', port: 'i1' } }],
    }));
    openInstance('nt');
    expect(chainInputEnd('c1')).toEqual({ node: 'nt~conv~i1', port: 'out' });
  });
});

describe('versions between two edits', () => {
  it('drops a version an edit of the session replaced, though no history names it', () => {
    openInstance('n10');
    useSheetStore.getState().setParam('rev', 'unit', 2);
    const between = useOpenChain.getState().levels[0].chain.hash;
    useSheetStore.getState().setParam('rev', 'unit', 3);
    const final = useOpenChain.getState().levels[0].chain.hash;
    goTo(0);
    const tags = useChainsStore
      .getState()
      .versions.filter(v => v.id === tag.id)
      .map(v => v.hash);
    expect(tags).toContain(final);
    expect(tags).not.toContain(between);
    // The final version's history is the base: the version between never entered it
    const version = useChainsStore.getState().versions.find(v => v.hash === final) as ChainDoc;
    expect(version.history).toEqual([tag.hash, ...tag.history]);
  });

  /** The chains the document would write now, with no sheet naming any */
  const written = () =>
    (
      chainsForWrite({
        sheets: [],
        chains: chainsForManifest(undefined),
      } as unknown as ManifestDoc) ?? []
    ).map(c => c as ChainDoc);

  it('keeps a New chain edited and edited back, though nothing uses it', () => {
    newChain();
    const made = useOpenChain.getState().levels[0].chain;
    useSheetStore.getState().moveNode('c2', 500, 80);
    const id = useSheetStore.getState().addNode({ kind: 'op', op: 'bytes.order.reverse' }, xy());
    expect(useOpenChain.getState().levels[0].chain.hash).not.toBe(made.hash);
    useSheetStore.getState().removeNode(id);
    // Back at the first version's hash: it's made again, and it's the chain's latest
    expect(useOpenChain.getState().levels[0].chain.hash).toBe(made.hash);
    goTo(0);
    settle();
    const kept = useChainsStore.getState().versions.filter(v => v.id === made.id);
    expect(kept.map(v => v.hash)).toEqual([made.hash]);
    expect(
      written()
        .filter(c => c.id === made.id)
        .map(c => c.hash)
    ).toEqual([made.hash]);
  });

  it('keeps a chain edited back through an instance when its last instance goes', () => {
    openInstance('n10');
    useSheetStore.getState().setParam('rev', 'unit', 2);
    expect(useOpenChain.getState().levels[0].chain.hash).not.toBe(tag.hash);
    useSheetStore.getState().setParam('rev', 'unit', 1);
    expect(useOpenChain.getState().levels[0].chain.hash).toBe(tag.hash);
    goTo(0);
    for (const id of ['n10', 'n11', 'n12']) useSheetStore.getState().removeNode(id);
    useSheetsStore.getState().close('sheet-2');
    settle();
    const hashes = (versions: readonly ChainDoc[]) =>
      versions
        .filter(v => v.id === tag.id)
        .map(v => v.hash)
        .sort();
    expect(hashes(useChainsStore.getState().versions)).toEqual([tag.hash, tagOther.hash].sort());
    expect(hashes(written())).toEqual([tag.hash, tagOther.hash].sort());
  });
});

describe('a version’s view', () => {
  afterEach(() => usePinDrafts.setState({ steps: {} }));

  it('goes with the version an edit makes of it', () => {
    openInstance('n10');
    usePinDrafts.getState().setStep(versionViewKey(tag.hash, 'tv'), 3);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    const now = useOpenChain.getState().levels[0].chain.hash;
    expect(usePinDrafts.getState().steps[versionViewKey(now, 'tv')]).toBe(3);
    expect(usePinDrafts.getState().steps[versionViewKey(tag.hash, 'tv')]).toBeUndefined();
    usePinDrafts.getState().setStep(versionViewKey(now, 'tv'), 0);
  });

  const step = (hash: string) => usePinDrafts.getState().steps[versionViewKey(hash, 'tv')];
  const n11 = (place: InstancePlace, node: string) =>
    'tab' in place && place.tab === 'sheet-1' && node === 'n11';

  it('stays with the instances a take of one instance leaves, and is copied', () => {
    const newer = { ...tagOther, history: [tag.hash] };
    usePinDrafts.getState().setStep(versionViewKey(tag.hash, 'tv'), 2);
    expect(takeVersionFor(tag, newer, [], n11).moved).toBe(1);
    expect(step(tag.hash)).toBe(2);
    expect(step(newer.hash)).toBe(2);
  });

  it('never replaces the view of a version a take goes back to', () => {
    // tagOther is used by n13 and has a view of its own
    const ancestor = { ...tagOther, history: [] };
    const descendant = { ...tag, history: [ancestor.hash] };
    const chains = useChainsStore.getState();
    chains.setVersions({
      versions: [...chains.versions.filter(v => v.id !== tag.id), ancestor, descendant],
      bases: {},
    });
    usePinDrafts.getState().setStep(versionViewKey(ancestor.hash, 'tv'), 5);
    usePinDrafts.getState().setStep(versionViewKey(descendant.hash, 'tv'), 2);
    expect(takeVersionFor(descendant, ancestor, [], n11).moved).toBe(1);
    expect(step(ancestor.hash)).toBe(5);
    expect(step(descendant.hash)).toBe(2);
  });

  it('leaves no view on a version a full take empties, though the target has its own', () => {
    const newer = { ...tagOther, history: [tag.hash] };
    usePinDrafts.getState().setStep(versionViewKey(tag.hash, 'tv'), 3);
    usePinDrafts.getState().setStep(versionViewKey(newer.hash, 'tv'), 5);
    expect(takeVersionFor(tag, newer, [], place => 'tab' in place).moved).toBe(4);
    expect(step(tag.hash)).toBeUndefined();
    expect(step(newer.hash)).toBe(5);
  });

  it('moves the holder’s view and copies the taken one in a partial take inside a definition', () => {
    const pair = definition(
      31,
      'Pair',
      [instance(inner, 'a'), instance(inner, 'b')],
      [edge('c1', 'a', 'out', 'i1'), edge('a', 'b', 'o1', 'i1'), edge('b', 'c2', 'o1')]
    );
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, pair], bases: {} });
    useSheetStore.setState(state => ({
      nodes: [
        ...state.nodes,
        {
          id: 'pr',
          kind: 'chain',
          x: 0,
          y: 0,
          raw: instance(pair, 'pr'),
          definition: pair,
          params: {},
        },
      ],
    }));
    usePinDrafts.getState().setStep(versionViewKey(pair.hash, 'tv'), 4);
    usePinDrafts.getState().setStep(versionViewKey(inner.hash, 'tv'), 2);
    expect(openInstance('pr')).toBe(true);
    const body = {
      ...inner,
      history: [inner.hash],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const source = { ...body, hash: hashChain(body) };
    expect(
      takeVersionFor(inner, source, [], (place, node) => 'shown' in place && node === 'a').moved
    ).toBe(1);
    const holder = useOpenChain.getState().levels[0].chain.hash;
    expect(holder).not.toBe(pair.hash);
    expect(step(pair.hash)).toBeUndefined();
    expect(step(holder)).toBe(4);
    expect(step(inner.hash)).toBe(2);
    expect(step(source.hash)).toBe(2);
    goTo(0);
  });

  it('moves with a take of every instance', () => {
    const newer = { ...tagOther, history: [tag.hash] };
    usePinDrafts.getState().setStep(versionViewKey(tag.hash, 'tv'), 3);
    expect(takeVersionFor(tag, newer, [], place => 'tab' in place).moved).toBe(4);
    expect(step(tag.hash)).toBeUndefined();
    expect(step(newer.hash)).toBe(3);
  });
});

describe('taking a chain version', () => {
  it('updates just the sheet captured when the dialog opened', async () => {
    const { openUpdateDialog } = await import('@/bitsmixer/features/library/library-actions');
    const { useLibraryStore } = await import('./library-store');
    const newer = { ...tagOther, history: [tag.hash] };
    useLibraryStore.setState({
      entries: [{ ok: true, id: tag.id, revision: 'r', chain: newer, uses: [] }],
    });
    const tabs = useSheetsStore.getState();
    const other = tabs.held['sheet-2'];
    useSheetsStore.setState({
      held: {
        ...tabs.held,
        'sheet-2': {
          ...other,
          nodes: other.nodes.map(n => (n.id === 'n20' ? { ...n, id: 'n11' } : n)),
        },
      },
    });
    const dialog = openUpdateDialog('n11', 'update');
    await useDialogStore.getState().onConfirm?.();
    await dialog;
    expect(hashOf(sheet('sheet-1'), 'n11')).toBe(newer.hash);
    expect(hashOf(sheet('sheet-2'), 'n11')).toBe(tag.hash);
    useLibraryStore.setState({ entries: null });
  });

  it('words a typed value as typed, and bytes as spaced hex digits', async () => {
    const { valueText } = await import('@/bitsmixer/features/library/library-dialogs');
    expect(valueText({ form: 'hex', value: '6162' })).toBe('61 62');
    expect(valueText({ form: 'text', value: 'hello' })).toBe('hello');
    expect(valueText({ hex: '5a00' })).toBe('5a 00');
    expect(valueText(3)).toBe('3');
  });

  it('names parameter targets and output wires by node title and label', async () => {
    const { openUpdateDialog } = await import('@/bitsmixer/features/library/library-actions');
    const { useLibraryStore } = await import('./library-store');
    const { opText, opTitle } = await import('@shared/tools/bitsmixer/ops');
    const newer = { ...tagOther, history: [tag.hash] };
    useLibraryStore.setState({
      entries: [{ ok: true, id: tag.id, revision: 'r', chain: newer, uses: [] }],
    });
    const dialog = openUpdateDialog('n11', 'update');
    const content = useDialogStore.getState().content as {
      props: {
        endOf: (v: ChainDoc, end: { node: string; port: string }, kind: 'port' | 'param') => string;
      };
    };
    expect(content.props.endOf(tag, { node: 'rev', port: 'unit' }, 'param')).toBe(
      `${opTitle('bytes.order.reverse')} · ${opText('bytes.order.reverse', 'params.unit.label')}`
    );
    expect(content.props.endOf(tag, { node: 'rev', port: 'out' }, 'port')).toBe(
      opTitle('bytes.order.reverse')
    );
    expect(content.props.endOf(outer, { node: 'part', port: 'o1' }, 'port')).toBe('Base64 part');
    useDialogStore.getState().onCancel?.();
    await dialog;
    useLibraryStore.setState({ entries: null });
  });

  it('refuses a take inside a built-in definition', () => {
    const holder = {
      ...outer,
      id: 'encode.fixture.holder',
      card: { name: 'Holder', category: 'encode' as const },
    };
    const stored = { ...holder, hash: hashChain(holder) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, stored], bases: {} });
    useSheetStore.setState(state => ({
      nodes: [
        ...state.nodes,
        {
          id: 'holder',
          kind: 'chain',
          x: 0,
          y: 0,
          raw: instance(stored, 'holder'),
          definition: stored,
          params: {},
        },
      ],
    }));
    expect(openInstance('holder')).toBe(true);
    const body = {
      ...inner,
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const source = { ...body, hash: hashChain(body) };
    const revision = useChainsStore.getState().revision;
    const nodes = useSheetStore.getState().nodes;
    const result = takeVersionFor(inner, source, [], place => 'shown' in place);
    expect(result.refusal?.key).toBe('tools.bitsmixer.chainEdit.refused.builtIn');
    expect(useChainsStore.getState().revision).toBe(revision);
    expect(useSheetStore.getState().nodes).toBe(nodes);
  });

  it('keeps the reverted ancestor when both versions lose their instances', () => {
    const chains = useChainsStore.getState();
    const ancestor = { ...tagOther, history: [] };
    const descendant = { ...tag, history: [ancestor.hash] };
    chains.setVersions({
      versions: [...chains.versions.filter(v => v.id !== tag.id), ancestor, descendant],
      bases: {},
    });
    expect(
      takeVersionFor(
        descendant,
        ancestor,
        [],
        (place, node) => 'tab' in place && place.tab === 'sheet-1' && node === 'n11'
      ).moved
    ).toBe(1);
    const current = useSheetStore.getState();
    for (const node of current.nodes)
      if (node.kind === 'chain' && node.definition.id === tag.id) current.removeNode(node.id);
    const tabs = useSheetsStore.getState();
    const other = tabs.held['sheet-2'];
    useSheetsStore.setState({ held: { ...tabs.held, 'sheet-2': { ...other, nodes: [] } } });
    settle();
    expect(useChainsStore.getState().versions.filter(v => v.id === tag.id)).toEqual([ancestor]);
  });

  it('drops an unused ancestor of a version another one replaced for some of its instances', () => {
    const chains = useChainsStore.getState();
    const ancestor = { ...tagOther, history: [] };
    const descendant = { ...tag, history: [ancestor.hash] };
    chains.setVersions({
      versions: [...chains.versions.filter(v => v.id !== tag.id), ancestor, descendant],
      bases: {},
    });
    const body = {
      ...tag,
      history: [],
      sheet: {
        ...tag.sheet,
        nodes: tag.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 3 } } : n)),
      },
    };
    const unrelated = { ...body, hash: hashChain(body) };
    expect(
      takeVersionFor(
        descendant,
        unrelated,
        [],
        (place, node) => 'tab' in place && place.tab === 'sheet-1' && node === 'n11'
      ).moved
    ).toBe(1);
    // n13 is the ancestor's last instance; the descendant keeps three
    useSheetStore.getState().removeNode('n13');
    settle();
    expect(
      useChainsStore
        .getState()
        .versions.filter(v => v.id === tag.id)
        .map(v => v.hash)
        .sort()
    ).toEqual([descendant.hash, unrelated.hash].sort());
  });

  it('restores the kept flag after returning to a pruned version', () => {
    expect(editVersion(inner, v => ({ ...v, keptHere: true }))).toBe(true);
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    expect(
      useChainsStore.getState().versions.some(v => v.id === inner.id && v.hash === inner.hash)
    ).toBe(false);
    useSheetStore.getState().setParam('rev', 'unit', 1);
    expect(
      useChainsStore.getState().versions.find(v => v.id === inner.id && v.hash === inner.hash)
        ?.keptHere
    ).toBe(true);
  });
});

describe('a built-in chain edited outside BinEye', () => {
  it('offers Revert to BinEye’s and a copy after a save and reopen, not made by a newer BinEye', () => {
    const edited = { ...builtIn, history: ['sha256:' + 'e'.repeat(64)], editedOutside: true };
    const shipped = { ...builtIn, hash: edited.history[0] };
    const lineage = lineageOf(edited, { library: null, builtIn: new Map([[builtIn.id, shipped]]) });
    expect(lineage.case).toBe('changedHere');
    const items = libraryItems(key => key, 'n6', lineage, edited);
    expect(items.map(i => [i.key, i.label])).toEqual([
      ['copy', 'tools.bitsmixer.library.action.useCopy'],
      ['revert', 'tools.bitsmixer.library.action.revert.builtIn'],
    ]);
  });
});

describe('a library that can’t be read', () => {
  it('still offers Add to library in the menu, for it to say why', async () => {
    const { useLibraryStore } = await import('./library-store');
    const lineage = lineageOf(tag, { library: null, builtIn: new Map() });
    useLibraryStore.setState({ entries: null, failed: null });
    expect(libraryItems(key => key, 'n10', lineage, tag)).toEqual([]);
    useLibraryStore.setState({ entries: null, failed: 'The browser didn’t allow it.' });
    expect(libraryItems(key => key, 'n10', lineage, tag).map(i => i.key)).toEqual(['add']);
    expect(libraryItems(key => key, 'n6', { ...lineage, origin: 'builtIn' }, builtIn)).toEqual([]);
    useLibraryStore.setState({ failed: null });
  });
});

describe('a take after Keep it here', () => {
  it('forgets the kept mark of a version the edits pruned', () => {
    expect(editVersion(inner, v => ({ ...v, keptHere: true }))).toBe(true);
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    const edited = useOpenChain.getState().levels[1].chain;
    const body = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 3 } } : n)),
      },
    };
    const source = { ...body, hash: hashChain(body) };
    goTo(1);
    expect(
      takeVersionFor(edited, source, [], (place, node) => 'shown' in place && node === 'part').moved
    ).toBe(1);
    goTo(0);
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 1);
    const back = useChainsStore
      .getState()
      .versions.find(v => v.id === inner.id && v.hash === inner.hash);
    expect(back).toBeDefined();
    expect(back?.keptHere).toBeUndefined();
  });

  it('keeps the kept mark of another lineage of the chain', () => {
    // Another instance of the chain, on a branch of its own
    const branchBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 5 } } : n)),
      },
    };
    const branch = { ...branchBody, hash: hashChain(branchBody) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, branch], bases: {} });
    useSheetStore.setState(state => ({
      nodes: [
        ...state.nodes,
        {
          id: 'br',
          kind: 'chain',
          x: 0,
          y: 0,
          raw: instance(branch, 'br'),
          definition: branch,
          params: {},
        },
      ],
    }));
    expect(editVersion(inner, v => ({ ...v, keptHere: true }))).toBe(true);
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 2);
    goTo(0);
    const sourceBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 3 } } : n)),
      },
    };
    const source = { ...sourceBody, hash: hashChain(sourceBody) };
    expect(
      takeVersionFor(branch, source, [], (place, node) => 'tab' in place && node === 'br').moved
    ).toBe(1);
    expect(openPath('n5/part')).toBe(true);
    useSheetStore.getState().setParam('rev', 'unit', 1);
    expect(
      useChainsStore.getState().versions.find(v => v.id === inner.id && v.hash === inner.hash)
        ?.keptHere
    ).toBe(true);
    goTo(0);
  });
});

describe('writing a chain and its dependencies', () => {
  const published = (chain: ChainDoc): libraryModule.ReadableEntry => ({
    id: chain.id,
    ok: true,
    revision: 'r',
    chain,
    uses: [],
  });
  const tick = async () => {
    for (let n = 0; n < 30; n++) await Promise.resolve();
  };
  let entries: libraryModule.LibraryEntry[];
  let write: jest.Mock;

  beforeEach(() => {
    entries = [];
    write = jest.fn((_id, data) => {
      entries.push({ ...published(data.chain), uses: data.uses });
      return Promise.resolve({ ok: true, entry: entries.at(-1) });
    });
    jest.spyOn(libraryModule, 'getLibrary').mockReturnValue({
      list: () => Promise.resolve(entries.slice()),
      write,
    } as unknown as libraryModule.Library);
    jest.spyOn(checkModule, 'runChecks').mockResolvedValue({ total: 0, passed: 0, failing: [] });
  });

  afterEach(() => {
    useDialogStore.getState().closeDialog();
    jest.restoreAllMocks();
  });

  it.each(['cancel', 'invalid', 'use'] as const)(
    'reports a nested success and a root %s',
    async answer => {
      const base = { hash: 'sha256:' + '0'.repeat(64), history: [] };
      useChainsStore.setState({
        bases: { [chainEdit.versionKey(outer)]: base, [chainEdit.versionKey(inner)]: base },
      });
      const current = published({ ...outer, card: { name: 'Other window' } });
      const originalWrite = write.getMockImplementation();
      if (!originalWrite) throw new Error('The library write mock is missing');
      write.mockImplementation((id, data) =>
        id !== outer.id
          ? originalWrite(id, data)
          : Promise.resolve(
              answer === 'invalid'
                ? { ok: false, code: 'invalid', reason: 'Invalid definition' }
                : { ok: false, code: 'changed', current }
            )
      );
      const writing = addToLibrary('n5');
      await tick();
      await useDialogStore.getState().onConfirm?.();
      await tick();
      if (answer === 'cancel') useDialogStore.getState().onCancel?.();
      if (answer === 'use') await useDialogStore.getState().actions?.[1]?.onAction();
      await writing;
      expect(entries.map(e => e.id)).toEqual([inner.id]);
      expect(useDocStore.getState().message?.text).toContain('Base64 part is in the library');
      expect(useDocStore.getState().message?.text).toContain(
        answer === 'invalid' ? 'Invalid definition' : 'wasn\u2019t written'
      );
      // Use that one is a choice: the closing message isn't an error
      expect(useDocStore.getState().message?.kind).toBe(answer === 'use' ? 'info' : 'error');
      expect(useChainsStore.getState().bases[chainEdit.versionKey(inner)]).toBeUndefined();
      if (answer !== 'use')
        expect(useChainsStore.getState().bases[chainEdit.versionKey(outer)]).toBe(base);
    }
  );

  it('updates a selected nested instance to its numbered copy', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    entries.push(published({ ...otherBody, hash: hashChain(otherBody) }));
    expect(openInstance('n5')).toBe(true);
    const writing = addToLibrary('part');
    await tick();
    await useDialogStore.getState().actions?.[0]?.onAction();
    await writing;
    const copy = entries.at(-1) as libraryModule.ReadableEntry;
    expect(copy.chain.card.name).toBe('Base64 part (2)');
    const part = useSheetStore.getState().nodes.find(n => n.id === 'part');
    expect(part).toMatchObject({ definition: { id: copy.id } });
    expect(
      chainEdit.chainRefOf(
        useChainsStore
          .getState()
          .versions.find(v => v.hash === useOpenChain.getState().levels[0].chain.hash)
          ?.sheet.nodes.find(n => n.id === 'part') ?? {}
      )
    ).toMatchObject({ id: copy.id });
  });

  it('writes and commits the outer with its copied dependency', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const other = { ...otherBody, hash: hashChain(otherBody) };
    entries.push(published(other));
    const writing = addToLibrary('n5');
    await tick();
    const content = useDialogStore.getState().content as {
      props: {
        onChoice: (key: string, choice: 'keepBoth') => void;
      };
    };
    content.props.onChoice(chainEdit.versionKey(inner), 'keepBoth');
    await useDialogStore.getState().onConfirm?.();
    await writing;
    const copy = entries[1] as libraryModule.ReadableEntry;
    const saved = entries[2] as libraryModule.ReadableEntry;
    expect(copy.id).not.toBe(inner.id);
    expect(saved.uses.map(v => v.id)).toEqual([copy.id]);
    // The checks ran on the outer as written, naming the copy
    const checked = jest.mocked(checkModule.runChecks).mock.calls.map(([v]) => v);
    expect(checked.some(v => v.id === outer.id && v.hash === saved.chain.hash)).toBe(true);
    expect(checked.some(v => v.id === copy.id)).toBe(true);
    expect(entries[0]).toMatchObject({ chain: { hash: other.hash } });
    expect(hashOf(sheet('sheet-1'), 'n5')).toBe(saved.chain.hash);
    expect(useChainsStore.getState().versions).toContainEqual(saved.chain);
  });

  it('writes the descendant once and embeds both versions', async () => {
    const otherBody = {
      ...inner,
      history: [inner.hash],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const other = { ...otherBody, hash: hashChain(otherBody) };
    const holder = {
      ...outer,
      sheet: { ...outer.sheet, nodes: [...outer.sheet.nodes, instance(other, 'alt')] },
    };
    const both = { ...holder, hash: hashChain(holder) };
    const chains = useChainsStore.getState();
    chains.setVersions({ versions: [...chains.versions, other, both], bases: {} });
    expect(takeVersionFor(outer, both, [inner, other], place => 'tab' in place).moved).toBe(1);
    const writing = addToLibrary('n5');
    await tick();
    const content = useDialogStore.getState().content as { props: { rows: { name: string }[] } };
    expect(content.props.rows.map(row => row.name)).toEqual([outer.card.name, inner.card.name]);
    await useDialogStore.getState().onConfirm?.();
    await writing;
    expect(entries.filter(e => e.id === inner.id)).toEqual([published(other)]);
    const saved = entries.at(-1) as libraryModule.ReadableEntry;
    expect(new Set(saved.uses.map(v => v.hash))).toEqual(new Set([inner.hash, other.hash]));
  });

  describe('inside an open definition, after a nested copy', () => {
    const leaf = definition(11, 'Leaf', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
    const middle = definition(
      12,
      'Middle',
      [instance(leaf, 'leaf')],
      [edge('c1', 'leaf', 'out', 'i1'), edge('leaf', 'c2', 'o1')]
    );
    const top = definition(
      13,
      'Top',
      [instance(middle, 'part')],
      [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
    );
    const changed = (d: ChainDoc, unit: number): ChainDoc => {
      const body = {
        ...d,
        history: [],
        sheet: {
          ...d.sheet,
          nodes: [
            ...d.sheet.nodes.filter(n => n.id === 'c1' || n.id === 'c2'),
            { ...reverse(), params: { unit } },
          ],
          edges: [edge('c1', 'rev'), edge('rev', 'c2')],
        },
      };
      return { ...body, hash: hashChain(body) };
    };
    const libraryLeaf = changed(leaf, 2);
    const libraryMiddle = changed(middle, 4);

    beforeEach(() => {
      const chains = useChainsStore.getState();
      chains.setVersions({ versions: [...chains.versions, leaf, middle, top], bases: {} });
      useSheetStore.setState(state => ({
        nodes: [
          ...state.nodes,
          {
            id: 'top',
            kind: 'chain',
            x: 0,
            y: 0,
            raw: instance(top, 'top'),
            definition: top,
            params: {},
          },
        ],
      }));
      entries.push(published(libraryLeaf), published(libraryMiddle));
      expect(openInstance('top')).toBe(true);
    });

    const choose = (choices: [ChainDoc, 'replace' | 'keepBoth'][]) => {
      const content = useDialogStore.getState().content as {
        props: { onChoice: (key: string, choice: 'replace' | 'keepBoth') => void };
      };
      for (const [version, choice] of choices)
        content.props.onChoice(chainEdit.versionKey(version), choice);
    };
    const part = () => useSheetStore.getState().nodes.find(n => n.id === 'part');

    it('gives the clicked instance the root’s copy', async () => {
      const writing = addToLibrary('part');
      await tick();
      choose([
        [leaf, 'keepBoth'],
        [middle, 'keepBoth'],
      ]);
      await useDialogStore.getState().onConfirm?.();
      await writing;
      const copy = entries.find(e => e.ok && e.chain.card.name === 'Middle (2)');
      expect(copy).toBeDefined();
      expect(part()).toMatchObject({ definition: { id: copy?.id } });
      const leafCopy = entries.find(e => e.ok && e.chain.card.name === 'Leaf (2)');
      expect((copy as libraryModule.ReadableEntry).uses.map(v => v.id)).toEqual([leafCopy?.id]);
    });

    it('gives the clicked instance the library’s version on Use that one', async () => {
      const originalWrite = write.getMockImplementation();
      if (!originalWrite) throw new Error('The library write mock is missing');
      write.mockImplementation((id, data) =>
        id !== middle.id
          ? originalWrite(id, data)
          : Promise.resolve({ ok: false, code: 'changed', current: published(libraryMiddle) })
      );
      const writing = addToLibrary('part');
      await tick();
      choose([
        [leaf, 'keepBoth'],
        [middle, 'replace'],
      ]);
      await useDialogStore.getState().onConfirm?.();
      await tick();
      await useDialogStore.getState().actions?.[1]?.onAction();
      await writing;
      expect(entries.some(e => e.ok && e.chain.card.name === 'Leaf (2)')).toBe(true);
      expect(part()).toMatchObject({ definition: { hash: libraryMiddle.hash } });
    });
  });

  it('preserves numbered suffixes and allocates the next free name', async () => {
    const name = 'a'.repeat(64);
    expect(editVersion(tag, v => ({ ...v, card: { name } }))).toBe(true);
    entries.push(published(tagOther));
    for (const node of ['n10', 'n11']) {
      const writing = addToLibrary(node);
      await tick();
      await useDialogStore.getState().actions?.[0]?.onAction();
      await writing;
    }
    expect(entries.slice(1).map(e => e.ok && e.chain.card.name)).toEqual([
      name.slice(0, 60) + ' (2)',
      name.slice(0, 60) + ' (3)',
    ]);
  });

  it('asks before writing when the engine could not load a probe', async () => {
    jest
      .mocked(checkModule.runChecks)
      .mockRejectedValue(new Error('Engine did not load the checks in time.'));
    const writing = addToLibrary('n11');
    await tick();
    expect(useDialogStore.getState().content).toMatchObject({
      props: {
        question: expect.stringContaining('Add it anyway?'),
        lines: [expect.stringContaining('Engine did not load the checks in time.')],
      },
    });
    useDialogStore.getState().onCancel?.();
    await writing;
    expect(write).not.toHaveBeenCalled();
  });

  it('asks with both counts when some checks fail and some couldn’t run', async () => {
    jest.mocked(checkModule.runChecks).mockResolvedValue({
      total: 2,
      passed: 0,
      failing: [
        { check: 'c1', line: 1, notChecked: false },
        { check: 'c2', line: 2, notChecked: true },
      ],
    } as unknown as Awaited<ReturnType<typeof checkModule.runChecks>>);
    const writing = addToLibrary('n11');
    await tick();
    expect(useDialogStore.getState().content).toMatchObject({
      props: { question: '1 check fails, and 1 couldn’t run. Add it anyway?' },
    });
    useDialogStore.getState().onCancel?.();
    await writing;
  });

  it('writes the copy under the next free name when another window took the planned one', async () => {
    entries.push(published(tagOther));
    let lists = 0;
    jest.mocked(libraryModule.getLibrary).mockReturnValue({
      list: () => {
        // Another window adds a chain of that name after the first read
        if (lists++ === 1)
          entries.push(published({ ...tagOther, id: chainId(77), card: { name: 'Tag (2)' } }));
        return Promise.resolve(entries.slice());
      },
      write,
    } as unknown as libraryModule.Library);
    const writing = addToLibrary('n10');
    await tick();
    expect(useDialogStore.getState().content).toContain('“Tag (2)”');
    await useDialogStore.getState().actions?.[0]?.onAction();
    await writing;
    expect(write.mock.calls.at(-1)?.[1].chain.card.name).toBe('Tag (3)');
    expect(useDocStore.getState().message?.text).toBe('Tag (3) is in the library.');
  });

  it('keeps the list open while the checks run, and stops when the document changed', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    entries.push(published({ ...otherBody, hash: hashChain(otherBody) }));
    const finish: ((r: Awaited<ReturnType<typeof checkModule.runChecks>>) => void)[] = [];
    jest
      .mocked(checkModule.runChecks)
      .mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const writing = addToLibrary('n5');
    await tick();
    const confirmed = useDialogStore.getState().onConfirm?.();
    await tick();
    expect(useDialogStore.getState()).toMatchObject({ open: true, cancelWhileLoading: true });
    // A version the add writes changes meanwhile
    expect(editVersion(inner, v => ({ ...v, card: { name: 'Renamed' } }))).toBe(true);
    for (const done of finish) done({ total: 0, passed: 0, failing: [] });
    await confirmed;
    await writing;
    expect(write).not.toHaveBeenCalled();
    expect(useDocStore.getState().message).toMatchObject({
      kind: 'error',
      text: expect.stringContaining('changed while the checks ran'),
    });
  });

  it('writes when only another chain of the document changed during the checks', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    entries.push(published({ ...otherBody, hash: hashChain(otherBody) }));
    const finish: ((r: Awaited<ReturnType<typeof checkModule.runChecks>>) => void)[] = [];
    jest
      .mocked(checkModule.runChecks)
      .mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    expect(openInstance('n11')).toBe(true);
    goTo(0);
    const writing = addToLibrary('n5');
    await tick();
    const confirmed = useDialogStore.getState().onConfirm?.();
    await tick();
    // A definition opened and closed, and a chain the add doesn't write renamed
    expect(openInstance('n10')).toBe(true);
    goTo(0);
    expect(editVersion(tag, v => ({ ...v, card: { name: 'Renamed' } }))).toBe(true);
    for (const done of finish) done({ total: 0, passed: 0, failing: [] });
    await confirmed;
    await writing;
    expect(entries.map(e => e.id)).toContain(outer.id);
    expect(useDocStore.getState().message?.kind).toBe('info');
  });

  it('stops when the instance picked leaves the version during the checks', async () => {
    const finish: ((r: Awaited<ReturnType<typeof checkModule.runChecks>>) => void)[] = [];
    jest
      .mocked(checkModule.runChecks)
      .mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const writing = addToLibrary('n10');
    await tick();
    expect(useDialogStore.getState()).toMatchObject({ open: true, cancelWhileLoading: true });
    // The instance picked takes another version; the tab's other instances keep this one
    expect(takeVersionFor(tag, tagOther, [], (place, node) => node === 'n10').moved).toBe(1);
    expect(tabInstancesOf(tag).length).toBeGreaterThan(0);
    for (const done of finish) done({ total: 0, passed: 0, failing: [] });
    await writing;
    expect(write).not.toHaveBeenCalled();
    expect(useDocStore.getState().message).toMatchObject({
      kind: 'error',
      text: expect.stringContaining('changed while the checks ran'),
    });
  });

  it('stops the root’s write when the instance picked moves while a dependency is written', async () => {
    const outerOther = definition(
      2,
      'Strip PEM and decode',
      [instance(inner, 'part'), reverse('rev2')],
      [edge('c1', 'part', 'out', 'i1'), edge('part', 'rev2', 'o1'), edge('rev2', 'c2')]
    );
    const originalWrite = write.getMockImplementation();
    if (!originalWrite) throw new Error('The library write mock is missing');
    write.mockImplementation((id, data) => {
      // While the inner chain is written, the instance picked takes another version
      if (id === inner.id)
        expect(takeVersionFor(outer, outerOther, [inner], (_, node) => node === 'n5').moved).toBe(
          1
        );
      return originalWrite(id, data);
    });
    const writing = addToLibrary('n5');
    await tick();
    await useDialogStore.getState().onConfirm?.();
    await writing;
    expect(entries.map(e => e.id)).toEqual([inner.id]);
    expect(useDocStore.getState().message?.text).toContain('Base64 part is in the library');
    expect(useDocStore.getState().message).toMatchObject({
      kind: 'error',
      text: expect.stringContaining('changed while the checks ran'),
    });
  });

  it('writes when only a document flag of the version changed during the checks', async () => {
    const finish: ((r: Awaited<ReturnType<typeof checkModule.runChecks>>) => void)[] = [];
    jest
      .mocked(checkModule.runChecks)
      .mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const writing = addToLibrary('n10');
    await tick();
    expect(editVersion(tag, v => ({ ...v, keptHere: true }))).toBe(true);
    for (const done of finish) done({ total: 0, passed: 0, failing: [] });
    await writing;
    expect(write).toHaveBeenCalledTimes(1);
    expect(useDocStore.getState().message?.kind).toBe('info');
  });

  it('says why when the checks’ own run fails', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    entries.push(published({ ...otherBody, hash: hashChain(otherBody) }));
    jest.spyOn(chainEdit, 'commitDefinition').mockImplementation(() => {
      throw new Error('The definition can’t be rewritten.');
    });
    const writing = addToLibrary('n5');
    await tick();
    const content = useDialogStore.getState().content as {
      props: { onChoice: (key: string, choice: 'keepBoth') => void };
    };
    content.props.onChoice(chainEdit.versionKey(inner), 'keepBoth');
    await useDialogStore.getState().onConfirm?.();
    await writing;
    expect(write).not.toHaveBeenCalled();
    expect(useDocStore.getState().message).toEqual({
      kind: 'error',
      text: 'Nothing was added: the checks couldn’t run. The definition can’t be rewritten.',
    });
  });

  it('asks a both-changed choice first, then runs the checks in a dialog with its Cancel', async () => {
    entries.push(published(tagOther));
    const finish: ((r: Awaited<ReturnType<typeof checkModule.runChecks>>) => void)[] = [];
    jest
      .mocked(checkModule.runChecks)
      .mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const writing = addToLibrary('n10');
    await tick();
    expect(useDialogStore.getState().title).toBe('Tag changed here and in the library');
    expect(checkModule.runChecks).not.toHaveBeenCalled();
    await useDialogStore.getState().onConfirm?.();
    await tick();
    expect(useDialogStore.getState()).toMatchObject({
      open: true,
      isLoading: true,
      cancelWhileLoading: true,
      content: expect.objectContaining({ type: expect.any(Function) }),
    });
    // Replace was chosen: the checks run on the version itself, no copy
    expect(jest.mocked(checkModule.runChecks).mock.calls.map(([v]) => v.id)).toEqual([tag.id]);
    useDialogStore.getState().onCancel?.();
    await writing;
    expect(write).not.toHaveBeenCalled();
  });

  it('names the holder of the version chosen in a row', async () => {
    const leaf = definition(41, 'Leaf', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
    const leafBody = {
      ...leaf,
      history: [],
      sheet: {
        ...leaf.sheet,
        nodes: leaf.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const leafOther = { ...leafBody, hash: hashChain(leafBody) };
    const first = definition(
      42,
      'First',
      [instance(leaf, 'a')],
      [edge('c1', 'a', 'out', 'i1'), edge('a', 'c2', 'o1')]
    );
    const second = definition(
      43,
      'Second',
      [instance(leafOther, 'b')],
      [edge('c1', 'b', 'out', 'i1'), edge('b', 'c2', 'o1')]
    );
    const top = definition(
      44,
      'Top',
      [instance(first, 'f'), instance(second, 's')],
      [edge('c1', 'f', 'out', 'i1'), edge('f', 's', 'o1', 'i1'), edge('s', 'c2', 'o1')]
    );
    const chains = useChainsStore.getState();
    chains.setVersions({
      versions: [...chains.versions, leaf, leafOther, first, second, top],
      bases: {},
    });
    useSheetStore.setState(state => ({
      nodes: [
        ...state.nodes,
        {
          id: 'top',
          kind: 'chain',
          x: 0,
          y: 0,
          raw: instance(top, 'top'),
          definition: top,
          params: {},
        },
      ],
    }));
    const writing = addToLibrary('top');
    await tick();
    const rows = (
      useDialogStore.getState().content as {
        props: { rows: { name: string; versions?: { key: string; holder?: string }[] }[] };
      }
    ).props.rows;
    const versions = rows.find(r => r.name === 'Leaf')?.versions ?? [];
    expect(versions.find(v => v.key === chainEdit.versionKey(leaf))?.holder).toBe('First');
    expect(versions.find(v => v.key === chainEdit.versionKey(leafOther))?.holder).toBe('Second');
    useDialogStore.getState().onCancel?.();
    await writing;
  });

  it('stops the checks at the list’s Cancel', async () => {
    const otherBody = {
      ...inner,
      history: [],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    entries.push(published({ ...otherBody, hash: hashChain(otherBody) }));
    const signals: AbortSignal[] = [];
    jest.mocked(checkModule.runChecks).mockImplementation((_v, _p, signal) => {
      if (signal) signals.push(signal);
      return new Promise(() => undefined);
    });
    const writing = addToLibrary('n5');
    await tick();
    void useDialogStore.getState().onConfirm?.();
    await tick();
    useDialogStore.getState().onCancel?.();
    await writing;
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it('names a nested row’s direct holder and its versions by name and hash', async () => {
    const leaf = definition(21, 'Leaf', [reverse()], [edge('c1', 'rev'), edge('rev', 'c2')]);
    const leafBody = {
      ...leaf,
      history: [],
      sheet: {
        ...leaf.sheet,
        nodes: leaf.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const leafOther = { ...leafBody, hash: hashChain(leafBody) };
    const middle = definition(
      22,
      'Middle',
      [instance(leaf, 'a'), instance(leafOther, 'b')],
      [edge('c1', 'a', 'out', 'i1'), edge('a', 'b', 'o1', 'i1'), edge('b', 'c2', 'o1')]
    );
    const top = definition(
      23,
      'Top',
      [instance(middle, 'part')],
      [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
    );
    const chains = useChainsStore.getState();
    chains.setVersions({
      versions: [...chains.versions, leaf, leafOther, middle, top],
      bases: {},
    });
    useSheetStore.setState(state => ({
      nodes: [
        ...state.nodes,
        {
          id: 'top',
          kind: 'chain',
          x: 0,
          y: 0,
          raw: instance(top, 'top'),
          definition: top,
          params: {},
        },
      ],
    }));
    const writing = addToLibrary('top');
    await tick();
    const rows = (
      useDialogStore.getState().content as {
        props: { rows: { name: string; holder?: string; versions?: { label: string }[] }[] };
      }
    ).props.rows;
    const leafRow = rows.find(r => r.name === 'Leaf');
    expect(leafRow?.holder).toBe('Middle');
    expect(leafRow?.versions?.map(v => v.label).sort()).toEqual(
      [leaf.hash, leafOther.hash].map(h => `Leaf · ${h.slice(7, 15)}`).sort()
    );
    expect(rows.find(r => r.name === 'Middle')?.holder).toBe('Top');
    useDialogStore.getState().onCancel?.();
    await writing;
  });

  it('says why it adds nothing while the library can’t be read, every time', async () => {
    jest.mocked(libraryModule.getLibrary).mockReturnValue({
      list: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
      write,
    } as unknown as libraryModule.Library);
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (let n = 0; n < 2; n++) {
      useDocStore.getState().set({ message: null });
      await addToLibrary('n11');
      expect(useDocStore.getState().message).toEqual({
        kind: 'error',
        text: 'Nothing was added: the chain library couldn’t be read. The browser didn’t allow it.',
      });
    }
    log.mockRestore();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('the picker’s chains and the library’s place', () => {
  const published = (chain: ChainDoc, uses: ChainDoc[] = []): libraryModule.ReadableEntry => ({
    id: chain.id,
    ok: true,
    revision: 'r',
    chain,
    uses,
  });
  const tick = async () => {
    for (let n = 0; n < 30; n++) await Promise.resolve();
  };
  let entries: libraryModule.LibraryEntry[];
  let write: jest.Mock;

  beforeEach(() => {
    entries = [];
    write = jest.fn((_id, data) => {
      const at = entries.findIndex(e => e.id === data.chain.id);
      const entry = {
        ...published(data.chain),
        uses: data.uses,
        revision: `r${write.mock.calls.length}`,
      };
      if (at >= 0) entries[at] = entry;
      else entries.push(entry);
      return Promise.resolve({ ok: true, entry });
    });
    jest.spyOn(libraryModule, 'getLibrary').mockReturnValue({
      list: () => Promise.resolve(entries.slice()),
      write,
    } as unknown as libraryModule.Library);
    jest.spyOn(checkModule, 'runChecks').mockResolvedValue({ total: 0, passed: 0, failing: [] });
  });

  afterEach(() => {
    useDialogStore.getState().closeDialog();
    jest.restoreAllMocks();
  });

  it('adds a library chain the document lacks, bringing its version and those it holds', () => {
    const libOuter = definition(
      21,
      'Library outer',
      [instance(inner, 'part')],
      [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
    );
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'chain', version: libOuter, uses: [inner] }, xy());
    expect(id).not.toBe('');
    const added = useSheetStore.getState().nodes.find(n => n.id === id);
    expect(added).toMatchObject({ kind: 'chain', definition: { hash: libOuter.hash } });
    settle();
    const keys = useChainsStore.getState().versions.map(chainEdit.versionKey);
    expect(keys).toContain(chainEdit.versionKey(libOuter));
    expect(keys).toContain(chainEdit.versionKey(inner));
    // The sheet resolves it from the catalogue at once
    expect(useSheetStore.getState().chains?.graph[libOuter.hash]).toBeDefined();
  });

  it('refuses a chain inside its own definition, bringing nothing', () => {
    expect(openInstance('n10')).toBe(true);
    const before = useChainsStore.getState().versions;
    const id = useSheetStore.getState().addNode({ kind: 'chain', version: tag, uses: [] }, xy());
    expect(id).toBe('');
    expect(useChainsStore.getState().versions).toBe(before);
    goTo(0);
  });

  it('reports an open chain before its uses', () => {
    expect(deleteRefusal(tag.id)?.kind).toBe('used');
    expect(openInstance('n10')).toBe(true);
    expect(deleteRefusal(tag.id)).toEqual({ kind: 'open' });
    expect(deleteChain(tag.id)).toBe(false);
    goTo(0);
    expect(deleteRefusal(tag.id)?.kind).toBe('used');
  });

  it('deletes a chain only once nothing uses it, every version, and the save leaves it out', () => {
    const refusal = deleteRefusal(tag.id);
    expect(refusal).toEqual({ kind: 'used', count: 5, places: ['Sheet 1', 'Sheet 2'] });
    expect(deleteChain(tag.id)).toBe(false);
    for (const id of ['n10', 'n11', 'n12', 'n13']) useSheetStore.getState().removeNode(id);
    useSheetsStore.getState().select('sheet-2');
    useSheetStore.getState().removeNode('n20');
    useSheetsStore.getState().select('sheet-1');
    settle();
    // The latest versions stay though nothing uses them, until Delete chain
    expect(useChainsStore.getState().versions.some(v => v.id === tag.id)).toBe(true);
    try {
      expect(deleteRefusal(tag.id)).toBeNull();
      expect(deleteChain(tag.id)).toBe(true);
    } finally {
      stop();
    }
    // Saved, then reopened: no version of the chain is left
    const saved = JSON.parse(JSON.stringify(chainsForManifest(undefined) ?? [])) as unknown[];
    const reopened = chainsOf(saved);
    expect(reopened.entries.some(e => 'definition' in e && e.definition.id === tag.id)).toBe(false);
    expect(reopened.entries.some(e => 'definition' in e && e.definition.id === outer.id)).toBe(
      true
    );
  });

  describe('a chain named by an entry this BinEye can’t read', () => {
    /** An entry of a newer definition format: unreadable here, its nodes still name chains */
    const unreadableOf = (id: string, names: ChainDoc | null) => ({
      ...definition(60, 'From a newer BinEye', names ? [instance(names, 'n')] : [], []),
      id,
      defVersion: 99,
    });
    const read = (extra: unknown[]) => {
      const all = [tag, tagOther, outer, inner, builtIn, ...extra];
      useChainsStore.getState().loadRead(chainsOf(all));
      return all;
    };
    /** The document written as a save writes it, then read again */
    const saveAndReopen = (readChains: unknown[]) => {
      const base = {
        tool: 'bitsmixer',
        version: 1,
        id: 'doc-' + '3'.repeat(32),
        sheets: [],
        sources: [],
      } as unknown as ManifestDoc;
      const m = toManifest(
        base,
        allSheets() as unknown as Parameters<typeof toManifest>[1],
        useSheetsStore.getState().activeId,
        []
      );
      const chains = chainsForManifest(readChains);
      if (chains) m.chains = chains;
      const reopened = parseManifest(serializeManifest(m));
      if (!reopened.success) throw new Error(JSON.stringify(reopened.error));
      return (reopened.manifest.chains ?? []) as { id: string; defVersion: number }[];
    };
    const dropTabUses = () => {
      for (const id of ['n10', 'n11', 'n12', 'n13']) useSheetStore.getState().removeNode(id);
      useSheetsStore.getState().select('sheet-2');
      useSheetStore.getState().removeNode('n20');
      useSheetsStore.getState().select('sheet-1');
      settle();
    };

    it('counts its references as uses, and the write keeps what it names', () => {
      const holder = unreadableOf(chainId(61), tag);
      const all = read([holder]);
      dropTabUses();
      expect(deleteRefusal(tag.id)).toEqual({
        kind: 'used',
        count: 1,
        places: ['a chain this BinEye can’t read'],
      });
      expect(deleteChain(tag.id)).toBe(false);
      const chains = saveAndReopen(all);
      expect(chains.some(c => c.id === tag.id)).toBe(true);
      expect(chains.some(c => c.id === holder.id && c.defVersion === 99)).toBe(true);
    });

    it('takes every entry of the chain deleted, unreadable ones and what it remembered', () => {
      const mine = unreadableOf(unused.id, null);
      const all = read([unused, mine]);
      useChainsStore.setState({
        remembered: new Map([[chainEdit.versionKey(unused), { hash: unused.hash, history: [] }]]),
        superseded: new Map([[chainEdit.versionKey(unused), 'sha256:' + 'a'.repeat(64)]]),
      });
      expect(deleteRefusal(unused.id)).toBeNull();
      expect(deleteChain(unused.id)).toBe(true);
      const after = useChainsStore.getState();
      expect(
        [...(after.remembered ?? new Map()).keys()].some(k => String(k).startsWith(unused.id))
      ).toBe(false);
      expect([...after.superseded.keys()].some(k => k.startsWith(unused.id))).toBe(false);
      const chains = saveAndReopen(all);
      expect(chains.some(c => c.id === unused.id)).toBe(false);
      expect(chains.some(c => c.id === tag.id)).toBe(true);
    });
  });

  it('never deletes a built-in chain this BinEye ships, nor one that’s open', () => {
    jest
      .spyOn(builtinVersionsModule, 'builtInVersions')
      .mockReturnValue(new Map([[builtIn.id, builtIn]]));
    expect(deleteRefusal(builtIn.id)).toEqual({ kind: 'builtIn' });
    jest.restoreAllMocks();
    const unused = { ...tag, id: chainId(77) };
    expect(bringVersions(unused, [])).toBe(true);
    expect(openAlone(unused)).toBe(true);
    expect(deleteRefusal(unused.id)).toEqual({ kind: 'open' });
    goTo(0);
  });

  it('imports a file’s chains as Add to library does, those ticked and what they hold', async () => {
    entries.push(published(tagOther));
    const file = { versions: [outer, inner, tag, builtIn], name: 'shared.bitsmixer.bineye' };
    const importing = addVersions([tag, outer, inner], { file });
    await tick();
    const content = useDialogStore.getState().content as {
      props: {
        rows: { key: string; case: string; tick?: { can: boolean; holds: string[] } }[];
        onTick: (key: string, on: boolean) => void;
      };
    };
    expect(useDialogStore.getState().title).toBe('Import chains from shared.bitsmixer.bineye');
    const rows = content.props.rows;
    expect(rows.map(r => [r.key, r.case])).toEqual([
      [chainEdit.versionKey(tag), 'bothChanged'],
      [chainEdit.versionKey(outer), 'add'],
      [chainEdit.versionKey(inner), 'add'],
    ]);
    // The outer holds the inner: ticking it takes the inner along
    expect(rows[1].tick).toEqual({ can: true, holds: [chainEdit.versionKey(inner)] });
    content.props.onTick(chainEdit.versionKey(tag), false);
    content.props.onTick(chainEdit.versionKey(inner), false);
    await useDialogStore.getState().onConfirm?.();
    await importing;
    // The inner first, then the outer; the unticked Tag stays the library's
    expect(write.mock.calls.map(([id]) => id)).toEqual([inner.id, outer.id]);
    expect(entries.find(e => e.id === tag.id)).toMatchObject({ chain: { hash: tagOther.hash } });
    // The document isn't touched by an import
    expect(useChainsStore.getState().versions.some(v => v.id === tagOther.id)).toBe(true);
    expect(useDocStore.getState().message?.text).toContain(
      'Strip PEM and decode is in the library'
    );
  });

  it('asks a both-changed import as Add to library does, and replaces the library’s', async () => {
    entries.push(published(tagOther));
    const importing = addVersions([tag], {
      file: { versions: [tag], name: 'tag.bitsmixer.bineye' },
    });
    await tick();
    const content = useDialogStore.getState().content as {
      props: { onChoice: (key: string, choice: 'replace' | 'keepBoth') => void };
    };
    content.props.onChoice(chainEdit.versionKey(tag), 'replace');
    await useDialogStore.getState().onConfirm?.();
    await importing;
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][2]).toBe('r');
    expect(entries.find(e => e.id === tag.id)).toMatchObject({ chain: { hash: tag.hash } });
  });

  it('offers a file’s user chains, those on a sheet first, never a built-in one', () => {
    const manifest = {
      tool: 'bitsmixer',
      version: 1,
      id: 'doc-' + '2'.repeat(32),
      sources: [],
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Chains',
          zoom: 1,
          pan: xy(),
          nodes: [instance(outer, 'n1'), instance(builtIn, 'n2')],
          edges: [],
        },
      ],
      chains: [tag, inner, outer, builtIn, { ...unused, defVersion: 99 }],
    } as unknown as ManifestDoc;
    const { roots, versions, unreadable } = importable(manifest);
    // A chain of a newer format: named, with why, never offered
    expect(unreadable.map(u => u.name)).toEqual([unused.card.name]);
    expect(cantReadWhy(unreadable[0].reason)).toBe('made by a newer BinEye');
    expect(roots.map(v => v.id)).toEqual([outer.id, tag.id, inner.id]);
    expect(versions.map(v => v.id)).toContain(builtIn.id);
  });

  it('exports a version as a document without the document’s own flags', () => {
    const kept = { ...tag, keptHere: true } as ChainDoc;
    const m = exportManifest([kept], []);
    expect(m.sheets[0].displayName).toBe('Chains');
    expect((m.chains?.[0] as { keptHere?: boolean }).keptHere).toBeUndefined();
    expect(exportName([tag])).toBe('Tag.bitsmixer.bineye');
  });

  it('writes a renamed card to the library as the same version, the document unchanged', async () => {
    entries.push(published(tag));
    await readLibrary(libraryModule.getLibrary());
    const revision = useChainsStore.getState().revision;
    expect(await writeCard(published(tag), { ...tag.card, name: 'Renamed' })).toBe('written');
    expect(write).toHaveBeenCalledTimes(1);
    const [id, data, expected] = write.mock.calls[0];
    expect([id, data.chain.hash, data.chain.card.name, expected]).toEqual([
      tag.id,
      tag.hash,
      'Renamed',
      'r',
    ]);
    expect(useChainsStore.getState().revision).toBe(revision);
  });

  describe('a card written while another window wrote the chain', () => {
    // Another window's newer version of Tag (other content, its own revision)
    const theirs = (card: ChainDoc['card']) => {
      const body = { ...tagOther, history: [tag.hash], card };
      return { ...published({ ...body, hash: hashChain(body) }), revision: 'r-theirs' };
    };
    /** The library answers the first write `changed`, with `current`; then writes as asked */
    const meet = (current: libraryModule.ReadableEntry) => {
      const plain = write.getMockImplementation();
      if (!plain) throw new Error('The library write mock is missing');
      write.mockImplementationOnce(() => Promise.resolve({ ok: false, code: 'changed', current }));
      write.mockImplementation(plain);
    };

    it('puts the card on the newer version, its hash kept, when only the content changed', async () => {
      const current = theirs(tag.card);
      meet(current);
      expect(await writeCard(published(tag), { ...tag.card, name: 'Renamed' })).toBe('written');
      expect(write).toHaveBeenCalledTimes(2);
      const [, data, expected] = write.mock.calls[1];
      expect([data.chain.hash, data.chain.card.name, expected]).toEqual([
        current.chain.hash,
        'Renamed',
        'r-theirs',
      ]);
    });

    it.each(['use', 'replace'] as const)(
      'asks whose card stays when the card changed there too: %s',
      async answer => {
        const current = theirs({ ...tag.card, name: 'Their name' });
        meet(current);
        const writing = writeCard(published(tag), { ...tag.card, name: 'My name' });
        for (let k = 0; k < 30 && !useDialogStore.getState().open; k++) await Promise.resolve();
        expect(useDialogStore.getState().title).toBe('Their name’s card changed in another window');
        if (answer === 'use') await useDialogStore.getState().onConfirm?.();
        else await useDialogStore.getState().actions?.[0]?.onAction();
        expect(await writing).toBe(answer === 'replace' ? 'written' : 'theirs');
        expect(write).toHaveBeenCalledTimes(answer === 'replace' ? 2 : 1);
        if (answer === 'replace') {
          const [, data, expected] = write.mock.calls[1];
          expect([data.chain.hash, data.chain.card.name, expected]).toEqual([
            current.chain.hash,
            'My name',
            'r-theirs',
          ]);
        }
      }
    );

    /** The dialog shown now, after the write's awaits */
    const dialogShown = async () => {
      for (let k = 0; k < 30 && !useDialogStore.getState().open; k++) await Promise.resolve();
      return useDialogStore.getState().open ? useDialogStore.getState().title : null;
    };

    it('asks again when, after *Replace it*, the card changed there once more', async () => {
      const first = theirs({ ...tag.card, name: 'Their name' });
      const againBody = {
        ...tagOther,
        history: [first.chain.hash],
        card: { ...tag.card, name: 'Third name' },
      };
      const again = {
        ...published({ ...againBody, hash: hashChain(againBody) }),
        revision: 'r-again',
      };
      const plain = write.getMockImplementation();
      if (!plain) throw new Error('The library write mock is missing');
      write
        .mockImplementationOnce(() =>
          Promise.resolve({ ok: false, code: 'changed', current: first })
        )
        .mockImplementationOnce(() =>
          Promise.resolve({ ok: false, code: 'changed', current: again })
        );
      write.mockImplementation(plain);
      const writing = writeCard(published(tag), { ...tag.card, name: 'My name' });
      expect(await dialogShown()).toBe('Their name’s card changed in another window');
      await useDialogStore.getState().actions?.[0]?.onAction();
      expect(await dialogShown()).toBe('Third name’s card changed in another window');
      await useDialogStore.getState().actions?.[0]?.onAction();
      expect(await writing).toBe('written');
      expect(write).toHaveBeenCalledTimes(3);
      const [, data, expected] = write.mock.calls[2];
      expect([data.chain.hash, data.chain.card.name, expected]).toEqual([
        again.chain.hash,
        'My name',
        'r-again',
      ]);
    });

    it('keeps the draft on Cancel: nothing written, the result says so', async () => {
      meet(theirs({ ...tag.card, name: 'Their name' }));
      const writing = writeCard(published(tag), { ...tag.card, name: 'My name' });
      expect(await dialogShown()).toBe('Their name’s card changed in another window');
      useDialogStore.getState().onCancel?.();
      expect(await writing).toBe('kept');
      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  it('updates a library chain to the library’s newer inner version, its checks first', async () => {
    const newerBody = {
      ...inner,
      history: [inner.hash],
      sheet: {
        ...inner.sheet,
        nodes: inner.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
      },
    };
    const newer = { ...newerBody, hash: hashChain(newerBody) };
    const outerEntry = published(outer, [inner]);
    const innerEntry = published(newer);
    entries.push(outerEntry, innerEntry);
    const older = olderInners(outerEntry, [outerEntry, innerEntry]);
    expect(older.map(o => [o.used.hash, o.inner.chain.hash])).toEqual([[inner.hash, newer.hash]]);
    // Nothing older for the inner itself
    expect(olderInners(innerEntry, [outerEntry, innerEntry])).toEqual([]);
    await updateInner(outerEntry, older[0]);
    expect(jest.mocked(checkModule.runChecks).mock.calls[0][0].hash).toBe(newer.hash);
    expect(write).toHaveBeenCalledTimes(1);
    const [id, data, expected] = write.mock.calls[0];
    expect([id, expected]).toEqual([outer.id, 'r']);
    expect(data.chain.hash).not.toBe(outer.hash);
    expect(data.chain.history[0]).toBe(outer.hash);
    expect(data.chain.sheet.nodes.find((n: { id: string }) => n.id === 'part')).toMatchObject({
      hash: newer.hash,
    });
    expect(data.uses.map((v: ChainDoc) => v.hash)).toEqual([newer.hash]);
    expect(useDocStore.getState().message?.text).toBe(
      'Strip PEM and decode uses the library’s Base64 part now'
    );
  });

  describe('an inner chain updated to the library’s, deeper than one level', () => {
    const out2 = {
      id: 'c3',
      type: 'chainOutput' as const,
      port: 'o2',
      name: 'Second',
      order: 1,
      valueType: 'bytes',
      ...xy(600, 200),
    };
    const twoOuts = {
      outputs: [
        { port: 'o1', node: 'c2' },
        { port: 'o2', node: 'c3' },
      ],
    };
    // The leaf at i1 (two outputs), and the library's i2 that came from it
    const i1 = definition(
      51,
      'Leaf',
      [reverse(), out2],
      [edge('c1', 'rev'), edge('rev', 'c2'), edge('rev', 'c3')],
      twoOuts
    );
    const fromI1 = (body: ChainDoc) => {
      const v = { ...body, id: i1.id, history: [i1.hash] };
      return { ...v, hash: hashChain(v) };
    };
    const holder = (
      n: number,
      name: string,
      inner: ChainDoc,
      extra: ChainDoc['sheet']['nodes'] = []
    ) =>
      definition(
        n,
        name,
        [instance(inner, 'part'), ...extra],
        [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
      );
    const leafRef = (v: ChainDoc) =>
      v.sheet.nodes.flatMap(n => {
        const r = chainEdit.chainRefOf(n);
        return r ? [`${n.id}@${r.hash}`] : [];
      });

    async function update(outer: ChainDoc, uses: ChainDoc[], inner: ChainDoc, confirm = false) {
      const outerEntry = published(outer, uses);
      const innerEntry = published(inner);
      entries.push(outerEntry, innerEntry);
      const [older] = olderInners(outerEntry, [outerEntry, innerEntry]);
      expect(older?.used.hash).toBe(i1.hash);
      const updating = updateInner(outerEntry, older);
      if (confirm) {
        for (let k = 0; k < 30 && !useDialogStore.getState().open; k++) await Promise.resolve();
        await useDialogStore.getState().onConfirm?.();
      }
      await updating;
      expect(write).toHaveBeenCalledTimes(1);
      const [id, data, expected] = write.mock.calls[0];
      expect([id, expected]).toEqual([outer.id, 'r']);
      return data as { chain: ChainDoc; uses: ChainDoc[] };
    }

    it('rebuilds every holder on the path, the library’s own entries left', async () => {
      const i2body = {
        ...i1,
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
        },
      };
      const leaf2 = fromI1(i2body);
      const mid = holder(52, 'Mid', i1);
      const outer = holder(53, 'Outer', mid);
      const { chain, uses } = await update(outer, [mid, i1], leaf2);
      const mid2 = uses.find(v => v.id === mid.id);
      expect(mid2?.hash).not.toBe(mid.hash);
      expect(mid2?.history[0]).toBe(mid.hash);
      expect(leafRef(mid2 as ChainDoc)).toEqual([`part@${leaf2.hash}`]);
      expect(leafRef(chain)).toEqual([`part@${mid2?.hash}`]);
      expect(chain.history[0]).toBe(outer.hash);
      expect(uses.find(v => v.id === i1.id)).toEqual(leaf2);
      // The library's Mid isn't written; the line is gone from the outer as written
      expect(write.mock.calls.map(([w]) => w)).toEqual([outer.id]);
      const written = published(chain, uses);
      expect(olderInners(written, [written, published(leaf2)])).toEqual([]);
    });

    it('updates an inner chain named directly and through a chain between', async () => {
      const i2body = {
        ...i1,
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
        },
      };
      const leaf2 = fromI1(i2body);
      const mid = holder(54, 'Mid', i1);
      const outer = definition(
        55,
        'Outer',
        [instance(mid, 'm'), instance(i1, 'direct')],
        [edge('c1', 'm', 'out', 'i1'), edge('m', 'direct', 'o1', 'i1'), edge('direct', 'c2', 'o1')]
      );
      const { chain, uses } = await update(outer, [mid, i1], leaf2);
      const mid2 = uses.find(v => v.id === mid.id) as ChainDoc;
      expect(leafRef(chain).sort()).toEqual([`direct@${leaf2.hash}`, `m@${mid2.hash}`].sort());
      expect(leafRef(mid2)).toEqual([`part@${leaf2.hash}`]);
      expect(uses.some(v => v.hash === i1.hash)).toBe(false);
    });

    it('drops a wire on a port the inner version removed, after the update dialog', async () => {
      // i2 has no second output; Mid wires the leaf's second output to its own
      const removed = (() => {
        const v = {
          ...i1,
          history: [i1.hash],
          outputs: [{ port: 'o1', node: 'c2' }],
          sheet: {
            ...i1.sheet,
            nodes: i1.sheet.nodes.filter(n => n.id !== 'c3'),
            edges: i1.sheet.edges.filter(e => e.to.node !== 'c3'),
          },
        };
        return { ...v, hash: hashChain(v) };
      })();
      const mid = definition(
        56,
        'Mid',
        [instance(i1, 'part'), { ...out2 }],
        [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1'), edge('part', 'c3', 'o2')],
        twoOuts
      );
      const outer = holder(57, 'Outer', mid);
      const { uses } = await update(outer, [mid, i1], removed, true);
      expect(useDialogStore.getState().open).toBe(false);
      const mid2 = uses.find(v => v.id === mid.id) as ChainDoc;
      expect(mid2.sheet.edges.some(e => e.from.node === 'part' && e.from.port === 'o2')).toBe(
        false
      );
      expect(mid2.sheet.edges.some(e => e.from.node === 'part' && e.from.port === 'o1')).toBe(true);
    });

    // i2 without the leaf's second output
    const withoutSecond = () => {
      const v = {
        ...i1,
        history: [i1.hash],
        outputs: [{ port: 'o1', node: 'c2' }],
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.filter(n => n.id !== 'c3'),
          edges: i1.sheet.edges.filter(e => e.to.node !== 'c3'),
        },
      };
      return { ...v, hash: hashChain(v) };
    };

    it('counts a converted wire on a removed port where the commit drops it', async () => {
      const removed = withoutSecond();
      // Mid's wire from the leaf's second output goes through a converter
      const plain = definition(
        58,
        'Mid',
        [instance(i1, 'part'), { ...out2 }],
        [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')],
        twoOuts
      );
      const mid = {
        ...plain,
        sheet: {
          ...plain.sheet,
          convertedEdges: [
            {
              from: { node: 'part', port: 'o2' },
              to: { node: 'c3', port: 'o2' },
              converter: {
                op: 'text.encoding.decode',
                opVersion: 1,
                params: { encoding: 'utf-8' },
              },
            },
          ],
        },
      } as ChainDoc;
      const outer = holder(59, 'Outer', mid);
      const plan = planUpdate(published(outer, [mid, i1]), i1, published(removed));
      if (typeof plan === 'string') throw new Error(plan);
      expect(plan.wires).toHaveLength(1);
      expect(plan.wires[0]).toContain('Mid');
      // The dialog's button counts what the commit drops, and the write goes without it
      const outerEntry = published(outer, [mid, i1]);
      const [older] = olderInners(outerEntry, [outerEntry, published(removed)]);
      const updating = updateInner(outerEntry, older);
      for (let k = 0; k < 30 && !useDialogStore.getState().open; k++) await Promise.resolve();
      expect(useDialogStore.getState().confirmText).toBe('Update and drop 1 wire');
      await useDialogStore.getState().onConfirm?.();
      await updating;
      const data = write.mock.calls[0][1] as { uses: ChainDoc[] };
      const mid2 = data.uses.find(v => v.id === mid.id) as ChainDoc;
      expect(mid2.sheet.convertedEdges ?? []).toEqual([]);
    });

    it('names each holder’s own nodes when two holders share a title', () => {
      const removed = withoutSecond();
      const midOf = (n: number, second: string) =>
        definition(
          n,
          'Mid',
          [instance(i1, 'part'), { ...out2, name: second }],
          [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1'), edge('part', 'c3', 'o2')],
          twoOuts
        );
      const a = midOf(60, 'Second of A');
      const b = midOf(61, 'Second of B');
      const outer = definition(
        62,
        'Outer',
        [instance(a, 'ma'), instance(b, 'mb')],
        [edge('c1', 'ma', 'out', 'i1'), edge('ma', 'mb', 'o1', 'i1'), edge('mb', 'c2', 'o1')]
      );
      const plan = planUpdate(published(outer, [a, b, i1]), i1, published(removed));
      if (typeof plan === 'string') throw new Error(plan);
      expect(plan.wires).toHaveLength(2);
      expect(plan.wires.filter(w => w.includes('Second of A'))).toHaveLength(1);
      expect(plan.wires.filter(w => w.includes('Second of B'))).toHaveLength(1);
    });

    it('works the update out again on the outer chain another window wrote meanwhile', async () => {
      const i2body = {
        ...i1,
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
        },
      };
      const leaf2 = fromI1(i2body);
      const outer = holder(63, 'Outer', i1);
      // Theirs: the same leaf, and a node of its own
      const theirsBody = {
        ...outer,
        history: [outer.hash],
        sheet: { ...outer.sheet, nodes: [...outer.sheet.nodes, { ...reverse(), id: 'mine' }] },
      };
      const theirs = {
        ...published({ ...theirsBody, hash: hashChain(theirsBody) }, [i1]),
        revision: 'r-theirs',
      };
      const plainWrite = write.getMockImplementation();
      if (!plainWrite) throw new Error('The library write mock is missing');
      write.mockImplementationOnce(() =>
        Promise.resolve({ ok: false, code: 'changed', current: theirs })
      );
      write.mockImplementation(plainWrite);
      const outerEntry = published(outer, [i1]);
      const [older] = olderInners(outerEntry, [outerEntry, published(leaf2)]);
      await updateInner(outerEntry, older);
      expect(useDialogStore.getState().open).toBe(false);
      expect(write).toHaveBeenCalledTimes(2);
      const [, data, expected] = write.mock.calls[1];
      expect(expected).toBe('r-theirs');
      expect(data.chain.history[0]).toBe(theirs.chain.hash);
      expect(data.chain.sheet.nodes.some((n: { id: string }) => n.id === 'mine')).toBe(true);
      expect(leafRef(data.chain)).toEqual([`part@${leaf2.hash}`]);
    });

    // The leaf with Reverse's unit set: a version made from i1, or from i1 then `after`
    const leafWith = (unit: number, after?: ChainDoc) => {
      const body = {
        ...i1,
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit } } : n)),
        },
      };
      if (!after) return fromI1(body);
      const v = { ...body, id: i1.id, history: [i1.hash, after.hash] };
      return { ...v, hash: hashChain(v) };
    };

    it('asks again when the outer chain another window wrote holds another older leaf', async () => {
      const leafB = leafWith(2);
      const leaf3 = leafWith(4, leafB);
      const outer = holder(65, 'Outer', i1);
      // Theirs: Outer on leafB, older than the library's leaf3 too
      const theirs = { ...published(holder(65, 'Outer', leafB), [leafB]), revision: 'r-theirs' };
      const plainWrite = write.getMockImplementation();
      if (!plainWrite) throw new Error('The library write mock is missing');
      write.mockImplementationOnce(() =>
        Promise.resolve({ ok: false, code: 'changed', current: theirs })
      );
      write.mockImplementation(plainWrite);
      const outerEntry = published(outer, [i1]);
      const [older] = olderInners(outerEntry, [outerEntry, published(leaf3)]);
      const updating = updateInner(outerEntry, older);
      for (let k = 0; k < 60 && !useDialogStore.getState().open; k++) await Promise.resolve();
      expect(useDialogStore.getState().title).toBe('Outer changed in another window');
      expect(useDialogStore.getState().content).toBe(
        'It now uses another older version of Leaf. Update that one to the library’s?'
      );
      await useDialogStore.getState().onConfirm?.();
      await updating;
      expect(write).toHaveBeenCalledTimes(2);
      const [, data, expected] = write.mock.calls[1];
      expect(expected).toBe('r-theirs');
      expect(data.chain.history[0]).toBe(theirs.chain.hash);
      expect(leafRef(data.chain)).toEqual([`part@${leaf3.hash}`]);
    });

    it('takes the library’s newer leaf another window wrote while the update was out', async () => {
      const leaf2 = leafWith(2);
      const leaf3 = leafWith(4, leaf2);
      const outer = holder(66, 'Outer', i1);
      // The outer chain written again meanwhile (another revision), and the library's leaf newer
      const theirs = { ...published(outer, [i1]), revision: 'r-theirs' };
      entries.push(published(leaf3));
      const plainWrite = write.getMockImplementation();
      if (!plainWrite) throw new Error('The library write mock is missing');
      write.mockImplementationOnce(() =>
        Promise.resolve({ ok: false, code: 'changed', current: theirs })
      );
      write.mockImplementation(plainWrite);
      const outerEntry = published(outer, [i1]);
      const [older] = olderInners(outerEntry, [outerEntry, published(leaf2)]);
      expect(older.inner.chain.hash).toBe(leaf2.hash);
      await updateInner(outerEntry, older);
      expect(write).toHaveBeenCalledTimes(2);
      const [, data, expected] = write.mock.calls[1];
      expect(expected).toBe('r-theirs');
      // Not leaf2 written back over the library's leaf3
      expect(leafRef(data.chain)).toEqual([`part@${leaf3.hash}`]);
      expect(useDocStore.getState().message?.text).toBe('Outer uses the library’s Leaf now');
    });

    it('writes nothing when the outer chain another window wrote no longer uses an older leaf', async () => {
      const i2body = {
        ...i1,
        sheet: {
          ...i1.sheet,
          nodes: i1.sheet.nodes.map(n => (n.id === 'rev' ? { ...n, params: { unit: 2 } } : n)),
        },
      };
      const leaf2 = fromI1(i2body);
      const outer = holder(64, 'Outer', i1);
      const theirs = { ...published(holder(64, 'Outer', leaf2), [leaf2]), revision: 'r-theirs' };
      write.mockImplementationOnce(() =>
        Promise.resolve({ ok: false, code: 'changed', current: theirs })
      );
      const outerEntry = published(outer, [i1]);
      const [older] = olderInners(outerEntry, [outerEntry, published(leaf2)]);
      await updateInner(outerEntry, older);
      expect(write).toHaveBeenCalledTimes(1);
      expect(useDialogStore.getState().open).toBe(false);
      expect(useDocStore.getState().message?.text).toBe(
        'Outer doesn’t use an older Leaf any more: nothing was written'
      );
    });
  });

  it('says where a chain is used: by sheet, and in the library’s other chains', () => {
    const used = whereUsed(tag.id, []);
    expect(used.sheets.map(u => [u.place, u.node])).toEqual([
      ['Sheet 1', 'n10'],
      ['Sheet 1', 'n11'],
      ['Sheet 1', 'n12'],
      ['Sheet 1', 'n13'],
      ['Sheet 2', 'n20'],
    ]);
    const holder = published(outer, [inner]);
    expect(whereUsed(inner.id, [holder]).library.map(e => e.id)).toEqual([outer.id]);
    // A link shows the instance: its sheet, the node selected
    showInstance(used.sheets[4]);
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
    expect(useSheetStore.getState().selected).toEqual(['n20']);
  });
});
