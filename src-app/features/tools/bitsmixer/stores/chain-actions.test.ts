import '@i18n';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { fromManifest } from '@/bitsmixer/features/document/manifest-glue';
import { registerOpTexts } from '@/bitsmixer/engine/ops';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';
import { chainsForManifest, useChainsStore, versionOf } from './chains';
import { useDocStore } from './doc-store';
import { useSourceStore } from './source-store';
import { promotedParams } from './chain-interface';
import { goTo, onChainsChanged, openInstance, useOpenChain } from './open-chain';
import {
  collapse,
  collapseAll,
  expand,
  joinPromoted,
  joinable,
  renameChain,
  setCard,
  setInterfaceOrder,
  setPair,
  showOnChain,
  stopShowing,
} from './chain-actions';
import { project, readsOf } from './chain-test-utils';

beforeAll(() => registerOpTexts());

const xy = (x = 0, y = 0) => ({ x, y });
const edge = (from: string, to: string, port = 'out', receiver = 'in') => ({
  from: { node: from, port },
  to: { node: to, port: receiver },
});
const chainId = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;

/** A chain: Data → XOR → XOR → Base64 encode → Out, and a second output of the first XOR */
function keyed(): ChainDoc {
  const d: ChainDoc = {
    id: chainId(7),
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Keyed' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          port: 'i1',
          name: 'Data',
          order: 0,
          valueType: 'bytes',
          ...xy(),
        },
        { id: 'x1', type: 'op', op: 'bits.logic.xor', params: { key: { hex: '01' } }, ...xy(300) },
        { id: 'x2', type: 'op', op: 'bits.logic.xor', params: { key: { hex: '02' } }, ...xy(600) },
        {
          id: 'b64',
          type: 'op',
          op: 'encode.base64.encode',
          params: { alphabet: 'standard' },
          ...xy(900),
        },
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'text',
          ...xy(1200),
        },
      ],
      edges: [edge('c1', 'x1'), edge('x1', 'x2'), edge('x2', 'b64'), edge('b64', 'c2')],
    },
    sources: [],
    view: { zoom: 1, pan: xy() },
  };
  return { ...d, hash: hashChain(d) };
}

function load(): void {
  const k = keyed();
  const manifest = {
    tool: 'bitsmixer',
    version: 1,
    id: 'doc-' + '2'.repeat(32),
    sources: [
      { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'hi' },
      { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: 'ff' },
    ],
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1,
        pan: xy(),
        nodes: [
          { id: 'in', type: 'source', source: 'src-1', ...xy() },
          { id: 'key', type: 'source', source: 'src-2', ...xy(0, 300) },
          { id: 'n5', type: 'chain', chain: k.id, hash: k.hash, params: {}, ...xy(400) },
          { id: 'n6', type: 'chain', chain: k.id, hash: k.hash, params: {}, ...xy(400, 300) },
          { id: 'hx', type: 'monitor', monitorType: 'hex', width: 300, height: 100, ...xy(900) },
          {
            id: 'rev',
            type: 'op',
            op: 'bytes.order.reverse',
            params: { unit: 1 },
            ...xy(400, 600),
          },
          {
            id: 'rev2',
            type: 'op',
            op: 'bytes.order.reverse',
            params: { unit: 1 },
            ...xy(800, 600),
          },
          {
            id: 'hx2',
            type: 'monitor',
            monitorType: 'hex',
            width: 300,
            height: 100,
            ...xy(1200, 600),
          },
        ],
        edges: [
          edge('in', 'n5', 'out', 'i1'),
          edge('in', 'n6', 'out', 'i1'),
          edge('n5', 'hx', 'o1'),
          edge('in', 'rev'),
          edge('rev', 'rev2'),
          edge('rev2', 'hx2'),
        ],
      },
    ],
    chains: [k],
  } as unknown as ManifestDoc;
  const read = fromManifest(manifest);
  goTo(0);
  useSourceStore.getState().replaceAll(
    Object.fromEntries(
      manifest.sources.map(ref => {
        const r = ref as { id: string; form: string; value: string };
        const hex =
          r.form === 'hex'
            ? r.value
            : [...new TextEncoder().encode(r.value)]
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
        return [r.id, { ref, state: 'ready', value: { hex }, size: hex.length / 2 }];
      })
    ) as never
  );
  useChainsStore.getState().loadRead(chainsOf(manifest.chains));
  useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
}

const shownVersion = () => {
  const level = useOpenChain.getState().levels.at(-1);
  return level ? (versionOf(level.chain) as ChainDoc) : undefined;
};
const instanceOf = (id: string) => {
  const n = useSheetStore.getState().nodes.find(x => x.id === id);
  if (n?.kind !== 'chain') throw new Error(`no instance ${id}`);
  return n;
};

beforeEach(() => {
  load();
  useDocStore.getState().set({ message: null });
});

describe('promoted parameters', () => {
  it('promotes a row, sets it on the instance, and the value reaches the target', () => {
    expect(openInstance('n5')).toBe(true);
    const before = shownVersion() as ChainDoc;
    expect(showOnChain('x1', 'key', 'Key')).toBe(true);
    const v = shownVersion() as ChainDoc;
    expect(v.hash).not.toBe(before.hash);
    expect(v.history).toEqual([before.hash]);
    expect(v.params).toEqual([
      { id: 'p1', name: 'Key', order: 0, targets: [{ node: 'x1', param: 'key' }] },
    ]);
    // Its default is the inner value at promotion
    expect(promotedParams(v)[0].value).toEqual({ hex: '01' });
    goTo(0);
    // Every instance of the version follows
    expect(instanceOf('n6').definition.hash).toBe(v.hash);
    useSheetStore.getState().setParam('n5', 'p1', { hex: 'aa' });
    const graph = project(useSheetStore.getState(), useChainsStore.getState().versions);
    expect(graph.nodes.n5).toMatchObject({ params: { p1: { hex: 'aa' } } });
    expect(graph.chains?.[v.hash].params).toEqual([{ id: 'p1', targets: ['x1.key'] }]);
    const reads = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(reads.hx[0]).toContain('"key":{"hex":"aa"}');
    expect(reads.hx[0]).toContain('"key":{"hex":"02"}');
  });

  it('lets one parameter drive two targets of the same type and control', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    const x2 = useSheetStore.getState().nodes.find(n => n.id === 'x2');
    if (x2?.kind !== 'op') throw new Error('x2');
    // Base64's alphabet is no bytes parameter: XOR's key is offered only on the other XOR
    expect(joinable(shownVersion(), x2, 'key').map(p => p.id)).toEqual(['p1']);
    const b64 = useSheetStore.getState().nodes.find(n => n.id === 'b64');
    if (b64?.kind !== 'op') throw new Error('b64');
    expect(joinable(shownVersion(), b64, 'alphabet')).toEqual([]);
    expect(joinPromoted('p1', 'x2', 'key')).toBe(true);
    expect(shownVersion()?.params[0].targets).toEqual([
      { node: 'x1', param: 'key' },
      { node: 'x2', param: 'key' },
    ]);
    goTo(0);
    useSheetStore.getState().setParam('n5', 'p1', { hex: '0f' });
    const reads = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(reads.hx[0].match(/"key":\{"hex":"0f"\}/g)).toHaveLength(2);
  });

  it('gives a wired promoted parameter a port on the instance, its wire into each target', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    joinPromoted('p1', 'x2', 'key');
    goTo(0);
    const ports = promotedParams(instanceOf('n5').definition);
    expect(ports[0].param.port?.type).toBe('bytes');
    expect(
      useSheetStore.getState().connect({ node: 'key', port: 'out' }, { node: 'n5', port: 'p1' })
    ).toBe(true);
    const graph = project(useSheetStore.getState(), useChainsStore.getState().versions);
    expect(graph.wires).toContainEqual({ from: 'key.out', to: 'n5.p1' });
    const reads = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    // Both XORs read the wire's bytes on their key port, not a parameter value
    expect(reads.hx[0].match(/key=in\(ff\)/g)).toHaveLength(2);
  });

  it('stops showing: the instances’ values go and the inner value stands again', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    goTo(0);
    useSheetStore.getState().setParam('n5', 'p1', { hex: 'aa' });
    useSheetStore.getState().setParam('n6', 'p1', { hex: 'bb' });
    openInstance('n5');
    expect(stopShowing('x1', 'key')).toBe(true);
    expect(shownVersion()?.params).toEqual([]);
    goTo(0);
    expect(instanceOf('n5').params).toEqual({});
    expect(instanceOf('n6').params).toEqual({});
    expect(instanceOf('n6').raw.params).toEqual({});
    const reads = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(reads.hx[0]).toContain('"key":{"hex":"01"}');
  });

  it('shows a row only when its visibleWhen among the promoted ones holds', () => {
    openInstance('n5');
    showOnChain('b64', 'alphabet', 'Alphabet');
    showOnChain('b64', 'custom', 'Custom');
    const [alphabet, custom] = promotedParams(shownVersion() as ChainDoc);
    expect(alphabet.id).toBe('p1');
    expect(custom.param.visibleWhen).toEqual({ param: 'p1', equals: 'custom' });
    // Without its condition promoted, the row stands on its own
    stopShowing('b64', 'alphabet');
    expect(promotedParams(shownVersion() as ChainDoc)[0].param.visibleWhen).toBeUndefined();
  });

  it('never reuses an id: the counter stays past every parameter the chain has had', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    showOnChain('x2', 'key', 'Key 2');
    stopShowing('x2', 'key');
    showOnChain('b64', 'alphabet', 'Alphabet');
    const v = shownVersion() as ChainDoc;
    expect(v.params.map(p => p.id)).toEqual(['p1', 'p3']);
    expect((v as { lastPorts?: unknown }).lastPorts).toMatchObject({ p: 3 });
    // Out of the hash: the counter is layout
    expect(hashChain({ ...v, lastPorts: { i: 1, o: 1, p: 9 } } as ChainDoc)).toBe(v.hash);
  });
});

describe('the chain’s properties', () => {
  it('changes the card without a new version, the document told, every instance showing it', () => {
    const told = jest.fn();
    const off = onChainsChanged(told);
    const k = keyed();
    expect(
      setCard({ id: k.id, hash: k.hash }, { name: 'Keyed', category: 'encode', colour: 'c4' })
    ).toBe(true);
    expect(renameChain({ id: k.id, hash: k.hash }, 'Renamed')).toBe(true);
    off();
    expect(told).toHaveBeenCalled();
    expect(instanceOf('n6').definition.hash).toBe(k.hash);
    expect(instanceOf('n6').definition.card).toEqual({
      name: 'Renamed',
      category: 'encode',
      colour: 'c4',
    });
    const written = chainsForManifest(undefined) as ChainDoc[];
    expect(written[0].card.name).toBe('Renamed');
    expect(written[0].hash).toBe(k.hash);
    expect(renameChain({ id: k.id, hash: k.hash }, '')).toBe(false);
    expect(renameChain({ id: k.id, hash: k.hash }, 'x'.repeat(65))).toBe(false);
  });

  it('reorders the interface without a new version; the pair makes one', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    showOnChain('x2', 'key', 'Key 2');
    const v = shownVersion() as ChainDoc;
    expect(setInterfaceOrder('params', ['p2', 'p1'])).toBe(true);
    const ordered = shownVersion() as ChainDoc;
    expect(ordered.hash).toBe(v.hash);
    expect(promotedParams(ordered).map(p => p.id)).toEqual(['p2', 'p1']);
    // A second output, then the outputs reordered by their nodes' order
    useSheetStore.getState().addNode({ kind: 'chainOutput' }, xy(1200, 300));
    const added = useSheetStore
      .getState()
      .nodes.find(n => n.kind === 'chainOutput' && n.id !== 'c2');
    if (added?.kind !== 'chainOutput') throw new Error('output');
    useSheetStore.getState().connect({ node: 'x1', port: 'out' }, { node: added.id, port: 'in' });
    const twoOuts = shownVersion() as ChainDoc;
    expect(setInterfaceOrder('outputs', [added.raw.port, 'o1'])).toBe(true);
    const reordered = shownVersion() as ChainDoc;
    expect(reordered.hash).toBe(twoOuts.hash);
    expect(reordered.outputs.map(o => o.port)).toEqual([added.raw.port, 'o1']);
    // The pair: Data → the bytes output, a new version
    expect(setPair({ from: 'i1', to: added.raw.port })).toBe(true);
    const paired = shownVersion() as ChainDoc;
    expect(paired.hash).not.toBe(reordered.hash);
    expect(paired.pair).toEqual({ from: 'i1', to: added.raw.port });
  });
});

describe('Collapse and Expand on the page', () => {
  it('collapses a selection into a new document chain, one edit, values unchanged', () => {
    const told = jest.fn();
    const off = onChainsChanged(told);
    const before = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx2']);
    expect(collapse(['rev', 'rev2'])).toBe(true);
    off();
    expect(told).toHaveBeenCalledTimes(1);
    const store = useSheetStore.getState();
    const instance = store.nodes.find(n => n.kind === 'chain' && n.id !== 'n5' && n.id !== 'n6');
    if (instance?.kind !== 'chain') throw new Error('instance');
    expect(instance.definition.card.name).toBe('Chain 1');
    expect(instance.definition.history).toEqual([]);
    expect(store.selected).toEqual([instance.id]);
    expect(useChainsStore.getState().bases).toEqual({});
    expect(readsOf(store, useChainsStore.getState().versions, ['hx2'])).toEqual(before);
    // Saved with the document
    const written = chainsForManifest(undefined) as ChainDoc[];
    expect(written.some(c => c.id === instance.definition.id)).toBe(true);
    // Expanded back: the same values, the version kept (its chain's latest)
    expect(expand(instance.id)).toBe(true);
    const after = useSheetStore.getState();
    expect(after.nodes.some(n => n.id === instance.id)).toBe(false);
    expect(readsOf(after, useChainsStore.getState().versions, ['hx2'])).toEqual(before);
  });

  it('refuses in words and changes nothing', () => {
    const nodes = useSheetStore.getState().nodes;
    const versions = useChainsStore.getState().versions;
    expect(collapse(['hx', 'hx2'])).toBe(false);
    expect(useDocStore.getState().message?.text).toContain('make no chain');
    expect(useSheetStore.getState().nodes).toBe(nodes);
    expect(useChainsStore.getState().versions).toBe(versions);
  });

  it('collapses inside a definition into a nested chain, the outer a new version', () => {
    openInstance('n5');
    const outer = shownVersion() as ChainDoc;
    expect(collapse(['x1', 'x2'])).toBe(true);
    const now = shownVersion() as ChainDoc;
    expect(now.hash).not.toBe(outer.hash);
    expect(now.history).toEqual([outer.hash]);
    const nested = now.sheet.nodes.find(n => n.type === 'chain') as { chain: string; hash: string };
    expect(nested).toBeTruthy();
    expect(useChainsStore.getState().versions.some(v => v.hash === nested.hash)).toBe(true);
    goTo(0);
    expect(instanceOf('n6').definition.hash).toBe(now.hash);
  });

  it('refuses a promoted target inside a definition', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    const v = shownVersion();
    expect(collapse(['x1', 'x2'])).toBe(false);
    expect(useDocStore.getState().message?.text).toContain('shown on this chain');
    expect(shownVersion()).toBe(v);
  });

  it('collapses all of a tab but its File nodes', () => {
    expect(collapseAll()).toBe(true);
    const kinds = useSheetStore.getState().nodes.map(n => n.kind);
    expect(kinds.filter(k => k === 'file').length).toBe(2);
    expect(kinds.filter(k => k !== 'file')).toEqual(['chain']);
    expect(allSheets()[0].nodes.length).toBe(3);
  });
});
