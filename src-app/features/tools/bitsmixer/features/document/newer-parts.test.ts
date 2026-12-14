/**
 * A document with parts of a newer BinEye: each is kept whole, and the rest of the document opens
 * and works.
 */
import '@i18n';
import {
  canonicalChain,
  cardCategory,
  cardColour,
  createManifest,
  hashChain,
  parseManifest,
  serializeManifest,
} from '@shared/format/bitsmixer';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { commitDefinition } from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@/bitsmixer/engine/ops';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { chainColor, nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { definitionBody, definitionSheet } from '@/bitsmixer/stores/chain-sheet';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { fromManifest, toManifest } from './manifest-glue';

type Fields = Record<string, unknown>;
const currentGraphOf = (sheet: BmSheet) =>
  projectGraph(sheet, id => (id ? { hex: '00' } : null), {}, {}, {}, {}, {});
const xy = { x: 0, y: 0 };
const size = { width: 560, height: 320 };
const wire = (from: string, to: string, input = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: input },
});
const HEX = 'encode.hex.encode';
const CHAIN_ID = `ch-${'1'.repeat(32)}`;

function parsed(value: unknown): ManifestDoc {
  const read = parseManifest(JSON.stringify(value));
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return read.manifest;
}

/** The document opened and saved, as JSON */
function saved(manifest: ManifestDoc): Fields {
  const read = fromManifest(manifest);
  const out = toManifest(manifest, read.sheets, read.activeSheet, read.sources);
  return JSON.parse(serializeManifest(out)) as Fields;
}

/** A sheet with a good chain of nodes (an Input into Hex encode into a Text view) and `nodes` */
function sheetWith(nodes: Fields[], edges: unknown[] = [], chains?: unknown[]): ManifestDoc {
  const base = createManifest('doc-newer');
  return parsed({
    ...base,
    sheets: [
      {
        ...base.sheets[0],
        nodes: [
          { id: 'in', type: 'input', ...xy, source: 'src-1' },
          { id: 'hex', type: 'op', ...xy, op: HEX, opVersion: 1, params: {} },
          { id: 'view', type: 'monitor', monitorType: 'text', ...xy, ...size },
          ...nodes,
        ],
        edges: [wire('in', 'hex'), wire('hex', 'view'), ...edges],
      },
    ],
    sources: [
      { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'abc' },
      { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
    ],
    ...(chains ? { chains } : {}),
  });
}

/** A chain: its input into Hex encode into its output, with `nodes` beside them */
function chainWith(nodes: Fields[] = [], change: Partial<ChainDoc> = {}): ChainDoc {
  const port = { ...xy, order: 0 };
  const chain = {
    id: CHAIN_ID,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'To hex' },
    inputs: [{ port: 'i1', node: 'a' }],
    outputs: [{ port: 'o1', node: 'b' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        { id: 'a', type: 'chainInput', port: 'i1', name: 'Bytes', valueType: 'bytes', ...port },
        { id: 'hex', type: 'op', ...xy, op: HEX, opVersion: 1, params: {} },
        { id: 'b', type: 'chainOutput', port: 'o1', name: 'Hex', valueType: 'bytes', ...port },
        ...nodes,
      ],
      edges: [wire('a', 'hex'), wire('hex', 'b')],
    },
    sources: [],
    view: { zoom: 1, pan: xy },
    ...change,
  } as unknown as ChainDoc;
  return { ...chain, hash: hashChain(chain) };
}

const instanceOf = (chain: ChainDoc, more: Fields = {}): Fields => ({
  id: 'use',
  type: 'chain',
  ...xy,
  chain: chain.id,
  hash: chain.hash,
  params: {},
  ...more,
});

describe('a node of a known kind at a newer kindVersion', () => {
  // Fields no build has written: what a newer kind holds can't be known
  const newer = { kindVersion: 9, shape: { of: ['another', 'build'] } };
  const monitor = (monitorType: string) => ({ type: 'monitor', monitorType, ...newer });
  const kinds: [string, Fields, string][] = [
    ['an op', { type: 'op', op: HEX, ...newer }, 'encode.hex.encode'],
    ['a File', { type: 'source', ...newer }, 'File'],
    ['an Input', { type: 'input', source: 'src-2', ...newer }, 'Input'],
    ['a Number', { type: 'numberInput', ...newer }, 'Number'],
    ['a List', { type: 'listInput', ...newer }, 'List'],
    ['a Reroute', { type: 'reroute', ...newer }, 'Reroute'],
    ['a Tree', { type: 'tree', ...newer }, 'Tree'],
    ['a Hex view', monitor('hex'), 'Hex view'],
    ['a Text view', monitor('text'), 'Text view'],
    ['a Tree view', monitor('tree'), 'Tree view'],
    ['a Check', monitor('check'), 'Check'],
    ['an Entropy view', monitor('entropy'), 'Entropy'],
    ['a Diff', monitor('diff'), 'Diff'],
    ['a Report', monitor('report'), 'Report'],
    ['an Image view', monitor('image'), 'Image view'],
    ['a Save to file', monitor('save'), 'Save to file'],
  ];

  it.each(kinds)('%s is an opaque frame beside good nodes, and is kept', (_name, fields, title) => {
    const node = { id: 'new', ...xy, ...fields };
    const manifest = sheetWith([node], [wire('in', 'new')]);
    const sheet = fromManifest(manifest).sheets[0];
    expect(sheet.nodes.map(n => n.kind)).toEqual(['input', 'op', 'monitor.text', 'opaque']);
    expect(nodeTitle(sheet.nodes[3])).toContain(title);
    expect(currentGraphOf(sheet)).toMatchObject({
      nodes: { hex: { type: 'op', op: HEX } },
      wires: expect.arrayContaining([{ from: 'in.out', to: 'hex.in' }]),
    });
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });

  it('keeps the sources it names while other nodes come and go', () => {
    const node = { id: 'new', type: 'listInput', ...xy, source: 'src-2', kindVersion: 9 };
    const report = {
      id: 'new2',
      ...xy,
      ...monitor('report'),
      images: [{ url: 'a.png', source: 'src-1', size: 1 }],
    };
    const { nodes } = fromManifest(sheetWith([node, report])).sheets[0];
    expect(nodeSources(nodes[3])).toEqual(['src-2']);
    expect(nodeSources(nodes[4])).toEqual(['src-1']);
  });

  it('is an opaque frame inside a chain, and the rest of the chain computes', () => {
    const inner = { id: 'new', type: 'numberInput', ...xy, kindVersion: 9, value: '12' };
    const chain = chainWith([inner]);
    const manifest = sheetWith([instanceOf(chain)], [wire('in', 'use', 'i1')], [chain]);
    const read = fromManifest(manifest);
    expect(read.sheets[0].nodes[3].kind).toBe('chain');
    const graph = projectDefinition(chain, read.chains, specOf);
    expect(Object.keys(graph.nodes)).toEqual(expect.arrayContaining(['a', 'hex']));
    expect(graph.nodes).not.toHaveProperty('new');
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });

  it('keeps a shown parameter of an op inside a chain that needs a newer BinEye', () => {
    const inner = { id: 'new', type: 'op', ...xy, op: HEX, kindVersion: 9, params: {} };
    const chain = chainWith([inner], {
      params: [{ id: 'p1', name: 'Case', targets: [{ node: 'new', param: 'case' }] }],
    });
    const read = fromManifest(sheetWith([instanceOf(chain)], [], [chain]));
    const graph = projectDefinition(chain, read.chains, specOf);
    // The engine refuses a parameter whose node isn't in the graph, and the whole chain with it
    expect(graph.params).toEqual([{ id: 'p1', targets: ['new.case'] }]);
    expect(graph.nodes.new).toMatchObject({ type: 'op' });
  });
});

describe('a chain instance at a newer kindVersion', () => {
  const chain = chainWith();

  it('is an opaque frame with its chain’s ports, beside an instance that works', () => {
    const newer = instanceOf(chain, { id: 'new', kindVersion: 2, layers: [1] });
    const manifest = sheetWith([instanceOf(chain), newer], [wire('in', 'new', 'i1')], [chain]);
    const { nodes } = fromManifest(manifest).sheets[0];
    expect(nodes[3].kind).toBe('chain');
    expect(nodes[4]).toMatchObject({
      kind: 'opaque',
      chainNotice: {
        key: 'tools.bitsmixer.document.chain.newerInstance',
        values: { name: 'To hex' },
      },
      chainOutputs: { o1: 'bytes' },
    });
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });

  it('keeps the version it names in the document, when nothing else uses it', () => {
    const manifest = sheetWith([instanceOf(chain, { kindVersion: 2 })], [], [chain]);
    expect(saved(manifest).chains).toEqual([JSON.parse(JSON.stringify(chain))]);
  });

  it('inside another chain, stays as it is when the chain it names is edited', () => {
    const inner = instanceOf(chain, { id: 'new', kindVersion: 2 });
    const outer = chainWith([inner, instanceOf(chain)], { id: `ch-${'2'.repeat(32)}` });
    const edited = {
      ...chain,
      sheet: { ...chain.sheet, nodes: [...chain.sheet.nodes, { id: 'more', type: 'x', ...xy }] },
    } as ChainDoc;
    const commit = commitDefinition({ versions: [chain, outer], bases: {} }, chain, edited);
    const holder = commit.state.versions.find(v => v.id === outer.id && v.hash !== outer.hash);
    const hashOf = (id: string) => holder?.sheet.nodes.find(n => n.id === id)?.hash;
    expect(hashOf('use')).toBe(commit.version.hash);
    expect(hashOf('new')).toBe(chain.hash);
  });
});

describe('a chain with a port at a newer kindVersion', () => {
  it('says a newer BinEye made it, and the rest of the document opens', () => {
    const chain = chainWith();
    chain.sheet.nodes[0] = { ...chain.sheet.nodes[0], kindVersion: 2 } as never;
    chain.hash = hashChain(chain);
    const manifest = sheetWith([instanceOf(chain)], [], [chain]);
    expect(fromManifest(manifest).sheets[0].nodes[3]).toMatchObject({
      kind: 'opaque',
      chainNotice: { key: 'tools.bitsmixer.document.chain.newerVersion' },
    });
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });
});

describe('an op’s version', () => {
  const op = (opVersion: number | undefined, id = HEX) => ({
    id: 'op',
    type: 'op',
    ...xy,
    op: id,
    ...(opVersion === undefined ? {} : { opVersion }),
    params: {},
  });
  const written = (node: Fields) =>
    (saved(sheetWith([node])).sheets as { nodes: Fields[] }[])[0].nodes[3].opVersion;

  it('is written as the higher of the document’s and this build’s, an unknown op’s as it was', () => {
    const own = specOf(HEX)?.version as number;
    expect(written(op(own + 4))).toBe(own + 4);
    expect(written(op(own))).toBe(own);
    expect(written(op(0))).toBe(own);
    expect(written(op(undefined))).toBe(own);
    expect(written(op(7, 'future.op.one'))).toBe(7);
    expect(written(op(undefined, 'future.op.one'))).toBeUndefined();
  });

  it('never reaches the engine: the op runs as this build has it', () => {
    const { sheets } = fromManifest(sheetWith([op(9)], [wire('in', 'op')]));
    expect(currentGraphOf(sheets[0]).nodes.op).toMatchObject({
      op: HEX,
      opVersion: specOf(HEX)?.version,
    });
  });

  it('is kept inside a chain through an edit of its sheet, the hash the same', () => {
    const chain = chainWith([op(9), { ...op(7, 'future.op.one'), id: 'u' }]);
    const read = fromManifest(sheetWith([instanceOf(chain)], [], [chain]));
    const sheet = definitionSheet(chain, read.chains);
    const body = definitionBody(chain, sheet, []);
    expect(body.sheet.nodes.filter(n => n.type === 'op').map(n => n.opVersion)).toEqual([1, 9, 7]);
    expect(canonicalChain(body)).toBe(canonicalChain(chain));
  });

  it('is kept on a wire’s converter, one with every default too', () => {
    const encode = { ...op(1, 'text.encoding.encode'), params: { encoding: 'utf-8' } };
    const manifest = sheetWith([
      { ...encode, id: 'one' },
      { ...encode, id: 'two' },
    ]);
    const converter = (encoding: string) => ({
      op: 'text.encoding.decode',
      opVersion: 9,
      params: { encoding, invalid: 'error', bom: 'use' },
    });
    manifest.sheets[0].convertedEdges = [
      { ...wire('hex', 'one'), converter: converter('utf-8') },
      { ...wire('hex', 'two'), converter: converter('utf-16le') },
    ];
    expect(saved(parsed(manifest))).toEqual(JSON.parse(serializeManifest(manifest)));
    // A chain's converters are its sheet's, so their versions are kept the same way
    const chain = chainWith([{ ...encode, id: 'one' }]);
    chain.sheet.convertedEdges = [{ ...wire('hex', 'one'), converter: converter('utf-8') }];
    chain.hash = hashChain(chain);
    const read = fromManifest(sheetWith([instanceOf(chain)], [], [chain]));
    const body = definitionBody(chain, definitionSheet(chain, read.chains), []);
    expect(body.sheet.convertedEdges).toEqual(chain.sheet.convertedEdges);
    expect(hashChain(body)).toBe(chain.hash);
  });
});

describe('fields this build doesn’t know', () => {
  it('are kept on a wire, a Tree pin, a repeat and a File node without a file', () => {
    const pin = { id: 'p1', name: 'a', path: '$.a', type: 'text', unit: 'px' };
    const manifest = sheetWith(
      [
        {
          id: 'rep',
          type: 'op',
          ...xy,
          op: HEX,
          opVersion: 1,
          params: {},
          repeat: { until: 'count', max: 3, text: false, pass: 'last', delay: 5 },
        },
        { id: 'file', type: 'source', ...xy, hint: 'a log' },
        {
          id: 'tree',
          type: 'monitor',
          monitorType: 'tree',
          kindVersion: 1,
          ...xy,
          ...size,
          pins: [pin],
        },
      ],
      [{ ...wire('in', 'rep'), label: 'main' }]
    );
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
    // The engine refuses fields it doesn't have
    const { nodes } = currentGraphOf(fromManifest(manifest).sheets[0]);
    expect(nodes.rep).toHaveProperty('repeat', {
      until: 'count',
      max: 3,
      text: false,
      pass: 'last',
    });
  });

  it('names on any kind are kept as they are, twins and ones that break a rule too', () => {
    const port = { order: 0, valueType: 'bytes' };
    const monitor = { type: 'monitor', kindVersion: 1, ...xy, ...size };
    const manifest = sheetWith([
      { id: 'n1', type: 'input', ...xy, source: 'src-2', name: 'Key' },
      { ...monitor, id: 'n2', monitorType: 'hex', name: 'Key' },
      { ...monitor, id: 'n3', monitorType: 'text', name: ` two\nlines ${'x'.repeat(70)}` },
      { ...monitor, id: 'n4', monitorType: 'entropy', name: ' ' },
      { id: 'n5', type: 'op', ...xy, op: HEX, opVersion: 1, params: {}, name: 'Sum' },
      { id: 'n6', type: 'recorder', ...xy, name: 'Speed' },
      { id: 'n7', type: 'chainInput', port: 'i1', ...xy, ...port, name: 'Key' },
    ]);
    const { nodes } = fromManifest(manifest).sheets[0];
    expect(nodes.slice(3).map(nodeTitle)).toEqual([
      'Key',
      'Key',
      expect.stringContaining('two\nlines'),
      'Entropy view',
      expect.not.stringContaining('Sum'),
      'Speed',
      expect.any(String),
    ]);
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });

  it('a name that isn’t a text is kept as it was', () => {
    const save = { id: 's', type: 'monitor', monitorType: 'save', kindVersion: 1, ...xy };
    const manifest = sheetWith([{ ...save, name: { en: 'Result' } }]);
    expect(nodeTitle(fromManifest(manifest).sheets[0].nodes[3])).toContain('Save to file');
    expect(saved(manifest)).toEqual(JSON.parse(serializeManifest(manifest)));
  });
});

describe('a chain’s card', () => {
  it('with an unknown category and colour computes, looks as without them, and keeps them', () => {
    const card = { name: 'To hex', category: 'future', colour: 'c99' };
    const chain = chainWith([], { card: card as never });
    const manifest = sheetWith([instanceOf(chain)], [], [chain]);
    const node = fromManifest(manifest).sheets[0].nodes[3];
    expect(node.kind).toBe('chain');
    expect(cardCategory(card)).toBeUndefined();
    expect(cardColour(card)).toBeUndefined();
    expect(chainColor(card)).toBe(chainColor({}));
    expect((saved(manifest).chains as ChainDoc[])[0].card).toEqual(card);
  });
});
