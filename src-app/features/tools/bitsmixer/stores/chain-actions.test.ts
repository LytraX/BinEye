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
import { goTo, onChainsChanged, openAlone, openInstance, useOpenChain } from './open-chain';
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
import * as chainEdit from '@shared/tools/bitsmixer/chain-edit';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { renderHook } from '@testing-library/react';
import { useChainValues } from '@/bitsmixer/features/nodes/promote-menu';

beforeAll(() => registerOpTexts());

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
    const instance = useSheetStore.getState().selected[0];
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
    const instance = instanceOf(useSheetStore.getState().selected[0]);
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
    const told = jest.fn();
    const off = onChainsChanged(told);
    const hash = (shownVersion() as ChainDoc).hash;
    expect(setInterfaceOrder('outputs', [...ports].reverse())).toBe(true);
    off();
    expect(told).toHaveBeenCalledTimes(1);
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
      id = useSheetStore.getState().selected[0];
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
    expect(collapse(useSheetStore.getState().selected)).toBe(true);
    const outer = useSheetStore.getState().selected[0];
    expect(openInstance(outer)).toBe(true);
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
