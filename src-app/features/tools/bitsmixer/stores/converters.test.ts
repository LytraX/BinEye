/**
 * The converter on a wire (converters.ts): accepted with a Decode text chip, refused with
 * the setting off, gone when the types match and back with its defaults, its hidden op in the
 * engine's graph, Turn into a node, saved and read back, and an older document.
 */
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { useSourceStore } from './source-store';
import { useBmSettings } from './bm-settings';
import { dropRefusal } from './ports';
import { converterOf, outputTypeOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import {
  converterId,
  converterOpFor,
  DECODE_TEXT,
  ENCODE_TEXT,
  DECODE_IMAGE,
  DRAW_SVG,
  FORMAT_JSON,
} from '@shared/tools/bitsmixer/projection/converters';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import {
  turnIntoDrawSvg,
  turnIntoNode,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';

const FIX = 'text.encoding.fix-mojibake';
const B64 = 'encode.base64.decode';

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

function add(node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) {
  return useSheetStore.getState().addNode(node, { x: 0, y: 0 });
}

/** Every source has typed bytes (the graph's input values) */
const VALUE: BmInputValue = { hex: '00' };
const graphOf = (s: BmSheet) => projectGraph(s, id => (id ? VALUE : null), {}, {}, {}, {}, {});

/** An Input with a source, so it's in the engine's graph */
function input(): string {
  const id = add({ kind: 'input' });
  const sources = useSourceStore.getState();
  const src = sources.newId();
  sources.put(src, {
    ref: { id: src, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '00' },
    state: 'ready',
    value: VALUE,
    size: 1,
  });
  useSheetStore.getState().setSource(id, src);
  return id;
}

const edgeInto = (node: string, port = 'in') =>
  useSheetStore.getState().edges.find(e => e.to.node === node && e.to.port === port);
const chipOf = (node: string, port = 'in') => {
  const e = edgeInto(node, port);
  return e ? converterOf(useSheetStore.getState(), e) : null;
};

describe('the converter on a wire', () => {
  it('formats a single record for bytes or text and leaves record-aware receivers alone', () => {
    expect(converterOpFor('record', 'bytes')).toBe(FORMAT_JSON);
    expect(converterOpFor('record', 'text')).toBe(FORMAT_JSON);
    expect(converterOpFor('record', 'any')).toBeNull();
    expect(converterOpFor('record', 'bytes', ['record'])).toBeNull();
    expect(converterOpFor('list<record>', 'bytes')).toBeNull();
    const tree = add({ kind: 'tree' });
    const base64 = add({ kind: 'op', op: 'encode.base64.encode' });
    const view = add({ kind: 'monitor.text' });
    const from = { node: tree, port: 'out' };
    const to = { node: base64, port: 'in' };
    const store = useSheetStore.getState();
    useBmSettings.getState().setSheetSetting('insertConverters', false);
    expect(store.connect(from, to)).toBe(false);
    expect(dropRefusal(useSheetStore.getState(), from, to)).toEqual({ kind: 'formatJson' });
    useBmSettings.getState().setSheetSetting('insertConverters', true);
    expect(store.connect(from, to)).toBe(true);
    expect(store.connect(from, { node: view, port: 'in' })).toBe(true);
    expect(chipOf(view)).toBeNull();
    expect(chipOf(base64)?.params.style).toBe('minified');
    const id = converterId(to);
    const graph = graphOf(useSheetStore.getState());
    expect(graph.nodes[id]).toMatchObject({
      type: 'op',
      op: FORMAT_JSON,
      opVersion: 1,
      params: { style: 'minified' },
    });
    expect(graph.wires).toEqual(
      expect.arrayContaining([
        { from: tree + '.out', to: id + '.in' },
        { from: id + '.out', to: base64 + '.in' },
      ])
    );
    store.setConverterParam(to, 'style', 'pretty');
    store.setConverterParam(to, 'indent', 'four');
    const m = createManifest('record-format');
    const { sheets, activeSheet, sources } = fromManifest(m);
    const current = useSheetStore.getState();
    const saved = toManifest(
      m,
      [{ ...sheets[0], nodes: current.nodes, edges: current.edges }],
      activeSheet,
      sources
    );
    expect(saved.sheets[0].convertedEdges).toEqual([
      {
        from,
        to,
        converter: {
          op: FORMAT_JSON,
          opVersion: 1,
          params: { style: 'pretty', indent: 'four', bytesItems: 'refuse' },
        },
      },
    ]);
    const parsed = parseManifest(JSON.stringify(saved));
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    const read = fromManifest(parsed.manifest);
    expect(read.sheets[0].edges.find(e => e.to.node === base64)?.converter).toEqual({
      op: FORMAT_JSON,
      params: { style: 'pretty', indent: 'four' },
    });
  });

  it('accepts bytes into a text port with a Decode text chip: UTF-8, invalid bytes an error', () => {
    const i = input();
    const fix = add({ kind: 'op', op: FIX });
    expect(
      useSheetStore.getState().connect({ node: i, port: 'out' }, { node: fix, port: 'in' })
    ).toBe(true);
    expect(chipOf(fix)).toEqual({
      op: DECODE_TEXT,
      params: { encoding: 'utf-8', invalid: 'error', bom: 'use' },
      isDefault: true,
      newer: false,
    });
    // Nothing is stored for a default chip
    expect(edgeInto(fix)?.converter).toBeUndefined();
    // The node's output is text, so it types on: Fix mojibake's Fixed is text
    expect(outputTypeOf(useSheetStore.getState(), { node: fix, port: 'out' })).toBe('text');
  });

  it('with the setting off, bytes into a text port is refused with its hint, as before', () => {
    useBmSettings.getState().setSheetSetting('insertConverters', false);
    const i = input();
    const fix = add({ kind: 'op', op: FIX });
    const from = { node: i, port: 'out' };
    const to = { node: fix, port: 'in' };
    expect(useSheetStore.getState().connect(from, to)).toBe(false);
    expect(dropRefusal(useSheetStore.getState(), from, to)).toEqual({ kind: 'decode' });
    // Text into bytes is still taken, its chip the UTF-8 pass-through
    const dec = add({ kind: 'op', op: DECODE_TEXT });
    const b = add({ kind: 'op', op: B64 });
    useSheetStore.getState().connect(from, { node: dec, port: 'in' });
    expect(
      useSheetStore.getState().connect({ node: dec, port: 'out' }, { node: b, port: 'in' })
    ).toBe(true);
    expect(chipOf(b)?.op).toBe(ENCODE_TEXT);
  });

  it('puts the converter in the engine graph as a hidden op; Encode text at UTF-8 passes through', () => {
    const i = input();
    const fix = add({ kind: 'op', op: FIX });
    const dec = add({ kind: 'op', op: DECODE_TEXT });
    const b = add({ kind: 'op', op: B64 });
    const s = useSheetStore.getState();
    s.connect({ node: i, port: 'out' }, { node: fix, port: 'in' });
    s.connect({ node: i, port: 'out' }, { node: dec, port: 'in' });
    s.connect({ node: dec, port: 'out' }, { node: b, port: 'in' });
    let g = graphOf(useSheetStore.getState());
    const conv = converterId({ node: fix, port: 'in' });
    expect(g.nodes[conv]).toMatchObject({
      type: 'op',
      op: DECODE_TEXT,
      params: { encoding: 'utf-8', invalid: 'error', bom: 'use' },
    });
    expect(g.wires).toContainEqual({ from: `${i}.out`, to: `${conv}.in` });
    expect(g.wires).toContainEqual({ from: `${conv}.out`, to: `${fix}.in` });
    // The UTF-8 chip: no op, the text's own bytes wired straight in
    expect(g.nodes[converterId({ node: b, port: 'in' })]).toBeUndefined();
    expect(g.wires).toContainEqual({ from: `${dec}.out`, to: `${b}.in` });
    // Another encoding runs Encode text
    useSheetStore.getState().setConverterParam({ node: b, port: 'in' }, 'encoding', 'utf-16le');
    g = graphOf(useSheetStore.getState());
    const enc = converterId({ node: b, port: 'in' });
    expect(g.nodes[enc]).toMatchObject({ op: ENCODE_TEXT, params: { encoding: 'utf-16le' } });
    expect(g.wires).toContainEqual({ from: `${enc}.out`, to: `${b}.in` });
    // A BOM at UTF-8 runs it too
    useSheetStore.getState().setConverterParam({ node: b, port: 'in' }, 'encoding', 'utf-8');
    expect(edgeInto(b)?.converter).toBeUndefined();
    useSheetStore.getState().setConverterParam({ node: b, port: 'in' }, 'bom', true);
    expect(graphOf(useSheetStore.getState()).nodes[enc]).toMatchObject({ params: { bom: true } });
    // What's wired into the port is the converter's value
    expect(wiredSource(useSheetStore.getState(), { node: fix, port: 'in' })).toMatchObject({
      resultId: conv,
      port: 'out',
      type: 'text',
    });
  });

  it('keeps its parameters on the wire, and the wire alone: no node is added', () => {
    const i = input();
    const fix = add({ kind: 'op', op: FIX });
    useSheetStore.getState().connect({ node: i, port: 'out' }, { node: fix, port: 'in' });
    useSheetStore
      .getState()
      .setConverterParam({ node: fix, port: 'in' }, 'encoding', 'windows-1252');
    expect(edgeInto(fix)?.converter).toEqual({
      op: DECODE_TEXT,
      params: { encoding: 'windows-1252' },
    });
    expect(useSheetStore.getState().nodes).toHaveLength(2);
    // Removing the wire removes it
    useSheetStore.getState().disconnect({ node: fix, port: 'in' });
    expect(useSheetStore.getState().edges).toEqual([]);
    expect(graphOf(useSheetStore.getState()).nodes[converterId({ node: fix, port: 'in' })]).toBe(
      undefined
    );
  });

  it('goes when the types stop differing, and comes back with its defaults', () => {
    const list = add({ kind: 'input.list' });
    const fix = add({ kind: 'op', op: FIX });
    useSheetStore.getState().setInputFields(list, { itemType: 'bytes' });
    expect(
      useSheetStore.getState().connect({ node: list, port: 'out' }, { node: fix, port: 'in' })
    ).toBe(true);
    // A list of bytes: decoded per item
    expect(chipOf(fix)?.op).toBe(DECODE_TEXT);
    expect(outputTypeOf(useSheetStore.getState(), { node: fix, port: 'out' })).toBe('list<text>');
    useSheetStore
      .getState()
      .setConverterParam({ node: fix, port: 'in' }, 'encoding', 'windows-1252');
    // The items are text now: no converter, and nothing kept
    useSheetStore.getState().setInputFields(list, { itemType: 'text' });
    expect(chipOf(fix)).toBeNull();
    expect(edgeInto(fix)?.converter).toBeUndefined();
    // Bytes again: the chip, with its defaults
    useSheetStore.getState().setInputFields(list, { itemType: 'bytes' });
    expect(chipOf(fix)?.params.encoding).toBe('utf-8');
  });

  it('Turn into a node: an ordinary Decode text with the same parameters, wired between the ends', () => {
    const i = input();
    const fix = add({ kind: 'op', op: FIX });
    useSheetStore.getState().connect({ node: i, port: 'out' }, { node: fix, port: 'in' });
    useSheetStore
      .getState()
      .setConverterParam({ node: fix, port: 'in' }, 'encoding', 'windows-1252');
    const engine = {
      getNodeRect: () => null,
      getContainerRect: () => null,
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    };
    const edge = edgeInto(fix);
    const id = edge ? turnIntoNode(engine, edge) : null;
    expect(id).not.toBeNull();
    const s = useSheetStore.getState();
    expect(s.nodes.find(n => n.id === id)).toMatchObject({
      kind: 'op',
      op: DECODE_TEXT,
      params: { encoding: 'windows-1252', invalid: 'error' },
    });
    expect(s.edges).toEqual([
      { from: { node: i, port: 'out' }, to: { node: id, port: 'in' } },
      { from: { node: id, port: 'out' }, to: { node: fix, port: 'in' } },
    ]);
    expect(chipOf(fix)).toBeNull();
    // Removing it leaves the ends unconnected, never a wrong wire
    useSheetStore.getState().removeNode(id as string);
    expect(useSheetStore.getState().edges).toEqual([]);
  });

  it('Turn into a node: a Decode image that goes on from its picture', () => {
    const i = input();
    const to = { node: add({ kind: 'op', op: 'image.file.encode' }), port: 'in' };
    useSheetStore.getState().connect({ node: i, port: 'out' }, to);
    useSheetStore.getState().setConverterParam(to, 'keepRows', true);
    const engine = {
      getNodeRect: () => null,
      getContainerRect: () => null,
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    };
    const edge = edgeInto(to.node);
    const id = edge ? turnIntoNode(engine, edge) : null;
    const s = useSheetStore.getState();
    expect(s.nodes.find(n => n.id === id)).toMatchObject({
      op: 'image.file.decode',
      params: { frame: 1, take: 'drawn', keepRows: true },
    });
    expect(s.edges).toEqual([
      { from: { node: i, port: 'out' }, to: { node: id, port: 'in' } },
      { from: { node: id, port: 'image' }, to },
    ]);
  });

  it('Turn into Draw SVG: a Draw SVG with its own settings, not Decode image’s', () => {
    const i = input();
    const to = { node: add({ kind: 'op', op: 'image.qr.read' }), port: 'in' };
    useSheetStore.getState().connect({ node: i, port: 'out' }, to);
    useSheetStore.getState().setConverterParam(to, 'keepRows', true);
    const engine = {
      getNodeRect: () => null,
      getContainerRect: () => null,
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    };
    const edge = edgeInto(to.node);
    const id = edge ? turnIntoNode(engine, edge, true) : null;
    const s = useSheetStore.getState();
    expect(s.nodes.find(n => n.id === id)).toMatchObject({
      op: DRAW_SVG,
      params: { size: 1000, on: 'white' },
    });
    expect(s.edges).toEqual([
      { from: { node: i, port: 'out' }, to: { node: id, port: 'in' } },
      { from: { node: id, port: 'image' }, to },
    ]);
    expect(chipOf(to.node)).toBeNull();
  });

  it('Turn into Draw SVG on a Decode image node: its place and its picture’s wires', () => {
    const i = input();
    const decode = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: DECODE_IMAGE }, { x: 300, y: 40 });
    const read = add({ kind: 'op', op: 'image.qr.read' });
    const encode = add({ kind: 'op', op: 'image.file.encode' });
    const hex = add({ kind: 'monitor.hex' });
    const sheet = useSheetStore.getState();
    sheet.connect({ node: i, port: 'out' }, { node: decode, port: 'in' });
    sheet.connect({ node: decode, port: 'image' }, { node: read, port: 'in' });
    sheet.connect({ node: decode, port: 'image' }, { node: encode, port: 'in' });
    sheet.connect({ node: decode, port: 'palette' }, { node: hex, port: 'in' });
    expect(useSheetStore.getState().edges).toHaveLength(4);
    const id = turnIntoDrawSvg(decode);
    const s = useSheetStore.getState();
    expect(s.nodes.find(n => n.id === decode)).toBeUndefined();
    expect(s.nodes.find(n => n.id === id)).toMatchObject({
      op: DRAW_SVG,
      x: 300,
      y: 40,
    });
    expect(s.edges).toEqual([
      { from: { node: i, port: 'out' }, to: { node: id, port: 'in' } },
      { from: { node: id, port: 'image' }, to: { node: read, port: 'in' } },
      { from: { node: id, port: 'image' }, to: { node: encode, port: 'in' } },
    ]);
    expect(turnIntoDrawSvg(read)).toBeNull();
  });

  it('Turn into Draw SVG keeps what is selected: the new node for the old one, or neither', () => {
    const decode = add({ kind: 'op', op: DECODE_IMAGE });
    const other = add({ kind: 'monitor.hex' });
    useSheetStore.getState().setSelected([decode, other]);
    const id = turnIntoDrawSvg(decode);
    expect(useSheetStore.getState().selected).toEqual([id, other]);
    const second = add({ kind: 'op', op: DECODE_IMAGE });
    useSheetStore.getState().setSelected([other]);
    turnIntoDrawSvg(second);
    expect(useSheetStore.getState().selected).toEqual([other]);
  });
});

describe('the converter in the document', () => {
  function sheetWith(edges: unknown[], converted?: unknown[]) {
    const r = parseManifest(
      JSON.stringify({
        ...createManifest('doc-1'),
        sheets: [
          {
            id: 'sheet-1',
            displayName: 'Sheet 1',
            zoom: 1,
            pan: { x: 0, y: 0 },
            nodes: [
              { id: 'n1', type: 'input', x: 0, y: 0, source: 'src-1' },
              { id: 'n2', type: 'op', x: 300, y: 0, op: FIX, opVersion: 1, params: {} },
              { id: 'n3', type: 'op', x: 300, y: 200, op: DECODE_TEXT, opVersion: 1, params: {} },
              { id: 'n4', type: 'op', x: 600, y: 200, op: B64, opVersion: 1, params: {} },
            ],
            edges,
            ...(converted ? { convertedEdges: converted } : {}),
          },
        ],
        sources: [
          { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '00' },
        ],
      })
    );
    if (!r.success) throw new Error(JSON.stringify(r.error));
    return r.manifest;
  }
  const W = (a: string, b: string) => ({
    from: { node: a, port: 'out' },
    to: { node: b, port: 'in' },
  });

  it('saves a converted wire apart, with its op, version and parameters; UTF-8 text stays a plain wire', () => {
    const m = sheetWith([W('n1', 'n3'), W('n3', 'n4')]);
    const { sheets, activeSheet, sources } = fromManifest(m);
    const sheet = { ...sheets[0], edges: [...sheets[0].edges, W('n1', 'n2')] };
    const out = toManifest(m, [sheet], activeSheet, sources).sheets[0];
    // Text into bytes at UTF-8: the text's own bytes
    expect(out.edges).toEqual([W('n1', 'n3'), W('n3', 'n4')]);
    expect(out.convertedEdges).toEqual([
      {
        ...W('n1', 'n2'),
        converter: {
          op: DECODE_TEXT,
          opVersion: 1,
          params: { encoding: 'utf-8', invalid: 'error', bom: 'use' },
        },
      },
    ]);
  });

  it('reads it back with its parameters, and writes it again as it was', () => {
    const converted = [
      {
        ...W('n1', 'n2'),
        converter: { op: DECODE_TEXT, opVersion: 1, params: { encoding: 'windows-1252' } },
      },
      {
        ...W('n3', 'n4'),
        converter: {
          op: ENCODE_TEXT,
          opVersion: 1,
          params: { encoding: 'utf-16le', unencodable: 'error', bom: true },
        },
      },
    ];
    const m = sheetWith([W('n1', 'n3')], converted);
    const read = fromManifest(m);
    expect(read.sheets[0].edges).toEqual([
      W('n1', 'n3'),
      { ...W('n1', 'n2'), converter: { op: DECODE_TEXT, params: { encoding: 'windows-1252' } } },
      {
        ...W('n3', 'n4'),
        converter: { op: ENCODE_TEXT, params: { encoding: 'utf-16le', bom: true } },
      },
    ]);
    const back = toManifest(m, read.sheets, read.activeSheet, read.sources).sheets[0];
    expect(back.edges).toEqual([W('n1', 'n3')]);
    expect(back.convertedEdges?.[0].converter).toEqual({
      op: DECODE_TEXT,
      opVersion: 1,
      params: { encoding: 'windows-1252', invalid: 'error', bom: 'use' },
    });
    expect(back.convertedEdges?.[1].converter.params).toEqual({
      encoding: 'utf-16le',
      unencodable: 'error',
      bom: true,
    });
  });

  it('a converter saved at a higher version of its op runs the op this build has, and keeps the version', () => {
    const params = { encoding: 'windows-1252', invalid: 'error', bom: 'use' };
    const m = sheetWith(
      [],
      [{ ...W('n1', 'n2'), converter: { op: DECODE_TEXT, opVersion: 99, params } }]
    );
    const read = fromManifest(m);
    const sheet = read.sheets[0];
    expect(converterOf(sheet, sheet.edges[0])).toMatchObject({ op: DECODE_TEXT, params });
    expect(Object.keys(graphOf(sheet).nodes).some(id => id.includes('~conv~'))).toBe(true);
    const back = toManifest(m, read.sheets, read.activeSheet, read.sources).sheets[0];
    expect(back.convertedEdges?.[0].converter).toEqual({
      op: DECODE_TEXT,
      opVersion: 99,
      params,
    });
  });

  it('a newer converter (fields this build doesn’t know) is kept as read, and not run', () => {
    const newer = {
      ...W('n1', 'n2'),
      converter: { op: DECODE_TEXT, opVersion: 99, params: { encoding: 'x-future' }, more: 1 },
    };
    const m = sheetWith([], [newer]);
    const read = fromManifest(m);
    const sheet = read.sheets[0];
    expect(converterOf(sheet, sheet.edges[0])).toBeNull();
    // Not the engine's: no hidden op, no wire into the port
    const g = graphOf(sheet);
    expect(Object.keys(g.nodes).some(id => id.includes('~conv~'))).toBe(false);
    expect((g.wires ?? []).some(w => w.to === 'n2.in')).toBe(false);
    const back = toManifest(m, read.sheets, read.activeSheet, read.sources).sheets[0];
    expect(back.convertedEdges).toEqual([newer]);
  });

  it('an older document (no convertedEdges) opens as it did; a receiver keeps its first wire', () => {
    // An older BinEye's document wired the port again: its plain wire wins
    const m = sheetWith(
      [W('n3', 'n2')],
      [{ ...W('n1', 'n2'), converter: { op: DECODE_TEXT, opVersion: 1, params: {} } }]
    );
    const read = fromManifest(m).sheets[0];
    expect(read.edges).toEqual([W('n3', 'n2')]);
    const old = fromManifest(sheetWith([W('n1', 'n3')])).sheets[0];
    expect(old.edges).toEqual([W('n1', 'n3')]);
  });
});
