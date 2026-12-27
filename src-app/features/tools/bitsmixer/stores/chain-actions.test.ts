import '@i18n';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import { CHAIN_NAME_MAX, type ChainDoc, type ManifestDoc } from '@shared/format/bitsmixer/schema';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { applyHistory, resetHistory } from './history';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';
import { chainsForManifest, useChainsStore, versionOf } from './chains';
import { useDocStore } from './doc-store';
import { useSourceStore } from './source-store';
import { promotedParams } from '@shared/tools/bitsmixer/chain-texts';
import { goTo, openAlone, openInstance, useOpenChain } from './open-chain';
import {
  collapse,
  collapseAll,
  collapseRefused,
  copiedChain,
  selectionPlan,
  sheetPlan,
  duplicateChain,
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
import * as chainEdit from '@shared/tools/bitsmixer/chain-edit';
import { sizedParam } from '@shared/tools/bitsmixer/op-spec';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { fireEvent, render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { useChainValues, withChainValues } from '@/bitsmixer/features/nodes/promote-menu';
import { ParamRow } from '@/bitsmixer/features/nodes/param-row';
import { DEFAULT_MARGIN } from '@shared/domain/placement';
import { chainPortSize } from '@shared/tools/bitsmixer/edit/chain-port-layout';
import { outputsShownOf, rowsShown } from '@shared/tools/bitsmixer/param-rows';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import * as ports from '@shared/tools/bitsmixer/edit/wires';

beforeAll(() => registerOpTexts());

const chainFromSheet = (note?: (text: string) => void) =>
  copiedChain(sheetPlan(useSheetsStore.getState().activeId), note);

/** The sheet store's state a refusal must leave as it was */
const sheetState = () => {
  const { nodes, edges, selected, zStack, nextId } = useSheetStore.getState();
  return { nodes, edges, selected, zStack, nextId };
};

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
  loadDoc(manifest);
}

/** A document's manifest into the stores, its tab shown */
function loadDoc(manifest: ManifestDoc): void {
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
function openedInstanceId(): string {
  const instance = useOpenChain.getState().levels[0]?.instance;
  if (!instance) throw new Error('an instance should be open');
  return instance;
}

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

  it('keeps a length that follows an enum: the one inside, or the one promoted beside it', () => {
    const at = { x: 0, y: 900 };
    const id = useSheetStore.getState().addNode({ kind: 'op', op: 'pq.slhdsa.keygen' }, at);
    useSheetStore.getState().setParam(id, 'set', 'shake192f');
    expect(collapse([id])).toBe(true);
    expect(showOnChain(id, 'seed', 'Seed')).toBe(true);
    // The set stays inside: its length, with nothing left to follow
    const alone = promotedParams(shownVersion() as ChainDoc)[0].param;
    expect(alone).toMatchObject({ constraint: { len: 72 }, actionBytes: 72 });
    expect(alone.lenBy).toBeUndefined();
    // The set on the chain too: the seed follows it there
    expect(showOnChain(id, 'set', 'Parameter set')).toBe(true);
    const [seed, set] = promotedParams(shownVersion() as ChainDoc);
    expect(seed.param.lenBy?.param).toBe(set.id);
    const sized = (value: string) =>
      sizedParam({ params: [] }, seed.param, { [set.id]: value }).constraint;
    expect(sized('shake192f')).toEqual({ len: 72 });
    expect(sized('sha2v256s')).toEqual({ len: 96 });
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
    const k = keyed();
    expect(
      setCard({ id: k.id, hash: k.hash }, { name: 'Keyed', category: 'encode', colour: 'c4' })
    ).toBe(true);
    expect(renameChain({ id: k.id, hash: k.hash }, 'Renamed')).toBe(true);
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
    expect(renameChain({ id: k.id, hash: k.hash }, 'x'.repeat(CHAIN_NAME_MAX + 1))).toBe(false);
    // The cap is the schema's, in characters (an astral one is one)
    expect(renameChain({ id: k.id, hash: k.hash }, '\u{1F600}'.repeat(CHAIN_NAME_MAX))).toBe(true);
    expect(renameChain({ id: k.id, hash: k.hash }, 'y'.repeat(CHAIN_NAME_MAX))).toBe(true);
    expect(instanceOf('n6').definition.card.name).toBe('y'.repeat(CHAIN_NAME_MAX));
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
    const before = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx2']);
    expect(collapse(['rev', 'rev2'])).toBe(true);
    expect(shownVersion()?.card.name).toBe('Chain 1');
    goTo(0);
    const store = useSheetStore.getState();
    const instance = store.nodes.find(n => n.kind === 'chain' && n.id !== 'n5' && n.id !== 'n6');
    if (instance?.kind !== 'chain') throw new Error('instance');
    expect(instance.definition.card.name).toBe('Chain 1');
    expect(instance.definition.history).toEqual([]);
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
    expect(useOpenChain.getState().levels).toHaveLength(2);
    goTo(1);
    const now = shownVersion() as ChainDoc;
    expect(now.hash).not.toBe(outer.hash);
    expect(now.history).toEqual([outer.hash]);
    const nested = now.sheet.nodes.find(n => n.type === 'chain') as { chain: string; hash: string };
    expect(nested).toBeTruthy();
    expect(useChainsStore.getState().versions.some(v => v.hash === nested.hash)).toBe(true);
    goTo(0);
    expect(instanceOf('n6').definition.hash).toBe(now.hash);
  });

  it('undoes a nested collapse along with its parent version', () => {
    expect(openInstance('n5')).toBe(true);
    const before = shownVersion();
    const nodes = useSheetStore.getState().nodes;
    resetHistory();
    expect(collapse(['x1', 'x2'])).toBe(true);
    expect(applyHistory('undo')).toBe(true);
    expect(shownVersion()).toBe(before);
    expect(useSheetStore.getState().nodes).toEqual(nodes);
    goTo(0);
    expect(instanceOf('n5').definition).toEqual(before);
    expect(instanceOf('n6').definition).toEqual(before);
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
    expect(shownVersion()?.inputs).toHaveLength(1);
    expect(shownVersion()?.outputs).toEqual([]);
    goTo(0);
    const kinds = useSheetStore.getState().nodes.map(n => n.kind);
    expect(kinds.filter(k => k === 'file').length).toBe(2);
    expect(kinds.filter(k => k !== 'file')).toEqual(['chain']);
    expect(allSheets()[0].nodes.length).toBe(3);
  });

  function plainByteRun() {
    const { nodes, edges } = useSheetStore.getState();
    const ids = new Set(['in', 'rev', 'rev2', 'hx2']);
    return {
      nodes: nodes
        .filter(n => ids.has(n.id))
        .map(n => (n.id === 'in' ? { ...n, kind: 'input' as const, source: 'src-1' } : n)),
      edges: edges.filter(e => ids.has(e.from.node) && ids.has(e.to.node)),
    };
  }

  it('infers both values on Input ports, exposes terminal outputs, and undoes the open collapse', () => {
    const { nodes, edges } = plainByteRun();
    const terminal = {
      id: 'terminal',
      kind: 'op' as const,
      op: 'bytes.order.reverse',
      params: {},
      ...xy(1150, 900),
    };
    useSheetStore.setState({
      nodes: [...nodes, terminal],
      edges: [...edges, edge('in', 'terminal')],
      selected: ['in'],
    });
    const before = sheetState();
    const sources = useSourceStore.getState().sources;
    const versions = useChainsStore.getState().versions;
    resetHistory();
    expect(collapseAll()).toBe(true);
    const version = shownVersion();
    if (!version) throw new Error('the collapsed chain should be open');
    const input = version.sheet.nodes.find(n => n.type === 'chainInput');
    expect(input).toMatchObject({
      id: 'in',
      valueType: 'bytes',
      default: { form: 'text', value: 'hi' },
      test: { form: 'text', value: 'hi' },
    });
    const outputIds = version.outputs.map(o => o.node);
    expect(
      version.sheet.edges.filter(e => outputIds.includes(e.to.node)).map(e => e.from.node)
    ).toEqual(['rev2', 'terminal']);
    expect(version.sheet.nodes.some(n => n.id === 'hx2' && n.type === 'monitor')).toBe(true);
    expect(version.sources).toEqual([]);
    useSheetStore.getState().setViewport({ x: 25, y: 40, zoom: 0.8 });
    expect(applyHistory('undo')).toBe(true);
    expect(shownVersion()).toBeUndefined();
    expect(sheetState()).toMatchObject({ nodes: before.nodes, edges: before.edges });
    expect(useSourceStore.getState().sources).toEqual(sources);
    expect(useChainsStore.getState().versions).toEqual(versions);
    expect(applyHistory('undo')).toBe(false);
  });

  it('prepares an independent library chain from a sheet without changing the document', () => {
    useSheetStore.setState(plainByteRun());
    const before = sheetState();
    const versions = useChainsStore.getState().versions;
    const copy = chainFromSheet();
    expect(copy).toMatchObject({ card: { name: 'Sheet 1' }, inputs: [{ port: 'i1', node: 'in' }] });
    expect(copy?.outputs).toHaveLength(1);
    expect(sheetState()).toEqual(before);
    expect(useChainsStore.getState().versions).toBe(versions);
    expect(shownVersion()).toBeUndefined();
  });

  /** A definition without what is new in each */
  const body = (chain: ChainDoc | null | undefined) => ({ ...chain, id: '', hash: '' });

  it('copies a selection into the chain that Collapse makes of it, the sheet unchanged', () => {
    const ids = ['rev', 'hx2', 'rev2'];
    const before = sheetState();
    const versions = useChainsStore.getState().versions;
    const copy = copiedChain(selectionPlan(ids));
    expect(copy?.card.name).toBe('Chain 1');
    expect(copy?.sheet.nodes.filter(n => ids.includes(n.id))).toHaveLength(3);
    expect(sheetState()).toEqual(before);
    expect(useChainsStore.getState().versions).toBe(versions);
    expect(collapse(ids)).toBe(true);
    expect(body(copy)).toEqual(body(shownVersion()));
  });

  it('copies a selection of an open definition, an input’s source with it', () => {
    openInstance('n5');
    const key = useSheetStore.getState().addNode({ kind: 'input', mode: 'hex' }, { x: 0, y: 300 });
    useSheetStore.getState().connect({ node: key, port: 'out' }, { node: 'x2', port: 'key' });
    const shown = shownVersion();
    const copy = copiedChain(selectionPlan([key, 'x2', 'b64']));
    expect(copy?.sources).toHaveLength(1);
    expect(shownVersion()).toBe(shown);
    expect(collapse([key, 'x2', 'b64'])).toBe(true);
    expect(body(copy)).toEqual(body(shownVersion()));
  });

  it('says beforehand why a selection can’t be a chain, and says nothing in the toolbar', () => {
    expect(collapseRefused(['rev', 'rev2'])).toEqual({ collapse: null, copy: null });
    const { collapse: why, copy } = collapseRefused(['hx', 'hx2']);
    expect(why).toMatch(/^Select an op, an input or a chain/);
    expect(copy).toBe(why);
    // What the chain shows of a node stays with it: a copy can be taken
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    expect(collapseRefused(['x1', 'x2'])).toEqual({
      collapse: expect.stringMatching(/Key is shown on this chain/),
      copy: null,
    });
    expect(copiedChain(selectionPlan(['x1', 'x2']))?.params).toEqual([]);
    expect(useDocStore.getState().message).toBeNull();
  });

  it('gives two duplicates separate names and empty histories', () => {
    const version = { ...keyed(), history: ['sha256:' + 'f'.repeat(64)] };
    expect(duplicateChain(version)).toBe(true);
    const first = shownVersion();
    expect(duplicateChain(version)).toBe(true);
    const second = shownVersion();
    expect(first).toMatchObject({ card: { name: 'Keyed copy' }, history: [] });
    expect(second).toMatchObject({ card: { name: 'Keyed copy 2' }, history: [] });
    expect(first?.id).not.toBe(second?.id);
  });

  it('infers Number and List inputs with their default and test readings', () => {
    useSourceStore.getState().put('list-data', {
      ref: {
        id: 'list-data',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'text',
        value: '1,5\n2,5',
      },
      state: 'ready',
      value: { text: '1,5\n2,5' },
      size: 7,
    });
    useSheetStore.setState({
      nodes: [
        { id: 'num', x: 0, y: 0, kind: 'input.number', bits: 64, signed: true, text: '42' },
        {
          id: 'list',
          x: 0,
          y: 320,
          kind: 'input.list',
          itemType: 'number',
          source: 'list-data',
          mark: 'comma',
          group: 'dot',
          as: 'floating',
        },
        { id: 'first', x: 360, y: 320, kind: 'op', op: 'list.shape.first', params: {} },
      ],
      edges: [edge('list', 'first')],
    });
    resetHistory();
    expect(collapseAll()).toBe(true);
    const version = shownVersion();
    const number = { form: 'number', value: '42', numberReading: { bits: 64, signed: true } };
    const list = {
      form: 'list',
      value: '1,5\n2,5',
      listReading: { mark: 'comma', group: 'dot', as: 'floating' },
    };
    expect(version?.sheet.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'num',
          type: 'chainInput',
          valueType: 'number',
          default: number,
          test: number,
        }),
        expect.objectContaining({
          id: 'list',
          type: 'chainInput',
          valueType: 'list<number>',
          default: list,
          test: list,
        }),
      ])
    );
    expect(version?.outputs).toHaveLength(1);
  });

  it('keeps an invalid source on its List node so Collapse preserves the draft', () => {
    const text = '1,5\n2,3.456';
    useSourceStore.getState().put('list-data', {
      ref: {
        id: 'list-data',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'text',
        value: text,
      },
      state: 'ready',
      value: { text },
      size: text.length,
    });
    useSheetStore.setState({
      nodes: [
        {
          id: 'list',
          x: 0,
          y: 0,
          kind: 'input.list',
          itemType: 'number',
          source: 'list-data',
          mark: 'comma',
          group: 'dot',
          as: 'floating',
        },
      ],
      edges: [],
    });
    expect(collapseAll()).toBe(true);
    expect(shownVersion()).toMatchObject({
      inputs: [],
      sheet: { nodes: [{ id: 'list', type: 'listInput' }] },
      sources: [{ value: text }],
    });
  });

  it('reserves room to unfold both fields of stacked List inputs', () => {
    const text = '1\n2\n3\n4\n5\n6\n7\n8';
    useSourceStore.getState().put('list-data', {
      ref: {
        id: 'list-data',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'text',
        value: text,
      },
      state: 'ready',
      value: { text },
      size: text.length,
    });
    useSheetStore.setState({
      nodes: [0, 1].flatMap(index => [
        {
          id: `list-${index}`,
          x: 0,
          y: index * 200,
          kind: 'input.list' as const,
          itemType: 'number' as const,
          source: 'list-data',
          mark: 'dot' as const,
          group: 'none' as const,
          as: 'automatic' as const,
        },
        {
          id: `count-${index}`,
          x: 500,
          y: index * 200,
          kind: 'op' as const,
          op: 'list.shape.count',
          params: {},
        },
      ]),
      edges: [edge('list-0', 'count-0'), edge('list-1', 'count-1')],
    });
    expect(collapseAll()).toBe(true);
    const inputs = shownVersion()?.sheet.nodes.filter(n => n.type === 'chainInput') ?? [];
    expect(inputs).toHaveLength(2);
    expect(inputs[0].x).toBe(inputs[1].x);
    expect(inputs[1].y - inputs[0].y).toBeGreaterThanOrEqual(
      chainPortSize('list<number>', true).height + DEFAULT_MARGIN
    );
  });

  it('exposes only the first output of a terminal operation and clears a neighboring monitor', () => {
    useSheetStore.setState({
      nodes: [
        { id: 'repair', x: 100, y: 100, kind: 'op', op: 'text.encoding.fix-mojibake', params: {} },
        {
          id: 'text',
          x: 390,
          y: 100,
          kind: 'monitor.text',
          encoding: 'utf-8',
          width: 350,
          height: 190,
        },
      ],
      edges: [],
    });
    const terminal = useSheetStore.getState().nodes.find(n => n.id === 'repair');
    if (!terminal) throw new Error('Expected the terminal operation');
    expect(
      ports
        .portsOf(terminal)
        .filter(p => p.direction === 'out')
        .map(p => p.id)
    ).toEqual(['out', 'what']);
    const check = (version: ChainDoc | undefined | null) => {
      expect(version?.outputs).toHaveLength(1);
      const output = version?.sheet.nodes.find(n => n.type === 'chainOutput');
      expect(output).toMatchObject({ valueType: 'text' });
      expect(version?.sheet.edges).toEqual([edge('repair', output?.id ?? '')]);
      expect(output?.x).toBeGreaterThan(100);
      expect(output?.y).toBeGreaterThan(100 + 190);
    };
    check(chainFromSheet());
    expect(collapseAll()).toBe(true);
    check(shownVersion());
  });

  it('opens and saves a chain with an unsupported inferred output and names the omission', () => {
    useSheetStore.setState({
      nodes: [{ id: 'first', x: 0, y: 0, kind: 'op', op: 'list.shape.first', params: {} }],
      edges: [],
    });
    const note = jest.fn();
    const outputTypeOf = ports.outputTypeOf;
    const types = jest
      .spyOn(ports, 'outputTypeOf')
      .mockImplementation((sheet, from) =>
        from.node === 'first' && from.port === 'out' ? 'any' : outputTypeOf(sheet, from)
      );
    try {
      expect(chainFromSheet(note)?.outputs).toEqual([]);
      expect(note).toHaveBeenCalledWith(expect.stringMatching(/First.*\(any\)/i));
      expect(collapseAll()).toBe(true);
      expect(shownVersion()?.outputs).toEqual([]);
      expect(useOpenChain.getState().levels.at(-1)?.notice).toMatch(/First.*\(any\)/i);
    } finally {
      types.mockRestore();
    }
  });

  it.each(['document', 'built-in'])(
    'duplicates the %s version and opens an editable copy',
    origin => {
      const original = keyed();
      const version: ChainDoc =
        origin === 'built-in'
          ? { ...original, id: 'encode.test.keyed', card: { ...original.card, category: 'encode' } }
          : original;
      expect(duplicateChain(version)).toBe(true);
      const copy = shownVersion();
      expect(copy).toMatchObject({
        card: { ...version.card, name: 'Keyed copy' },
        hash: version.hash,
        sheet: version.sheet,
      });
      expect(copy?.id).toMatch(/^ch-[0-9a-f]{32}$/);
      expect(copy?.id).not.toBe(version.id);
      expect(useOpenChain.getState().levels.at(-1)?.instance).toBeNull();
    }
  );
});

describe('Expand’s sources and the version, refusals put back whole', () => {
  /** Two Inputs on the tab, a UTF-16LE text and hex bytes with a view and a file name, joined */
  function withInputs(): void {
    const put = (id: string, ref: Record<string, unknown>, hex: string) =>
      useSourceStore.getState().put(id, {
        ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', ...ref } as never,
        state: 'ready',
        value: { hex },
        size: hex.length / 2,
      });
    put('src-u', { form: 'text', value: 'AB', encoding: 'utf-16le' }, '41004200');
    put('src-h', { form: 'hex', value: 'cafe', view: 'text', name: 'two.bin' }, 'cafe');
    useSheetStore.setState(s => ({
      nodes: [
        ...s.nodes,
        { id: 'u', kind: 'input', source: 'src-u', ...xy(0, 900) },
        { id: 'h', kind: 'input', source: 'src-h', ...xy(0, 1100) },
        { id: 'cat', kind: 'op', op: 'bytes.join.concat', params: {}, ...xy(400, 900) } as OpNode,
        { id: 'hc', kind: 'monitor.hex', width: 300, height: 100, ...xy(800, 900) } as never,
      ],
      edges: [
        ...s.edges,
        edge('u', 'cat', 'out', 'a'),
        edge('h', 'cat', 'out', 'b'),
        edge('cat', 'hc'),
      ],
      zStack: [...s.zStack, 'u', 'h', 'cat', 'hc'],
    }));
  }

  it('expands each Input’s source whole: its encoding, form, view and name', () => {
    withInputs();
    const before = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hc']);
    expect(before.hc[0]).toContain('in(41004200)');
    expect(collapse(['u', 'h', 'cat'])).toBe(true);
    const instance = openedInstanceId();
    goTo(0);
    expect(expand(instance)).toBe(true);
    const after = useSheetStore.getState();
    expect(readsOf(after, useChainsStore.getState().versions, ['hc'])).toEqual(before);
    const refs = after.nodes.flatMap(n =>
      n.kind === 'input' ? [useSourceStore.getState().sources[n.source]?.ref] : []
    );
    const without = (r: unknown) => {
      const { id: _id, ...rest } = r as { id: string };
      void _id;
      return rest;
    };
    const inline = { kind: 'data', kindVersion: 1, mode: 'inline' };
    expect(refs.map(without)).toEqual([
      { ...inline, form: 'text', value: 'AB', encoding: 'utf-16le' },
      { ...inline, form: 'hex', value: 'cafe', view: 'text', name: 'two.bin' },
    ]);
  });

  it('keeps the version an expanded instance used in the chains store', () => {
    expect(collapse(['rev', 'rev2'])).toBe(true);
    const id = openedInstanceId();
    goTo(0);
    const instance = instanceOf(id);
    const key = chainEdit.versionKey(instance.definition);
    expect(expand(instance.id)).toBe(true);
    const versions = useChainsStore.getState().versions;
    expect(versions.some(v => chainEdit.versionKey(v) === key)).toBe(true);
  });

  it('refuses a wire into a shown parameter’s port, in words, with no new version', async () => {
    // An earlier refusal's flash is over
    await new Promise(done => setTimeout(done, 0));
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    const v = shownVersion() as ChainDoc;
    const flash = useOpenChain.getState().flash;
    const state = sheetState();
    useSheetStore.getState().connect({ node: 'c1', port: 'out' }, { node: 'x1', port: 'key' });
    expect(shownVersion()).toBe(v);
    expect(useOpenChain.getState().refusal).toEqual({
      key: 'tools.bitsmixer.chainEdit.refused.promotedWired',
      values: { param: 'Key' },
    });
    expect(useOpenChain.getState().flash).toBe(flash + 1);
    expect(sheetState()).toEqual(state);
    // The shared step refuses such a body on its own
    const wired = {
      ...v,
      sheet: { ...v.sheet, edges: [...v.sheet.edges, edge('c1', 'x1', 'out', 'key')] },
    };
    expect(chainEdit.chainRefusal(wired, useChainsStore.getState().versions)).toMatchObject({
      key: 'tools.bitsmixer.chainEdit.refused.promotedWired',
    });
  });

  it('joins only a row that takes the value the same way', () => {
    const doc = (first: string, firstOp: string) =>
      ({
        ...keyed(),
        params: [{ id: 'p1', name: 'P', order: 0, targets: [{ node: 'a', param: first }] }],
        sheet: { nodes: [{ id: 'a', type: 'op', op: firstOp, params: {}, ...xy() }], edges: [] },
      }) as unknown as ChainDoc;
    const node = (op: string) => ({ id: 'b', kind: 'op', op, params: {}, ...xy() }) as OpNode;
    const ids = (d: ChainDoc, n: OpNode, param: string) => joinable(d, n, param).map(p => p.id);
    // The same type and control, other choices: little and big against dec, hex, bin, oct
    expect(ids(doc('order', 'bridge.number.read'), node('bridge.number.to-text'), 'base')).toEqual(
      []
    );
    // Steppers over other ranges: 1 to 9 against 0 to 9
    expect(
      ids(doc('blockSize', 'compress.bzip2.compress'), node('compress.deflate.compress'), 'level')
    ).toEqual([]);
    // The same range: joined
    expect(
      ids(doc('preset', 'compress.xz.compress'), node('compress.deflate.compress'), 'level')
    ).toEqual(['p1']);
  });

  it('gives a joined row the first target’s inner value, so every target computes with it', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    expect(joinPromoted('p1', 'x2', 'key')).toBe(true);
    const v = shownVersion() as ChainDoc;
    const x2 = v.sheet.nodes.find(n => n.id === 'x2') as { params: Record<string, unknown> };
    expect(x2.params.key).toEqual({ hex: '01' });
    // The sheet shown has it too: its next edit keeps it
    const shownX2 = useSheetStore.getState().nodes.find(n => n.id === 'x2') as OpNode;
    expect(shownX2.params.key).toEqual({ hex: '01' });
    useSheetStore.getState().moveNode('b64', 1100, 140);
    const moved = shownVersion()?.sheet.nodes.find(n => n.id === 'x2') as {
      params: Record<string, unknown>;
    };
    expect(moved.params.key).toEqual({ hex: '01' });
    goTo(0);
    // The instance sets no value of its own: both XORs compute with 01
    const graph = project(useSheetStore.getState(), useChainsStore.getState().versions);
    const inner = graph.chains?.[v.hash]?.nodes.x2 as { params: Record<string, unknown> };
    expect(inner.params.key).toEqual({ hex: '01' });
    const reads = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(reads.hx[0].match(/"key":\{"hex":"01"\}/g)).toHaveLength(2);
  });

  it('shows a shown row’s instance value opened from the instance, the inner value on its own', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    goTo(0);
    useSheetStore.getState().setParam('n5', 'p1', { hex: 'aa' });
    openInstance('n5');
    const inside = renderHook(() => useChainValues('x1'));
    expect(inside.result.current.get('key')).toEqual({ wired: false, value: { hex: 'aa' } });
    inside.unmount();
    goTo(0);
    // Its port wired on the sheet: the wire gives the value
    useSheetStore.getState().connect({ node: 'key', port: 'out' }, { node: 'n5', port: 'p1' });
    openInstance('n5');
    const wired = renderHook(() => useChainValues('x1'));
    expect(wired.result.current.get('key')?.wired).toBe(true);
    wired.unmount();
    const ref = { id: (shownVersion() as ChainDoc).id, hash: (shownVersion() as ChainDoc).hash };
    goTo(0);
    expect(openAlone(ref)).toBe(true);
    const alone = renderHook(() => useChainValues('x1'));
    expect(alone.result.current.size).toBe(0);
    alone.unmount();
  });

  it('orders a new parameter after the highest, past a gap a stopped one left', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    showOnChain('x2', 'key', 'Key 2');
    stopShowing('x1', 'key');
    showOnChain('b64', 'alphabet', 'Alphabet');
    expect((shownVersion() as ChainDoc).params.map(p => p.order)).toEqual([1, 2]);
  });

  it('reorders the outputs in one commit and one notice', () => {
    openInstance('n5');
    useSheetStore.getState().addNode({ kind: 'chainOutput' }, xy(1200, 300));
    useSheetStore.getState().addNode({ kind: 'chainOutput' }, xy(1200, 600));
    const outs = useSheetStore.getState().nodes.filter(n => n.kind === 'chainOutput');
    for (const o of outs.slice(1))
      useSheetStore.getState().connect({ node: 'x1', port: 'out' }, { node: o.id, port: 'in' });
    const ports = (shownVersion() as ChainDoc).outputs.map(o => o.port);
    expect(ports).toHaveLength(3);
    const hash = (shownVersion() as ChainDoc).hash;
    expect(setInterfaceOrder('outputs', [...ports].reverse())).toBe(true);
    expect((shownVersion() as ChainDoc).outputs.map(o => o.port)).toEqual([...ports].reverse());
    expect((shownVersion() as ChainDoc).hash).toBe(hash);
  });

  it('drops a removed parameter’s value and form from a nested instance', () => {
    const inner = keyed();
    const holder = {
      ...keyed(),
      id: chainId(9),
      card: { name: 'Holder' },
      sheet: {
        nodes: [
          {
            id: 'k',
            type: 'chain',
            chain: inner.id,
            hash: inner.hash,
            params: { p1: { hex: '0f' } },
            forms: { p1: 'text' },
            ...xy(),
          },
        ],
        edges: [],
      },
    } as unknown as ChainDoc;
    const promoted = {
      ...inner,
      params: [{ id: 'p1', name: 'Key', order: 0, targets: [{ node: 'x1', param: 'key' }] }],
    } as ChainDoc;
    const withParam = { ...promoted, hash: hashChain(promoted) };
    const held = {
      ...holder,
      sheet: {
        ...holder.sheet,
        nodes: [{ ...holder.sheet.nodes[0], hash: withParam.hash }],
      },
    } as ChainDoc;
    const state = { versions: [withParam, { ...held, hash: hashChain(held) }], bases: {} };
    const commit = chainEdit.commitDefinition(
      state as never,
      { id: withParam.id, hash: withParam.hash },
      { ...withParam, params: [] }
    );
    // The holder's new version: it follows the version it holds
    const moved = commit.moves.find(m => m.from.id === chainId(9))?.to as ChainDoc;
    const node = moved.sheet.nodes[0] as { params: object; forms?: object };
    expect(node.params).toEqual({});
    expect(node.forms).toBeUndefined();
  });

  it('puts the sheet back whole after a refused Collapse inside a definition', () => {
    // Fifteen wraps: the outermost chain is 16 deep
    let id = 'n5';
    for (let k = 0; k < 15; k++) {
      expect(collapse([id])).toBe(true);
      id = openedInstanceId();
      goTo(0);
    }
    expect(openInstance(id)).toBe(true);
    const nested = useSheetStore.getState().nodes.find(n => n.kind === 'chain') as { id: string };
    useSheetStore.setState({ selected: [nested.id] });
    const state = sheetState();
    const v = shownVersion();
    // A chain around the nested one would make the outer 17 deep
    expect(collapse([nested.id])).toBe(false);
    expect(shownVersion()).toBe(v);
    expect(sheetState()).toEqual(state);
  });

  it('puts the sheet back whole after a refused Expand inside a definition', () => {
    expect(collapse(['rev', 'rev2'])).toBe(true);
    const id = openedInstanceId();
    goTo(0);
    expect(collapse([id])).toBe(true);
    const nested = useSheetStore.getState().nodes.find(n => n.kind === 'chain') as { id: string };
    useSheetStore.setState({ selected: [nested.id] });
    const state = sheetState();
    const v = shownVersion();
    // The edit step refuses the version the Expand makes
    const spy = jest
      .spyOn(chainEdit, 'chainRefusal')
      .mockReturnValueOnce({ key: 'tools.bitsmixer.chainEdit.refused.depth', values: {} });
    try {
      expect(expand(nested.id)).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(shownVersion()).toBe(v);
    expect(sheetState()).toEqual(state);
  });
});

describe('shown rows inside an instance, joins and edits around them', () => {
  it('draws a shown Regex row inside an instance read-only: nothing commits, no templates', () => {
    const setParam = jest.spyOn(useSheetStore.getState(), 'setParam');
    const spec = specOf('text.regex.find') as OpSpec;
    const pattern = spec.params.find(p => p.id === 'pattern') as OpSpec['params'][number];
    const view = render(
      createElement(ParamRow, {
        nodeId: 'rx',
        opId: spec.id,
        param: pattern,
        value: 'a+',
        wiredFrom: null,
        promotedAs: 'Pattern',
        onChain: 'value',
      })
    );
    const field = view.container.querySelector('[data-bm-regex-input]') as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    const templates = view.container.querySelector(
      '[data-bm-regex-templates-button]'
    ) as HTMLButtonElement;
    expect(templates.disabled).toBe(true);
    fireEvent.change(field, { target: { value: 'b+' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    expect(setParam).not.toHaveBeenCalled();
    setParam.mockRestore();
    view.unmount();
  });

  it('keeps a shown row’s inner form while the instance sets no value of its own', () => {
    const inner = { n: 255, key: { hex: '6869' } };
    const forms = { n: 'hex', key: 'text' } as const;
    const none = new Map([
      ['n', { wired: false }],
      ['key', { wired: false }],
    ]);
    expect(withChainValues(inner, forms, none)).toEqual({ params: inner, forms });
    // With its own value the instance's form comes too, and its absence is the default form
    const own = new Map([
      ['n', { wired: false, value: 16, form: 'hex' as const }],
      ['key', { wired: false, value: { hex: '01' } }],
    ]);
    expect(withChainValues(inner, forms, own)).toEqual({
      params: { n: 16, key: { hex: '01' } },
      forms: { n: 'hex' },
    });
  });

  it('shows the rows and outputs the instance’s value turns on (GCM over an inner CBC)', () => {
    const aes = specOf('cipher.aes.encrypt') as OpSpec;
    const inner = { ...defaultParams(aes), mode: 'cbc' };
    const gcm = withChainValues(
      inner,
      undefined,
      new Map([['mode', { wired: false, value: 'gcm' }]])
    );
    const none = new Set<string>();
    expect(rowsShown(aes, gcm.params, none)).toEqual(
      expect.arrayContaining(['nonce', 'aad', 'tagLength'])
    );
    expect(rowsShown(aes, gcm.params, none)).not.toContain('iv');
    expect(outputsShownOf(aes, gcm.params, none).map(o => o.id)).toEqual(['out', 'tag']);
    // Inside, CBC's
    expect(outputsShownOf(aes, inner, none).map(o => o.id)).toEqual(['out']);
  });

  it('joins a row to a first target left at its default: both compute with that default', () => {
    openInstance('n5');
    const store = useSheetStore.getState();
    const a = store.addNode({ kind: 'op', op: 'generate.list.range' }, xy(300, 500));
    const b = store.addNode({ kind: 'op', op: 'generate.list.range' }, xy(700, 500));
    // The first target's To left unstored, as a definition may leave a default
    useSheetStore.setState(s => ({
      nodes: s.nodes.map(n => {
        if (n.id !== a || n.kind !== 'op') return n;
        const { to: _to, ...params } = n.params;
        void _to;
        return { ...n, params };
      }),
    }));
    expect(showOnChain(a, 'to', 'To')).toBe(true);
    const p = (shownVersion() as ChainDoc).params[0].id;
    expect(joinPromoted(p, b, 'from')).toBe(true);
    const v = shownVersion() as ChainDoc;
    const node = (id: string) =>
      v.sheet.nodes.find(n => n.id === id) as { params: Record<string, unknown> };
    const range = specOf('generate.list.range') as OpSpec;
    expect(defaultParams(range).from).not.toEqual(defaultParams(range).to);
    expect(node(b).params.from).toEqual(defaultParams(range).to);
    const graph = project(useSheetStore.getState(), useChainsStore.getState().versions);
    const shown = (id: string) => graph.nodes[id] as { params?: Record<string, unknown> };
    expect({ ...defaultParams(range), ...shown(a).params }.to).toEqual(shown(b).params?.from);
  });

  it('keeps typing made just before a refused wire', () => {
    openInstance('n5');
    showOnChain('x1', 'key', 'Key');
    const id = useSheetStore.getState().addNode({ kind: 'input' }, xy(0, 500));
    const node = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
    const source = useSourceStore.getState().sources[node.source];
    if (!source) throw new Error('the Input’s source');
    // Typed: the commit waits for the pause
    useSourceStore.getState().put(node.source, {
      ...source,
      ref: { ...source.ref, value: 'abcd' } as never,
      value: { hex: 'abcd' },
      size: 2,
    });
    useSheetStore.getState().connect({ node: 'c1', port: 'out' }, { node: 'x1', port: 'key' });
    expect(useOpenChain.getState().refusal?.key).toBe(
      'tools.bitsmixer.chainEdit.refused.promotedWired'
    );
    expect(useSheetStore.getState().edges.some(e => e.to.port === 'key')).toBe(false);
    const v = shownVersion() as ChainDoc;
    expect(v.sources.map(s => (s as { value: string }).value)).toContain('abcd');
    expect(useSourceStore.getState().sources[node.source]?.ref).toMatchObject({ value: 'abcd' });
  });

  it('retargets a shown parameter that targets an expanded instance’s own parameter', () => {
    // C shows XOR's key as p1; D holds an instance of C and shows that instance's p1 as P
    const c = { ...keyed() };
    const cBody = {
      ...c,
      params: [{ id: 'p1', name: 'Key', order: 0, targets: [{ node: 'x1', param: 'key' }] }],
    } as ChainDoc;
    const cv = { ...cBody, hash: hashChain(cBody) };
    const dBody = {
      ...keyed(),
      id: chainId(8),
      card: { name: 'Holder' },
      inputs: [{ port: 'i1', node: 'c1' }],
      outputs: [{ port: 'o1', node: 'c2' }],
      params: [{ id: 'p1', name: 'P', order: 0, targets: [{ node: 'k', param: 'p1' }] }],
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
          { id: 'k', type: 'chain', chain: cv.id, hash: cv.hash, params: {}, ...xy(300) },
          {
            id: 'c2',
            type: 'chainOutput',
            port: 'o1',
            name: 'Out',
            order: 0,
            valueType: 'text',
            ...xy(900),
          },
        ],
        edges: [edge('c1', 'k', 'out', 'i1'), edge('k', 'c2', 'o1')],
      },
    } as unknown as ChainDoc;
    const dv = { ...dBody, hash: hashChain(dBody) };
    loadDoc({
      tool: 'bitsmixer',
      version: 1,
      id: 'doc-' + '3'.repeat(32),
      sources: [
        { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'hi' },
      ],
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Sheet 1',
          zoom: 1,
          pan: xy(),
          nodes: [
            { id: 'in', type: 'source', source: 'src-1', ...xy() },
            {
              id: 'd',
              type: 'chain',
              chain: dv.id,
              hash: dv.hash,
              params: { p1: { hex: 'aa' } },
              ...xy(400),
            },
            { id: 'hx', type: 'monitor', monitorType: 'hex', width: 300, height: 100, ...xy(900) },
          ],
          edges: [edge('in', 'd', 'out', 'i1'), edge('d', 'hx', 'o1')],
        },
      ],
      chains: [dv, cv],
    } as unknown as ManifestDoc);
    // A promoted target must be an op's parameter for the engine: before, D doesn't compute
    const before = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(before.hx[0]).not.toContain('"key":{"hex":"aa"}');
    expect(openInstance('d')).toBe(true);
    expect(expand('k')).toBe(true);
    const v = shownVersion() as ChainDoc;
    const xor = v.sheet.nodes.find(
      n => (n as { op?: string }).op === 'bits.logic.xor' && n.id !== 'k'
    ) as { id: string };
    expect(v.params).toEqual([
      { id: 'p1', name: 'P', order: 0, targets: [{ node: xor.id, param: 'key' }] },
    ]);
    goTo(0);
    // The instance's P reaches the XOR it now targets
    expect(instanceOf('d').params).toEqual({ p1: { hex: 'aa' } });
    const after = readsOf(useSheetStore.getState(), useChainsStore.getState().versions, ['hx']);
    expect(after.hx[0]).toContain('bits.logic.xor{"key":{"hex":"aa"}}');
  });
});
