/**
 * A document with parts of a newer BinEye, edited: in the stores, as the app holds it. An edit
 * beside such a part, or a chain collapsed or expanded around it, leaves it and what it needs
 * (its wires' converters, its sources, the version of a chain it names) as they were read.
 */
import '@i18n';
import { hashChain, type ChainDoc, type ManifestDoc } from '@shared/format/bitsmixer';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { converterOf } from '@shared/tools/bitsmixer/edit/wires';
import { collapse, expand } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { deleteRefusal, goTo, openInstance, settle, usesOf } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { turnIntoNode } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { lostChainValues } from './lost-values';
import {
  chainWith,
  HEX,
  instanceOf,
  openInStores,
  parsed,
  savedFromStores,
  sheetWith,
  wire,
  xy,
  type Fields,
} from './newer-parts-test-utils';

const sheet = useSheetStore.getState;
const node = (id: string) => sheet().nodes.find(n => n.id === id) as BmUiNode;
const ENCODE = 'text.encoding.encode';
const DECODE = 'text.encoding.decode';
const op = (id: string, opId: string, params: Fields = {}, more: Fields = {}): Fields => ({
  id,
  type: 'op',
  ...xy,
  op: opId,
  opVersion: 1,
  params,
  ...more,
});
/** A node no build has written yet: its ports and its types are unknown here */
const newer = (id: string, more: Fields = {}): Fields => ({
  id,
  type: 'recorder',
  ...xy,
  kindVersion: 3,
  ...more,
});
/** A wire between any two ports */
const link = (from: string, port: string, to: string, input: string) => ({
  from: { node: from, port },
  to: { node: to, port: input },
});
const through = (edge: object, converter: Fields) => ({ ...edge, converter });
const decode = (params: Fields = {}, opVersion = 1): Fields => ({
  op: DECODE,
  opVersion,
  params: { encoding: 'windows-1253', invalid: 'error', bom: 'use', ...params },
});
const encode = (params: Fields = {}, opVersion = 1): Fields => ({
  op: ENCODE,
  opVersion,
  params: { encoding: 'windows-1253', unencodable: 'error', bom: false, ...params },
});

function open(
  nodes: Fields[],
  edges: unknown[] = [],
  converted: unknown[] = [],
  chains?: ChainDoc[]
) {
  const manifest = sheetWith(nodes, edges, chains);
  if (converted.length) (manifest.sheets[0] as Fields).convertedEdges = converted;
  const document = parsed(manifest);
  openInStores(document);
  return document;
}
/** A change of a good node: another place for the Text view */
const edit = () => sheet().moveNode('view', sheet().nodes[0].x + 40, 900);
const settled = () => Promise.resolve();

interface SavedSheet {
  nodes: Fields[];
  edges: Fields[];
  convertedEdges?: Fields[];
}
const sheetOf = (m: ManifestDoc) => m.sheets[0] as unknown as SavedSheet;
/** The saved wires into or from any of these nodes, in a fixed order */
const wiresOf = (m: ManifestDoc, ids: string[]) =>
  [...sheetOf(m).edges, ...(sheetOf(m).convertedEdges ?? [])]
    .filter(e => ids.some(id => [e.from, e.to].some(end => (end as Fields).node === id)))
    .map(e => JSON.stringify(e))
    .sort();
const savedNode = (m: ManifestDoc, id: string) => sheetOf(m).nodes.find(n => n.id === id);

const engine = {
  getNodeRect: () => null,
  getContainerRect: () => null,
  getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
};

describe('a newer instance on a sheet', () => {
  const chain = chainWith();
  const newerInstance = instanceOf(chain, { id: 'new', kindVersion: 2, layers: [1] });
  /** The chain changed since: what the newer instance names isn't its latest version */
  const later = (() => {
    const next = chainWith([op('more', HEX)], { history: [chain.hash] });
    return { ...next, hash: hashChain(next) };
  })();

  it('keeps the chain version only it names, through an edit', async () => {
    const document = open([newerInstance], [], [], [chain, later]);
    edit();
    await settled();
    expect(useChainsStore.getState().versions.map(v => v.hash)).toEqual([chain.hash, later.hash]);
    const after = savedFromStores(document);
    expect(after.chains?.map(c => (c as ChainDoc).hash)).toEqual([chain.hash, later.hash]);
    expect(savedNode(after, 'new')).toEqual(newerInstance);
  });

  it('counts as a use of its version', () => {
    open([newerInstance], [], [], [chain]);
    const ref = { id: chain.id, hash: chain.hash };
    expect(usesOf(ref)).toBe(1);
    // But not as one that an edit of the chain changes
    expect(usesOf(ref, true)).toBe(0);
    expect(deleteRefusal(chain.id)).toMatchObject({ kind: 'used', count: 1 });
  });
});

describe('a newer instance inside a chain', () => {
  const inner = chainWith();
  const held = instanceOf(inner, { id: 'new', kindVersion: 2, layers: [1] });
  const outer = chainWith([held, op('more', HEX)], { id: `ch-${'2'.repeat(32)}` });
  const opened = () => open([instanceOf(outer)], [], [], [inner, outer]);

  it('doesn’t compute after an edit, as before it', () => {
    opened();
    const before = sheet().chains?.graph[outer.hash];
    expect(before?.nodes).not.toHaveProperty('new');
    edit();
    // Another revision of the versions: every definition is read again from the store
    useChainsStore.getState().setVersions({
      versions: useChainsStore.getState().versions.map(v => ({ ...v })),
      bases: {},
    });
    settle();
    expect(sheet().chains?.graph[outer.hash]).toEqual(before);
  });

  it('is said to be newer by the store’s reader, as by the document’s', () => {
    const read = chainReadOf([inner, outer]);
    expect(read.instance(held)).toMatchObject({
      entry: { definition: { hash: inner.hash } },
      reason: {
        key: 'tools.bitsmixer.document.chain.newerInstance',
        values: { name: 'To hex' },
      },
    });
  });

  it('stays opaque in the chain opened, and as it was after an edit there', () => {
    const document = opened();
    openInstance('use');
    expect(node('new').kind).toBe('opaque');
    sheet().moveNode('more', 500, 500);
    sheet().setParam('more', 'case', 'upper');
    goTo(0);
    const chains = savedFromStores(document).chains as ChainDoc[];
    const now = chains.find(c => c.id === outer.id && c.hash !== outer.hash);
    expect(now?.sheet.nodes.find(n => n.id === 'new')).toEqual(held);
  });

  it('stays opaque when the chain is expanded', () => {
    opened();
    expect(expand('use')).toBe(true);
    const out = sheet().nodes.find(n => n.kind === 'opaque');
    expect(out).toMatchObject({ raw: { ...held, id: out?.id } });
    expect(sheet().nodes.some(n => n.kind === 'chain')).toBe(false);
  });
});

describe('a wire with a newer node at one end', () => {
  const ids = ['new', 'bend', 'first'];
  const nodes = [
    newer('new'),
    { id: 'bend', type: 'reroute', ...xy },
    op('text', ENCODE),
    op('text2', ENCODE),
    op('bytes', HEX),
    op('first', 'list.shape.first'),
    op('text3', ENCODE),
    op('text4', ENCODE),
  ];
  const plain = [
    wire('new', 'bend'),
    wire('new', 'first'),
    // Plain into a text port: what the newer node gives is text already
    wire('new', 'text4'),
  ];
  const converted = [
    through(link('hex', 'out', 'new', 'a'), decode()),
    through(link('text', 'out', 'new', 'b'), decode({ encoding: 'utf-8' })),
    through(wire('new', 'bytes'), encode()),
    through(wire('bend', 'text'), decode()),
    // Out of a node whose output follows what the newer node gives
    through(wire('first', 'text2'), decode()),
  ];

  it('keeps its converter, or goes without one, as it was read', async () => {
    const document = open(nodes, plain, converted);
    const before = wiresOf(document, ids);
    edit();
    sheet().addNode({ kind: 'input' }, xy);
    await settled();
    expect(wiresOf(savedFromStores(document), ids)).toEqual(before);
  });

  it('has this build’s converter again once its value comes from a node it knows', () => {
    open(nodes, plain, converted);
    const live = () => sheet().edges.find(e => e.to.node === 'text');
    expect(converterOf(sheet(), live() as never)).toBeNull();
    expect(sheet().connect({ node: 'in', port: 'out' }, { node: 'bend', port: 'in' })).toBe(true);
    expect(converterOf(sheet(), live() as never)).toMatchObject({
      op: DECODE,
      params: { encoding: 'windows-1253' },
    });
  });

  /** The converters of the saved wires into a node */
  const into = (document: ManifestDoc, id: string) =>
    (sheetOf(savedFromStores(document)).convertedEdges ?? [])
      .filter(e => (e.to as Fields).node === id)
      .map(e => e.converter);

  it('keeps its converter when the newer node goes into a chain, and comes back', async () => {
    const document = open(nodes, plain.slice(0, 2), converted.slice(3));
    expect(collapse(['new'])).toBe(true);
    goTo(0);
    await settled();
    expect(into(document, 'text')).toEqual([decode()]);
    expect(expand(sheet().nodes.find(n => n.kind === 'chain')?.id as string)).toBe(true);
    await settled();
    expect(into(document, 'text')).toEqual([decode()]);
    expect(into(document, 'text2')).toEqual([decode()]);
  });

  it('keeps its converter when a bypass puts a newer node at its start', async () => {
    const document = open(
      [newer('new'), op('back', 'bytes.order.reverse'), op('text', ENCODE)],
      [wire('new', 'back')],
      [through(wire('back', 'text'), decode())]
    );
    sheet().setBypass(['back'], true);
    await settled();
    expect(into(document, 'text')).toEqual([decode()]);
    sheet().setBypass(['back'], false);
    await settled();
    expect(into(document, 'text')).toEqual([decode()]);
    expect(sheet().edges.find(e => e.to.node === 'text')?.converter?.raw).toBeUndefined();
  });

  it('becomes a node on Expand where its port takes any type', () => {
    const port = { ...xy, order: 0 };
    const chain = chainWith([], {
      inputs: [],
      sheet: {
        nodes: [
          newer('held'),
          { id: 'b', type: 'chainOutput', port: 'o1', name: 'Text', valueType: 'text', ...port },
        ],
        edges: [],
        convertedEdges: [through(wire('held', 'b'), decode())],
      },
    } as never);
    const document = open(
      [instanceOf(chain), { id: 'bend', type: 'reroute', ...xy }, op('text', ENCODE)],
      [link('use', 'o1', 'bend', 'in'), link('use', 'o1', 'text', 'in')],
      [],
      [chain]
    );
    expect(expand('use')).toBe(true);
    const made = sheet().nodes.find(n => n.kind === 'op' && n.op === DECODE);
    expect(made).toMatchObject({ params: { encoding: 'windows-1253' } });
    // Into the reroute, which would give the bytes on as they are; the text port's wire runs its own
    expect(sheet().edges.find(e => e.to.node === 'bend')?.from.node).toBe(made?.id);
    expect(into(document, 'bend')).toEqual([]);
  });
});

describe('a newer node inside a chain', () => {
  it('that names a source nobody has doesn’t stop the save', () => {
    const list = { id: 'new', type: 'listInput', ...xy, kindVersion: 9, source: 'elsewhere' };
    const chain = chainWith([list]);
    open([instanceOf(chain)], [], [], [chain]);
    expect(lostChainValues(chainReadOf(useChainsStore.getState().versions))).toEqual([]);
  });

  it('keeps a source it may name where this build can’t see, through an edit of the chain', () => {
    const held = newer('new', { parts: [{ from: 'own' }] });
    const own = {
      id: 'own',
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'text',
      value: 'x',
    };
    const chain = chainWith([held, op('more', HEX)], { sources: [own] as never });
    const document = open([instanceOf(chain)], [], [], [chain]);
    openInstance('use');
    sheet().setParam('more', 'case', 'upper');
    goTo(0);
    const now = (savedFromStores(document).chains as ChainDoc[]).find(c => c.hash !== chain.hash);
    expect(now?.sources).toEqual([own]);
  });

  it('takes the instance’s values of its shown parameters when the chain is expanded', () => {
    const held = { ...op('new', HEX, { case: 'lower', glow: 2 }), kindVersion: 9, shape: [1] };
    const chain = chainWith([held], {
      params: [
        { id: 'p1', name: 'Case', targets: [{ node: 'new', param: 'case' }] },
        { id: 'p2', name: 'Size', targets: [{ node: 'new', param: 'size' }] },
      ],
    });
    const use = instanceOf(chain, { params: { p1: 'upper', p2: '16' }, forms: { p2: 'hex' } });
    open([use], [], [], [chain]);
    expect(expand('use')).toBe(true);
    const out = sheet().nodes.find(n => n.kind === 'opaque');
    expect(out?.kind === 'opaque' && out.raw).toEqual({
      ...held,
      id: out?.id,
      x: out?.x,
      y: out?.y,
      params: { case: 'upper', glow: 2, size: '16' },
      forms: { size: 'hex' },
    });
  });
});

describe('a converter of a newer op version, or with a parameter this build doesn’t know', () => {
  const texts = [op('one', ENCODE), op('two', ENCODE), op('three', HEX)];
  const later = decode({ glow: true }, 9);

  it('is written back when it passes a text’s own bytes on', () => {
    for (const converter of [
      encode({ encoding: 'utf-8' }, 9),
      encode({ encoding: 'utf-8', glow: true }),
    ]) {
      const texted = [op('say', 'bridge.number.to-text'), op('three', HEX)];
      const wires = [through(wire('say', 'three'), converter)];
      const document = open(texted, [], wires);
      expect(
        converterOf(sheet(), sheet().edges.find(e => e.to.node === 'three') as never)
      ).toBeTruthy();
      edit();
      expect(wiresOf(savedFromStores(document), ['three'])).toEqual(
        wires.map(w => JSON.stringify(w))
      );
    }
  });

  it('goes whole into the node it’s turned into', () => {
    const document = open(texts, [], [through(wire('hex', 'one'), later)]);
    const edge = sheet().edges.find(e => e.to.node === 'one');
    const id = turnIntoNode(engine, edge as never) as string;
    expect(savedNode(savedFromStores(document), id)).toMatchObject({ ...later, type: 'op' });
  });

  it('is kept when its chain is expanded: on the wire, or on the node it becomes', () => {
    const port = { ...xy, order: 0 };
    const chain = chainWith([], {
      sheet: {
        nodes: [
          { id: 'a', type: 'chainInput', port: 'i1', name: 'Bytes', valueType: 'bytes', ...port },
          op('t', ENCODE),
          op('u', ENCODE),
          { id: 'b', type: 'chainOutput', port: 'o1', name: 'Text', valueType: 'text', ...port },
        ],
        edges: [],
        convertedEdges: [through(wire('a', 't'), later), through(wire('t', 'b'), later)],
      },
    } as never);
    const document = open(
      [instanceOf(chain), op('out', HEX)],
      [link('in', 'out', 'use', 'i1')],
      // The output's text encoded for a bytes port: two conversions in a row, so nodes
      [through(link('use', 'o1', 'out', 'in'), encode({}, 7))],
      [chain]
    );
    expect(expand('use')).toBe(true);
    const after = sheetOf(savedFromStores(document));
    const onWires = (after.convertedEdges ?? []).map(e => e.converter);
    const nodes = after.nodes.filter(n => n.opVersion === 9 || n.opVersion === 7);
    expect(onWires).toContainEqual(later);
    expect([...onWires, ...nodes]).toEqual(
      expect.arrayContaining([
        expect.objectContaining(later),
        expect.objectContaining(encode({}, 7)),
      ])
    );
    expect(onWires.length + nodes.length).toBe(3);
  });
});

describe('collapsing beside a newer node', () => {
  const message = () => useDocStore.getState().message?.text ?? '';
  const portTypes = () =>
    useChainsStore
      .getState()
      .versions.flatMap(v => v.sheet.nodes)
      .flatMap(n => (n.type === 'chainInput' || n.type === 'chainOutput' ? [n.valueType] : []));

  it('gives the chain’s port the type of the port that reads it', () => {
    open([newer('new'), op('num', 'bridge.number.to-text')], [wire('new', 'num')]);
    expect(collapse(['num'])).toBe(true);
    expect(portTypes()).toEqual(['number']);
    goTo(0);

    // Out of the chain, through a bend, and through a converter: what goes in is bytes
    const bend = { id: 'bend', type: 'reroute', ...xy };
    const document = open(
      [newer('new'), bend, op('text', ENCODE)],
      [wire('new', 'bend')],
      [through(wire('bend', 'text'), decode())]
    );
    expect(collapse(['new'])).toBe(true);
    expect(portTypes()).toEqual(['bytes']);
    goTo(0);
    expect(sheetOf(savedFromStores(document)).convertedEdges).toEqual([
      through(wire('bend', 'text'), decode()),
    ]);
  });

  it('is refused in words when its readers want different types, or none tells one', () => {
    const readers = [op('num', 'bridge.number.to-text'), op('text', ENCODE)];
    const wires = [wire('new', 'num'), wire('new', 'text')];
    open([newer('new', { name: 'Speed' }), ...readers], wires);
    const before = sheet().nodes;
    expect(collapse(['num', 'text'])).toBe(false);
    expect(message()).toContain('Speed');
    expect(message()).toMatch(/number.*text/);
    expect(sheet().nodes).toBe(before);

    open([newer('new', { name: 'Speed' }), newer('more')], [wire('new', 'more')]);
    expect(collapse(['new'])).toBe(false);
    expect(message()).toContain('Speed');
  });
});

describe('deleting a newer node', () => {
  const image = { url: 'a.png', source: 'src-2', size: 1 };
  it.each([
    ['an Input', { type: 'input', source: 'src-2' }],
    ['a List', { type: 'listInput', source: 'src-2' }],
    ['a File', { type: 'source', source: 'src-2' }],
    ['a Report', { type: 'monitor', monitorType: 'report', images: [image] }],
  ])('%s: its source goes with it, and an undo brings both back', async (_name, fields) => {
    const document = open([{ id: 'new', ...xy, kindVersion: 9, ...fields }]);
    const before = savedFromStores(document);
    expect(before.sources.map(s => s.id)).toEqual(['src-1', 'src-2']);
    sheet().removeNode('new');
    await settled();
    expect(savedFromStores(document).sources.map(s => s.id)).toEqual(['src-1']);
    flushHistory();
    applyHistory('undo');
    expect(savedFromStores(document)).toEqual(before);
    expect(useSourceStore.getState().sources).toHaveProperty('src-2');
  });

  it('keeps a source another node reads', () => {
    const document = open([{ id: 'new', ...xy, kindVersion: 9, type: 'input', source: 'src-1' }]);
    sheet().removeNode('new');
    expect(savedFromStores(document).sources.map(s => s.id)).toContain('src-1');
  });
});
