import type { NodeRects } from '@shared/domain/frames';
import { hashChain, isEmbedded, type ChainDoc, type ManifestDoc } from '@shared/format/bitsmixer';
import { chainsOf } from '@shared/format/bitsmixer/chains';
import {
  COPIED_NODES_VERSION,
  readCopiedNodes,
  writeCopiedNodes,
} from '@shared/format/bitsmixer/copied-nodes';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import {
  copiedDocument,
  copiedSheet,
  placedCopies,
  copiesInPlace,
  wiresOutside,
  type PlacedCopies,
} from './copy-nodes';
import { documentOf, shippedDocuments, wiredDocument } from './copied-documents-test-utils';
import { sheetFromDoc, sheetToDoc, type LoadedSheet } from './manifest-glue';
import { estimatedSize } from './node-sizes';

const at = { x: 0, y: 0 };
const wire = (from: string, to: string, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});

function rectsOf(sheet: LoadedSheet): NodeRects {
  return new Map(sheet.nodes.map(n => [n.id, { x: n.x, y: n.y, ...estimatedSize(n) }]));
}

function copyOf(document: ManifestDoc, ids: readonly string[], sheetAt = 0): ManifestDoc {
  const chains = chainsOf(document.chains);
  const sheet = sheetFromDoc(document.sheets[sheetAt], chains, false);
  return copiedDocument(ids, {
    isFrameChosen: false,
    sheet,
    rects: rectsOf(sheet),
    sourceOf: id => document.sources.find(s => s.id === id),
    versions: chains.entries.flatMap(e => ('definition' in e ? e.definition : [])),
    unreadable: chains.entries.flatMap(e => ('reason' in e ? [e.raw] : [])),
  });
}

/** Through the clipboard's text and back */
function carried(document: ManifestDoc): ManifestDoc {
  const entries = new Map(
    document.sources.filter(isEmbedded).map(s => [s.entry, new Uint8Array(s.size)])
  );
  const read = readCopiedNodes(writeCopiedNodes({ id: 'copy-1', document, entries, size: 0 }));
  if ('error' in read || !read.document) throw new Error(JSON.stringify(read));
  return read.document;
}

const place = (document: ManifestDoc, into: Partial<Parameters<typeof placedCopies>[1]> = {}) =>
  placedCopies(copiedSheet(document), {
    nodes: [],
    frames: [],
    nextId: 1,
    by: at,
    sourceOf: id => `copy-of-${id}`,
    boundary: null,
    ...into,
  });

const placed = (...args: Parameters<typeof place>): PlacedCopies => {
  const copies = place(...args);
  if (!copies) throw new Error('refused');
  return copies;
};

const asDoc = ({ nodes, edges, frames }: Pick<LoadedSheet, 'nodes' | 'edges' | 'frames'>) =>
  sheetToDoc(
    {
      id: 'sheet-1',
      displayName: '',
      nodes,
      edges,
      frames,
      viewport: { ...at, zoom: 1 },
      hideSpeedNotes: false,
    },
    undefined
  );

describe('the shipped documents', () => {
  it.each(shippedDocuments())('%s: every node with all it has, through the text', (_name, doc) => {
    for (const [k, sheet] of doc.sheets.entries()) {
      const ids = sheet.nodes.map(n => n.id);
      if (!ids.length) continue;
      const document = carried(copyOf(doc, ids, k));
      const { nodes, edges, frames } = placed(document);
      const originals = sheetFromDoc(sheet, chainsOf(doc.chains), false);
      // The ids aside, the copies are the originals
      const names = new Map(nodes.map((n, i) => [n.id, ids[i]]));
      const original = (id: string) => names.get(id) ?? id;
      const { nodes: copies, ...rest } = asDoc({ nodes, edges, frames });
      const { nodes: before, ...others } = asDoc(originals);
      // An HTTP request goes without its reply
      const own = before.map(n => (n.type === 'request.http' ? { ...n, source: undefined } : n));
      expect(copies.map(n => ({ ...n, id: original(n.id) }))).toEqual(
        own.map(n => JSON.parse(JSON.stringify(n).replace(/"source":"/g, '"source":"copy-of-')))
      );
      const ends = (wires: unknown = null) =>
        JSON.parse(JSON.stringify(wires), (key, value) =>
          key === 'node' && typeof value === 'string' ? original(value) : value
        );
      expect(ends(rest.edges)).toEqual(ends(others.edges));
      expect(ends(rest.convertedEdges)).toEqual(ends(others.convertedEdges));
      expect(ends(rest.twinSockets)).toEqual(ends(others.twinSockets));
      expect(rest.frames).toEqual(others.frames);
      // Every source and chain that the nodes name is there
      const sources = new Set(document.sources.map(s => s.id));
      for (const node of originals.nodes)
        for (const id of nodeSources(node))
          expect(sources.has(id)).toBe(node.kind !== 'request.http');
      for (const node of copiedSheet(document).nodes)
        if (node.kind === 'opaque') expect(before).toContainEqual(node.raw);
    }
  });
});

const decode = { type: 'op', op: 'encode.hex.decode', opVersion: 1, params: {}, forms: {} };
const SHEET = {
  nodes: [
    { ...at, id: 'n1', type: 'input', source: 's1' },
    { ...at, id: 'n2', x: 700, ...decode },
    { ...at, id: 'n3', x: 1400, type: 'monitor', monitorType: 'text', width: 400, height: 300 },
    { ...at, id: 'n4', y: 600, type: 'input', source: 's2' },
  ],
  edges: [wire('n1', 'n2'), wire('n2', 'n3')],
};
const text = (id: string, value: string) => ({
  id,
  kind: 'data',
  kindVersion: 1,
  mode: 'inline',
  form: 'text',
  value,
});
const SOURCES = { sources: [text('s1', '4869'), text('s2', 'é \u2028 😀')] };

it('takes only what the chosen nodes need, and no wire from a node left behind', () => {
  const copy = copyOf(documentOf(SHEET, SOURCES), ['n2', 'n4']);
  expect(copy.sheets[0].nodes.map(n => n.id)).toEqual(['n2', 'n4']);
  expect(copy.sheets[0].edges).toEqual([]);
  expect(copy.sources.map(s => s.id)).toEqual(['s2']);
});

it('keeps a wire between two copied nodes when the Reroute in it is left behind', () => {
  const dot = { ...at, id: 'r', type: 'reroute', input: 'left', output: 'right' };
  const bent = { nodes: [...SHEET.nodes, dot], edges: [wire('n1', 'r'), wire('r', 'n2')] };
  const document = documentOf(bent, SOURCES);
  expect(copyOf(document, ['n1', 'n2']).sheets[0].edges).toMatchObject([wire('n1', 'n2')]);
  expect(copyOf(document, ['n1', 'r']).sheets[0].edges).toMatchObject([wire('n1', 'r')]);
  expect(copyOf(document, ['n1', 'n3']).sheets[0].edges).toEqual([]);
});

it('takes a frame whose nodes are all chosen, with its title, and none half chosen', () => {
  const frame = { id: 'f1', title: 'Both', colour: 'c1', x: -50, y: -50, width: 700, height: 1200 };
  const document = documentOf({ ...SHEET, frames: [frame] }, SOURCES);
  expect(copyOf(document, ['n1', 'n4', 'n2']).sheets[0].frames).toMatchObject([frame]);
  expect(copyOf(document, ['n1', 'n2']).sheets[0].frames).toBeUndefined();
  const { frames } = placed(copyOf(document, ['n1', 'n4']), {
    frames: [{ ...frame, id: 'f1' }],
    by: { x: 10, y: 20 },
  });
  expect(frames).toMatchObject([{ title: 'Both', x: -40, y: -30 }]);
  expect(frames[0].id).not.toBe('f1');
});

it('gives new ids, and one of its own to a Save to file', () => {
  const save = { ...at, id: 'save-1', type: 'monitor', monitorType: 'save', name: 'x' };
  const document = documentOf(
    { nodes: [...SHEET.nodes, save], edges: [...SHEET.edges, wire('n1', 'save-1')] },
    SOURCES
  );
  const { nodes, edges, nextId } = placed(copyOf(document, ['n3', 'n1', 'save-1']), { nextId: 7 });
  expect(nodes.map(n => n.id)).toEqual(['n7', 'n8', expect.stringMatching(/^save-(?!1$)/)]);
  expect(nextId).toBe(9);
  expect(edges).toMatchObject([wire('n8', nodes[2].id)]);
});

describe('in the sheet they are of', () => {
  const op = (id: string) => ({ ...at, id, ...decode });
  const sheetOf = (nodes: object[], edges: object[]) =>
    sheetFromDoc(documentOf({ nodes, edges }).sheets[0], chainsOf([]), false);
  const NODES = [op('a'), op('b'), op('c')];
  const EDGES = [wire('a', 'b'), wire('b', 'c')];

  /** The wires with the copies, named b' and so on, of `ids` taken from `was`, in the sheet `now` */
  function wires(ids: string[], now: LoadedSheet, isMoved: boolean, was = sheetOf(NODES, EDGES)) {
    const document = copiedDocument(ids, {
      isFrameChosen: false,
      sheet: was,
      rects: rectsOf(was),
      sourceOf: () => undefined,
      versions: [],
      unreadable: [],
    });
    const copies = placed(document, { nodes: now.nodes });
    const names = new Map([...copies.ids].map(([id, copy]) => [copy, `${id}'`]));
    const named = ({ node }: { node: string }) => names.get(node) ?? node;
    return copiesInPlace(now, copies, wiresOutside(was, ids), isMoved)
      .edges.map(({ from, to }) => `${named(from)}-${named(to)}`)
      .sort();
  }
  const cut = sheetOf([op('a'), op('c')], []);

  it('keeps a copy’s wire from the node left there, and gives none away', () => {
    expect(wires(['b'], sheetOf(NODES, EDGES), false)).toEqual(["a-b'"]);
    expect(wires(['b'], cut, false)).toEqual(["a-b'"]);
  });

  it('wires a cut node as it was, but into no input wired since', () => {
    expect(wires(['b'], cut, true)).toEqual(["a-b'", "b'-c"]);
    expect(wires(['b'], sheetOf([op('a'), op('c')], [wire('a', 'c')]), true)).toEqual(["a-b'"]);
    expect(wires(['b'], sheetOf(NODES, EDGES), true)).toEqual(["a-b'"]);
  });

  it('closes no circle with what was wired since', () => {
    expect(wires(['b'], sheetOf([op('a'), op('c')], [wire('c', 'a')]), true)).toEqual(["b'-c"]);
  });

  it('leaves an input empty when the node is gone, or another has its id', () => {
    expect(wires(['b'], sheetOf([op('c')], []), false)).toEqual([]);
    const other = { ...op('a'), op: 'encode.hex.encode' };
    expect(wires(['b'], sheetOf([other, op('c')], []), false)).toEqual([]);
  });

  it('keeps a wire from a File that has another file since', () => {
    const [one, two] = ['s1', 's2'].map(source => {
      const file = { ...at, id: 'a', type: 'input', source };
      const nodes = [file, op('b')];
      const document = documentOf({ nodes, edges: [wire('a', 'b')] }, SOURCES);
      return sheetFromDoc(document.sheets[0], chainsOf([]), false);
    });
    expect(wires(['b'], two, false, one)).toEqual(["a-b'"]);
  });

  describe('a node left there, edited since', () => {
    const [doc] = wiredDocument().sheets;
    const was = sheetFromDoc(doc, chainsOf([]), false);
    /** The wires back into `id`, when the Input n3 was cut, and the node */
    function back(id: string, edited: object, more: object[] = []) {
      const without = (wires: { from: { node: string } }[] = []) =>
        wires.filter(e => e.from.node !== 'n3');
      const now = sheetOf(
        doc.nodes.filter(n => n.id !== 'n3').map(n => (n.id === id ? { ...n, ...edited } : n)),
        [...without(doc.edges), ...more]
      );
      const copies = placed(copyOf(wiredDocument(), ['n3']), { nodes: now.nodes, nextId: 20 });
      const { edges, others = now.nodes } = copiesInPlace(
        now,
        copies,
        wiresOutside(was, ['n3']),
        true
      );
      return {
        ports: edges.flatMap(({ to }) => (to.node === id ? [to.port] : [])),
        node: others.find(n => n.id === id),
      };
    }
    const { outline } = doc.nodes[3] as { outline: { id: string }[] };

    it('has its cell and its letter where they were', () => {
      const { ports, node } = back('n4', {});
      expect(ports).toEqual(['r2:value']);
      expect(node?.kind === 'tree' && node.rows.find(r => r.id === 'r2')).toMatchObject({
        wiredValue: true,
        bytesPending: { token: 't1' },
      });
      expect(back('n5', { inputs: ['d', 'a', 'b'] })).toMatchObject({
        ports: ['c'],
        node: { inputs: ['d', 'a', 'c', 'b'] },
      });
    });

    it('takes no wire where the cell or the letter is no longer free', () => {
      const gone = outline.filter(r => r.id !== 'r2');
      expect(back('n4', { outline: gone }).ports).toEqual([]);
      const child = { id: 'r9', parent: 'r2', kind: 'text', name: 'x', value: '' };
      const parent = { ...outline[2], kind: 'object', wiredValue: undefined };
      const rows = [...outline.map(r => (r.id === 'r2' ? parent : r)), child];
      expect(back('n4', { outline: rows }).ports).toEqual([]);
      expect(back('n5', {}, [wire('n2', 'n5', 'c')]).ports).toEqual([]);
    });
  });

  it('takes the wire that went past a cut Reroute back through it', () => {
    const dots = ['r', 's'].map(id => ({ ...at, id, type: 'reroute' }));
    const was = sheetOf(
      [op('a'), op('b'), ...dots],
      [wire('a', 'r'), wire('r', 's'), wire('s', 'b')]
    );
    const past = sheetOf([op('a'), op('b')], [wire('a', 'b')]);
    expect(wires(['r', 's'], past, true, was)).toEqual(["a-r'", "r'-s'", "s'-b"]);
    const other = sheetOf([op('a'), op('b'), op('d')], [wire('d', 'b')]);
    expect(wires(['r', 's'], other, true, was)).toEqual(["a-r'", "r'-s'"]);
    expect(wires(['r', 's'], past, false, was)).toEqual(["a-r'", "r'-s'"]);
  });

  it('goes by the Reroute left behind once the cut nodes are back on both its sides', () => {
    const dot = { ...at, id: 'r', type: 'reroute' };
    const was = sheetOf([op('a'), op('b'), dot], [wire('a', 'r'), wire('r', 'b')]);
    expect(wires(['a', 'b'], sheetOf([dot], []), true, was)).toEqual(["a'-r", "r-b'"]);
    expect(wires(['a', 'b'], was, false, was)).toEqual(["a'-b'"]);
  });
});

// ---- chains -------------------------------------------------------------------------------------

function chain(id: string, name: string, nodes: object[], edges: object[] = []): ChainDoc {
  const hash = `sha256:${'a'.repeat(64)}`;
  const definition = {
    id: `ch-${id.repeat(32)}`,
    defVersion: 1,
    hash,
    history: [],
    card: { name },
    inputs: [],
    outputs: [],
    params: [],
    pair: null,
    sheet: { nodes, edges },
    sources: [],
    view: { pan: at, zoom: 1 },
  } as unknown as ChainDoc;
  return { ...definition, hash: hashChain(definition) };
}
const instance = (id: string, of: ChainDoc) => ({
  ...at,
  id,
  type: 'chain',
  chain: of.id,
  hash: of.hash,
  params: {},
  forms: {},
});

it('brings the chains that the nodes use, on every level, and no other', () => {
  const inner = chain('1', 'Inner', [{ ...at, id: 'n1', ...decode }]);
  const outer = chain('2', 'Outer', [instance('n1', inner)]);
  const other = chain('3', 'Other', [{ ...at, id: 'n1', ...decode }]);
  const document = documentOf(
    { nodes: [instance('n1', outer), instance('n2', other)], edges: [] },
    { chains: [other, outer, inner] }
  );
  const copy = carried(copyOf(document, ['n1']));
  expect(copiedSheet(copy).versions.map(v => v.card.name)).toEqual(['Outer', 'Inner']);
  // More in the clipboard than its nodes use stays there
  const more = { ...copy, chains: [...(copy.chains ?? []), other] };
  expect(copiedSheet(more).versions).toHaveLength(2);
});

it('puts a chain’s ports in a definition alone, named and numbered as new ones are', () => {
  const port = {
    ...at,
    type: 'chainInput',
    port: 'i1',
    order: 0,
    name: 'Data',
    valueType: 'bytes',
  };
  const nodes = sheetFromDoc(documentOf({ nodes: [], edges: [] }).sheets[0], chainsOf([]), false);
  const inside = sheetFromDoc(
    { ...documentOf({}).sheets[0], nodes: [{ ...port, id: 'n1', test: null, default: null }] },
    chainsOf([]),
    true
  );
  const copy = carried(
    copiedDocument(['n1'], {
      isFrameChosen: false,
      sheet: inside,
      rects: rectsOf(inside),
      sourceOf: () => undefined,
      versions: [],
      unreadable: [],
    })
  );
  expect(place(copy, { nodes: nodes.nodes })).toBeNull();
  const { nodes: made } = placed(copy, {
    nodes: inside.nodes,
    nextId: 2,
    boundary: () => ({
      ...port,
      id: 'n1',
      type: 'chainInput',
      valueType: 'bytes',
      port: 'i2',
      order: 1,
    }),
  });
  expect(made).toMatchObject([
    { id: 'n2', kind: 'chainInput', raw: { id: 'n2', port: 'i2', order: 1, name: 'Data 2' } },
  ]);
});

// ---- the text -----------------------------------------------------------------------------------

describe('the clipboard’s text', () => {
  const document = copyOf(documentOf(SHEET, SOURCES), ['n1', 'n4']);
  const copied = { id: 'copy-1', document, entries: new Map<string, Uint8Array>(), size: 4 };
  const written = JSON.parse(writeCopiedNodes(copied));
  const read = (changes: object) => readCopiedNodes(JSON.stringify({ ...written, ...changes }));

  it('is ASCII, and reads back as it was', () => {
    const line = writeCopiedNodes(copied);
    expect(line).toMatch(/^[\x20-\x7e]*$/);
    expect(readCopiedNodes(line)).toEqual(copied);
    const unread = { ...copied, document: null, isUnreadable: true };
    expect(readCopiedNodes(writeCopiedNodes(unread))).toEqual({ ...unread, entries: new Map() });
    const left = { ...copied, document: null, size: 99 };
    expect(readCopiedNodes(writeCopiedNodes(left))).toEqual(left);
  });

  it('carries the bytes of an embedded value, and refuses others than its size says', () => {
    const file = {
      id: 's1',
      kind: 'file',
      kindVersion: 1,
      mode: 'embedded',
      name: 'a.bin',
      size: 3,
      entry: 'sources/s1/1.bin',
      masking: null,
    };
    const own = copyOf(documentOf(SHEET, { sources: [file, SOURCES.sources[1]] }), ['n1']);
    const entries = new Map([[file.entry, new Uint8Array([0, 128, 255])]]);
    const line = writeCopiedNodes({ ...copied, document: own, entries });
    expect(readCopiedNodes(line)).toEqual({ ...copied, document: own, entries });
    const wrong = { ...JSON.parse(line), entries: { [file.entry]: 'AAAA'.repeat(2) } };
    expect(readCopiedNodes(JSON.stringify(wrong))).toMatchObject({
      error: { code: 'invalidValue' },
    });
  });

  it.each<[string, object, object]>([
    [
      'a newer version',
      { version: COPIED_NODES_VERSION + 1 },
      { code: 'newerVersion', version: 2 },
    ],
    ['no version', { version: 'x' }, { code: 'invalidStructure' }],
    ['no document', { document: 5 }, { code: 'invalidStructure' }],
    [
      'a newer document',
      { document: { ...document, version: 99 } },
      { code: 'newerVersion', version: 99 },
    ],
    [
      'no nodes',
      { document: { ...document, sheets: [{ ...document.sheets[0], nodes: [], edges: [] }] } },
      { code: 'invalidStructure' },
    ],
    [
      'two sheets',
      {
        document: { ...document, sheets: [document.sheets[0], { ...document.sheets[0], id: 'b' }] },
      },
      { code: 'invalidStructure' },
    ],
    [
      'a damaged chain’s port',
      {
        document: {
          ...document,
          sheets: [
            { ...document.sheets[0], nodes: [{ ...at, id: 'n1', type: 'chainInput' }], edges: [] },
          ],
        },
      },
      { code: 'invalidValue' },
    ],
  ])('refuses %s', (_what, changes, error) => {
    expect(read(changes)).toMatchObject({ error });
  });

  it('refuses what isn’t its JSON, and what is nested too deep', () => {
    expect(readCopiedNodes('{')).toMatchObject({ error: { code: 'invalidJson' } });
    expect(readCopiedNodes('['.repeat(5000))).toMatchObject({ error: { code: 'tooDeep' } });
  });
});

it('a copied Request has nothing of what came back for the one it is a copy of', () => {
  const node = {
    ...{ id: 'request-1', type: 'request.http', kindVersion: 1, x: 0, y: 0, source: 'reply-1' },
    request: { ...newRequest(), address: 'https://api.example.com' },
  };
  const source = {
    ...{ id: 'reply-1', kind: 'data', kindVersion: 1, mode: 'embedded', size: 4 },
    ...{ entry: 'sources/reply-1/1.bin', masking: null, reply: { version: 1 } },
  };
  const document = documentOf({ nodes: [node] }, { sources: [source] });
  const copied = copyOf(document, ['request-1']);
  expect(JSON.stringify(copied)).not.toContain('reply-1');
  // One that another program put on the clipboard
  const [put] = placed(document).nodes;
  expect(put).toMatchObject({ kind: 'request.http', address: 'https://api.example.com' });
  expect(nodeSources(put)).toEqual([]);
});
