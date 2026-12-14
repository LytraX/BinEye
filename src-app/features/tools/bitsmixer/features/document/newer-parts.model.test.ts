/**
 * A model test of the parts of a newer BinEye while the rest of the document is edited: one
 * document with every case of them, in the stores, through seeded random orders of the ordinary
 * edits. After each edit what a save writes is compared with what was opened:
 *
 * - a part nothing touched is exactly what was read: its node, the wires at its ends with their
 *   converters, the sources it names, the chain version it names;
 * - one that went into a chain, or came out of one, is the same but for its id, its place and its
 *   sources' ids, and its wires' converters are still in the document.
 *
 * `NEWER_MODEL_SEQUENCES` and `NEWER_MODEL_FIRST` run more seeds.
 */
import '@i18n';
import {
  createManifest,
  hashChain,
  type ChainDoc,
  type ManifestDoc,
} from '@shared/format/bitsmixer';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { collapse, expand, renameChain } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { commitPendingTyping, goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { portsOf } from '@/bitsmixer/stores/ports';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { portKey } from '@features/node-canvas/graph/edges';
import { lostChainValues, lostValues } from './lost-values';
import {
  chainWith,
  HEX,
  instanceOf,
  openInStores,
  parsed,
  savedFromStores,
  size,
  wire,
  xy,
  type Fields,
} from './newer-parts-test-utils';

const SEQUENCES = Number(process.env.NEWER_MODEL_SEQUENCES ?? 30);
const FIRST = Number(process.env.NEWER_MODEL_FIRST ?? 1);
const EDITS = 40;

const sheet = useSheetStore.getState;
const tabs = useSheetsStore.getState;
const ENCODE = 'text.encoding.encode';

// ---- the document -------------------------------------------------------------------------------

const op = (id: string, opId: string, more: Fields = {}): Fields => ({
  id,
  type: 'op',
  ...xy,
  op: opId,
  opVersion: 1,
  params: {},
  ...more,
});
const monitor = (monitorType: string) => ({ type: 'monitor', monitorType });
/** A part of a newer BinEye; `tag` tells its copies wherever they go */
const newer = (id: string, fields: Fields): Fields => ({
  kindVersion: 9,
  ...xy,
  tag: id,
  shape: { of: ['another', 'build'] },
  ...fields,
  id,
});
const through = <E extends object>(
  edge: E,
  opId: string,
  opVersion = 1,
  glow?: number,
  encoding = 'windows-1253'
) => ({
  ...edge,
  converter: {
    op: opId,
    opVersion,
    params: {
      ...(opId === ENCODE
        ? { encoding, unencodable: 'error', bom: false }
        : { encoding, invalid: 'error', bom: 'use' }),
      ...(glow === undefined ? {} : { glow }),
    },
  },
});
const DECODE = 'text.encoding.decode';
const source = (id: string, value: string) => ({
  id,
  kind: 'data',
  kindVersion: 1,
  mode: 'inline',
  form: 'text',
  value,
});

/** The chain's first version, named by newer instances only, and the one since, which is used */
const innerOld = chainWith();
const innerNow = chainWith([op('more', HEX)], { history: [innerOld.hash] });
/** One that a newer instance on a sheet names and nothing else, and the one since */
const own = { id: `ch-${'3'.repeat(32)}`, card: { name: 'Alone' } };
const alone = chainWith([], own);
const aloneNow = chainWith([op('more', HEX)], { ...own, history: [alone.hash] });
/** It holds a newer instance of the old version beside a good one, and other newer nodes */
const outer = (() => {
  const base = chainWith(
    [
      newer('c-inst', instanceOf(innerOld, { kindVersion: 9 })),
      instanceOf(innerNow, { id: 'good' }),
      newer('c-op', { type: 'op', op: HEX, opVersion: 3, params: { case: 'lower' } }),
      newer('c-list', { type: 'listInput', source: 'own' }),
      newer('c-lost', { type: 'input', source: 'nowhere' }),
      newer('c-any', { type: 'recorder' }),
      op('text', ENCODE),
    ],
    {
      id: `ch-${'2'.repeat(32)}`,
      card: { name: 'Outer' },
      params: [{ id: 'p1', name: 'Case', targets: [{ node: 'c-op', param: 'case' }] }],
      sources: [source('own', '1\n2')] as never,
    }
  );
  base.sheet.edges.push(wire('a', 'good', 'i1'), wire('c-inst', 'c-any', 'x'));
  base.sheet.convertedEdges = [
    through(wire('hex', 'c-any'), DECODE, 9),
    through(wire('c-any', 'text'), DECODE, 1, 2),
  ];
  return { ...base, hash: hashChain(base) };
})();

const DOCUMENT: ManifestDoc = (() => {
  const image = { url: 'a.png', source: 'src-img', size: 1 };
  const kinds: [string, Fields][] = [
    ['op', { type: 'op', op: HEX, params: {} }],
    ['file', { type: 'source', source: 'src-file' }],
    ['input', { type: 'input', source: 'src-both' }],
    ['number', { type: 'numberInput', text: '1e3' }],
    ['list', { type: 'listInput', source: 'src-list' }],
    ['tree', { type: 'tree' }],
    ...['hex', 'text', 'tree', 'check', 'entropy', 'diff', 'image', 'save'].map(
      kind => [`view-${kind}`, monitor(kind)] as [string, Fields]
    ),
    ['report', { ...monitor('report'), images: [image] }],
    ['reroute', { type: 'reroute' }],
    ['recorder', { type: 'recorder' }],
  ];
  const view = (id: string) => ({ id, ...monitor('text'), ...xy, ...size });
  const all = (displayName: string, id: string, nodes: Fields[], more: Fields): Fields => ({
    id,
    displayName,
    zoom: 1,
    pan: xy,
    nodes,
    edges: [],
    ...more,
  });
  return parsed({
    ...createManifest('doc-newer-model'),
    sheets: [
      all(
        'Kinds',
        'sheet-1',
        [
          { id: 'in', type: 'input', ...xy, source: 'src-both' },
          op('hex', HEX),
          view('view'),
          ...kinds.map(([id, fields]) => newer(`k-${id}`, fields)),
          // An op no build here has: a good frame, its ports unknown
          op('k-future', 'future.op.one', { opVersion: 7, tag: 'k-future', params: { a: 1 } }),
        ],
        {
          edges: [
            wire('in', 'hex'),
            wire('hex', 'view'),
            ...kinds.map(([id], at) => wire(at % 2 ? 'hex' : 'in', `k-${id}`)),
          ],
        }
      ),
      all(
        'Wires',
        'sheet-2',
        [
          { id: 'in', type: 'input', ...xy, source: 'src-2' },
          op('hex', HEX),
          op('text', ENCODE),
          op('text2', ENCODE),
          op('text3', ENCODE),
          op('bytes', HEX),
          op('first', 'list.shape.first'),
          { id: 'bend', type: 'reroute', ...xy },
          newer('w-any', { type: 'recorder' }),
          newer('w-inst', instanceOf(alone, { kindVersion: 9, layers: [1] })),
          instanceOf(outer, { id: 'use', params: { p1: 'upper' } }),
          instanceOf(innerNow, { id: 'use2' }),
        ],
        {
          edges: [
            wire('in', 'hex'),
            wire('w-any', 'bend'),
            wire('w-any', 'first'),
            wire('w-any', 'text2'),
            wire('in', 'use', 'i1'),
            wire('in', 'use2', 'i1'),
            wire('w-any', 'w-inst', 'i1'),
          ],
          convertedEdges: [
            through(wire('hex', 'w-any', 'a'), DECODE),
            through(wire('w-any', 'bytes'), ENCODE, 9),
            through(wire('bend', 'text'), DECODE, 1, 3),
            through(wire('first', 'text3'), DECODE),
          ],
        }
      ),
      all(
        'Moved',
        'sheet-3',
        [
          { id: 'p', type: 'input', ...xy, source: 'src-3' },
          newer('m-any', { type: 'recorder', source: 'src-m' }),
          op('q', ENCODE),
          op('r', HEX),
          newer('m-list', { type: 'listInput', source: 'src-m' }),
          op('s', 'bridge.number.to-text'),
          // Converters this build has itself, behind a reroute and behind an op that can be bypassed
          newer('m-far', { type: 'recorder' }),
          { id: 'm-bend', type: 'reroute', ...xy },
          op('t', ENCODE),
          op('back', 'bytes.order.reverse'),
          op('u', ENCODE),
        ],
        {
          edges: [
            wire('q', 'r'),
            wire('m-list', 's'),
            wire('m-far', 'm-bend'),
            wire('m-far', 'back'),
          ],
          convertedEdges: [
            through(wire('m-bend', 't'), DECODE, 1, undefined, 'iso-8859-7'),
            through(wire('back', 'u'), DECODE, 1, undefined, 'iso-8859-5'),
            through(wire('p', 'm-any'), DECODE, 5, 4),
            through(wire('m-any', 'q'), DECODE, 6, 5),
          ],
        }
      ),
      all('Good', 'sheet-4', [op('hex', HEX), instanceOf(innerNow)], {}),
    ],
    sources: ['src-both', 'src-2', 'src-3', 'src-m', 'src-list', 'src-file', 'src-img'].map(id =>
      source(id, `value of ${id}`)
    ),
    chains: [innerOld, innerNow, alone, aloneNow, outer],
  });
})();

// ---- what must stay -----------------------------------------------------------------------------

interface Body {
  nodes: Fields[];
  edges: Fields[];
  convertedEdges?: Fields[];
}
/** A value's text, the same whatever order its fields come in */
const same = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v
  );
const tagOf = (n: Fields) => n.tag as string | undefined;
const ends = (e: Fields) => [(e.from as Fields).node, (e.to as Fields).node] as string[];
const wires = (body: Body) => [...body.edges, ...(body.convertedEdges ?? [])];
/** A body's newer nodes, with the nodes that only give on what one of them gives */
const apart = (body: Body) =>
  new Set([...body.nodes.filter(tagOf).map(n => n.id as string), 'bend', 'first']);
const wiresAt = (body: Body, ids: ReadonlySet<string>) =>
  wires(body)
    .filter(e => ends(e).some(id => ids.has(id)))
    .map(same)
    .sort();
/** A newer node without what a move into a chain gives anew, its sources by what they hold */
function content(n: Fields, sources: readonly Fields[]): string {
  const held = (id: unknown) => sources.find(s => s.id === id)?.value ?? `no ${String(id)}`;
  const { id: _id, x: _x, y: _y, source: own, images, ...rest } = n;
  void [_id, _x, _y];
  const pictures = Array.isArray(images)
    ? images.map((image: Fields) => ({ ...image, source: held(image.source) }))
    : undefined;
  return same({ ...rest, ...(own === undefined ? {} : { source: held(own) }), images: pictures });
}

const bodyOf = (value: unknown) => value as Body;
const sheetsOf = (m: ManifestDoc) =>
  m.sheets.map(s => ({ id: s.id, body: bodyOf(s), sources: m.sources as unknown as Fields[] }));
const chainsIn = (m: ManifestDoc) =>
  ((m.chains ?? []) as ChainDoc[]).map(c => ({
    id: c.id,
    body: bodyOf(c.sheet),
    sources: c.sources as unknown as Fields[],
  }));
const opened = JSON.parse(JSON.stringify(DOCUMENT)) as ManifestDoc;
const UNTOUCHED = ['sheet-1', 'sheet-2'];
/** The converters at the ends of the nodes that move, by what they are */
const MOVED = (sheetsOf(opened)[2].body.convertedEdges ?? []).map(e => same(e.converter));
const CONTENT = new Map(
  [...sheetsOf(opened), ...chainsIn(opened)].flatMap(({ body, sources }) =>
    body.nodes.filter(tagOf).map(n => [tagOf(n) as string, content(n, sources)] as const)
  )
);

/** What's wrong with what a save writes now, or null */
function wrong(saved: ManifestDoc): string | null {
  const before = sheetsOf(opened);
  for (const id of UNTOUCHED) {
    const was = before.find(s => s.id === id)?.body as Body;
    const now = sheetsOf(saved).find(s => s.id === id)?.body;
    if (!now) return `${id} is gone`;
    for (const n of was.nodes.filter(tagOf)) {
      const found = now.nodes.find(x => x.id === n.id);
      if (same(found) !== same(n)) return `${id}, ${String(n.id)}: ${same(found)}`;
    }
    const at = apart(was);
    const [old, all] = [wiresAt(was, at), wiresAt(now, at)];
    const gone = old.filter(w => !all.includes(w));
    // A wire drawn since from a reroute after a newer node: no converter is this build's to choose
    const chosen = all.filter(w => !old.includes(w) && w.includes('"converter"'));
    if (gone.length || chosen.length)
      return `${id}'s wires: ${gone.join(', ')} gone, ${chosen.join(', ')} new`;
  }
  const places = [...sheetsOf(saved), ...chainsIn(saved)];
  const seen = new Set<string>();
  for (const { id, body, sources } of places)
    for (const n of body.nodes) {
      const tag = tagOf(n);
      if (!tag) continue;
      seen.add(tag);
      // Expand gives the node its instance's value of the shown parameter
      const raw = tag === 'c-op' && !id.startsWith('ch-') ? { ...n, params: { case: 'lower' } } : n;
      if (content(raw, sources) !== CONTENT.get(tag))
        return `${id}, ${tag}: ${content(raw, sources)}, was ${CONTENT.get(tag)}`;
    }
  for (const tag of CONTENT.keys()) if (!seen.has(tag)) return `${tag} is gone`;
  const converters = new Set(
    places.flatMap(({ body }) => [
      ...(body.convertedEdges ?? []).map(e => same(e.converter)),
      // Or a node of the conversion, where Expand found two in a row
      ...body.nodes.map(n => same({ op: n.op, opVersion: n.opVersion, params: n.params })),
    ])
  );
  for (const c of MOVED) if (!converters.has(c)) return `the converter ${c} is gone`;
  // The versions the newer instances name: chains of the same content have the same hash
  for (const { id, hash, card } of [innerOld, alone]) {
    const version = ((saved.chains ?? []) as ChainDoc[]).find(c => c.id === id && c.hash === hash);
    if (!version || hashChain(version) !== hash) return `the version of ${card.name} is gone`;
  }
  // Every version of the chain with newer parts has them, its wires at them as they were
  const outers = ((saved.chains ?? []) as ChainDoc[]).filter(c => c.id === outer.id);
  if (!outers.length) return 'the outer chain is gone';
  const was = bodyOf(outer.sheet);
  for (const c of outers) {
    const at = apart(was);
    for (const n of was.nodes.filter(tagOf))
      if (same(bodyOf(c.sheet).nodes.find(x => x.id === n.id)) !== same(n))
        return `${c.hash}, ${String(n.id)}`;
    if (same(wiresAt(bodyOf(c.sheet), at)) !== same(wiresAt(was, at))) return `${c.hash}'s wires`;
  }
  // The save itself isn't refused
  const held = new Set(Object.keys(useSourceStore.getState().sources));
  const lost = [
    ...lostValues(allSheets(), held),
    ...lostChainValues(chainReadOf(useChainsStore.getState().versions)),
  ];
  return lost.length ? `a save is refused: ${same(lost)}` : null;
}

// ---- the edits ----------------------------------------------------------------------------------

const newerPart = (n: BmUiNode) =>
  n.kind === 'opaque' || (n as { extra?: Fields }).extra?.tag !== undefined;
/** Gives on what a newer part gives: its wires' converters stay as that one's do */
const givesOn = (n: BmUiNode) => n.kind === 'reroute' || n.id === 'first';
/** A chain's instance or port: what's at its other side may be newer */
const border = (n: BmUiNode) =>
  n.kind === 'chain' || n.kind === 'chainInput' || n.kind === 'chainOutput';
const neighbours = (id: string) =>
  sheet().edges.flatMap(e =>
    e.from.node === id ? [e.to.node] : e.to.node === id ? [e.from.node] : []
  );
const nodeOf = (id: string) => sheet().nodes.find(n => n.id === id);
/**
 * The nodes an edit may take away or move into a chain: good ones, with nothing newer at them, and
 * no converter on their wires, which would go with them
 */
const free = () =>
  sheet().nodes.filter(
    n =>
      !sheet().edges.some(e => e.converter && [e.from.node, e.to.node].includes(n.id)) &&
      ![n.id, ...neighbours(n.id)].some(id => {
        const other = nodeOf(id);
        return !other || newerPart(other) || border(other) || givesOn(other);
      })
  );

type Edit = (rng: Rng) => string | null;
const place = (rng: Rng) => ({ x: rng.int(3000), y: rng.int(2000) });
const add: Edit = rng => {
  const kind = rng.int(4);
  const at = place(rng);
  if (kind === 0) return sheet().addNode({ kind: 'input' }, at);
  if (kind === 1) return sheet().addNode({ kind: 'monitor.text' }, at);
  return sheet().addNode({ kind: 'op', op: kind === 2 ? HEX : ENCODE }, at);
};
const move: Edit = rng => {
  const good = sheet().nodes.filter(n => !newerPart(n));
  if (!good.length) return null;
  const { id } = rng.pick(good);
  const { x, y } = place(rng);
  sheet().moveNode(id, x, y);
  return id;
};
const remove: Edit = rng => {
  const nodes = free();
  if (!nodes.length) return null;
  const { id } = rng.pick(nodes);
  sheet().removeNode(id);
  return id;
};
const connect: Edit = rng => {
  const good = sheet().nodes.filter(n => !newerPart(n));
  const ports = (direction: 'in' | 'out') =>
    good.flatMap(n =>
      portsOf(n)
        .filter(p => p.direction === direction)
        .map(p => ({ node: n.id, port: p.id }))
    );
  const inputs = ports('in').filter(
    p => !sheet().edges.some(e => e.to.node === p.node && e.to.port === p.port)
  );
  const outputs = ports('out');
  if (!inputs.length || !outputs.length) return null;
  const from = rng.pick(outputs);
  const to = rng.pick(inputs);
  return sheet().connect(from, to) ? `${from.node} to ${to.node}` : null;
};
const rename: Edit = rng => {
  const good = sheet().nodes.filter(n => !newerPart(n));
  if (!good.length) return null;
  const { id } = rng.pick(good);
  nameNode(id, rng.pick(['Key', 'Speed', 'Text', '']));
  return id;
};
const set: Edit = rng => {
  const ops = sheet().nodes.filter(n => n.kind === 'op' && n.op === HEX);
  if (!ops.length) return null;
  const { id } = rng.pick(ops);
  sheet().setParam(id, 'case', rng.pick(['lower', 'upper']));
  return id;
};
const inside: Edit = rng => {
  const instances = sheet().nodes.filter(n => n.kind === 'chain');
  if (!instances.length) return null;
  const { id } = rng.pick(instances);
  if (!openInstance(id)) return null;
  const done = [id];
  const times = 1 + rng.int(4);
  for (let k = 0; k < times; k++) {
    const [name, edit] = rng.pick([
      ['add', add],
      ['move', move],
      ['set', set],
      ['rename', rename],
      ['remove', remove],
      ['inside', inside],
      ['collapse', collapseSome],
    ] as const);
    done.push(`${name} ${edit(rng)}`);
  }
  commitPendingTyping();
  goTo(0);
  return done.join(', ');
};
function collapseSome(rng: Rng): string | null {
  // Where the newer nodes may move, any of them too; elsewhere only what's apart from them
  const nodes = moving() ? sheet().nodes : free();
  const some = nodes.filter(() => rng.int(2)).map(n => n.id);
  if (!some.length) return null;
  const done = collapse(some);
  // Collapse opens the chain it made: back to the level it was made on is the caller's
  if (done) goTo(0);
  return `${some.join(' ')}: ${done}`;
}
const expandOne: Edit = rng => {
  // The chain of newer parts that stays has its own instance
  const instances = sheet().nodes.filter(n => n.kind === 'chain' && n.id !== 'use');
  if (!instances.length) return null;
  const { id } = rng.pick(instances);
  return `${id}: ${expand(id)}`;
};
/** Where the newer nodes may move, so that the wires at them may change too */
const moving = () => sheet().nodes.some(n => n.id.startsWith('m-'));
const bypass: Edit = rng => {
  const ops = sheet().nodes.filter(n => n.kind === 'op' && n.op === 'bytes.order.reverse');
  if (!moving() || !ops.length) return null;
  const { id } = rng.pick(ops);
  sheet().setBypass([id], rng.int(2) === 0);
  return id;
};
const bend: Edit = rng => {
  if (!moving() || !sheet().edges.length || sheet().nodes.length > 40) return null;
  return sheet().splitEdge(portKey(rng.pick(sheet().edges).to), place(rng));
};
const unbend: Edit = rng => {
  const bends = sheet().nodes.filter(n => n.kind === 'reroute');
  if (!moving() || !bends.length) return null;
  const { id } = rng.pick(bends);
  sheet().removeNode(id);
  return id;
};
const renameOne: Edit = rng => {
  // A new name is a new version, and the one a newer instance names stays
  const chain = rng.pick(useChainsStore.getState().versions);
  renameChain({ id: chain.id, hash: chain.hash }, rng.pick(['One', 'Two', 'Three']));
  return chain.id;
};
const select: Edit = rng => {
  const { id } = rng.pick(tabs().tabs);
  tabs().select(id);
  return id;
};
const closeAndBack: Edit = rng => {
  const { id } = rng.pick(tabs().tabs);
  tabs().close(id);
  flushHistory();
  applyHistory('undo');
  return id;
};
const addTab: Edit = () => (tabs().tabs.length < 7 ? tabs().add() : null);
const undo: Edit = rng => {
  const times = 1 + rng.int(4);
  flushHistory();
  for (let k = 0; k < times; k++) applyHistory('undo');
  return `${times}`;
};
const redo: Edit = rng => {
  const times = 1 + rng.int(4);
  flushHistory();
  for (let k = 0; k < times; k++) {
    applyHistory('redo');
    // A tab closed again, and back
    if (opened.sheets.some(s => !tabs().tabs.some(t => t.id === s.id))) applyHistory('undo');
  }
  return `${times}`;
};

const EDITS_OF: readonly (readonly [readonly [string, Edit], number])[] = [
  [['add', add], 4],
  [['move', move], 2],
  [['remove', remove], 2],
  [['connect', connect], 4],
  [['rename', rename], 1],
  [['set', set], 2],
  [['inside', inside], 3],
  [['collapse', collapseSome], 3],
  [['expand', expandOne], 3],
  [['bypass', bypass], 1],
  [['bend', bend], 1],
  [['unbend', unbend], 1],
  [['renameChain', renameOne], 1],
  [['select', select], 4],
  [['close and back', closeAndBack], 1],
  [['add a tab', addTab], 1],
  [['undo', undo], 2],
  [['redo', redo], 2],
];

async function run(seed: number): Promise<string | null> {
  const rng = new Rng(seed);
  let document = DOCUMENT;
  openInStores(document);
  const steps: string[] = [];
  for (let k = 0; k < EDITS; k++) {
    const [name, edit] = rng.weighted(EDITS_OF);
    steps.push(`${name}: ${edit(rng)}`);
    // What an edit leaves for after it (the versions nothing uses)
    await Promise.resolve();
    const saved = savedFromStores(document);
    const problem = wrong(saved);
    if (problem) return `seed ${seed}, after\n${steps.join('\n')}\n${problem}`;
    if (rng.int(15) === 0) {
      // Saved, and opened again from what was saved
      document = parsed(saved);
      openInStores(document);
      steps.push('opened again');
      const again = wrong(savedFromStores(document));
      if (again) return `seed ${seed}, after\n${steps.join('\n')}\n${again}`;
    }
  }
  return null;
}

describe('the parts of a newer BinEye, while the rest is edited', () => {
  it('are there to begin with, as they were read', () => {
    openInStores(DOCUMENT);
    expect(wrong(savedFromStores(DOCUMENT))).toBeNull();
    const opaque = allSheets().flatMap(s => s.nodes.filter(n => n.kind === 'opaque'));
    expect(opaque.length).toBe(22);
  });

  it(`stay as they were read in ${SEQUENCES} seeded sequences of ${EDITS} edits`, async () => {
    for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
      const problem = await run(seed);
      if (problem) throw new Error(problem);
    }
  });
});
