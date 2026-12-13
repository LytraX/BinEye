/**
 * Twin sockets in the sheet: a wire keeps the socket of each end through a move, a reroute made in
 * it and a reroute deleted; the document keeps them in `twinSockets`, written only for the wires
 * that use one, and drops an entry for a wire that isn't there.
 */
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { portKey } from '@features/node-canvas/graph/edges';
import { fromManifest, toManifest } from '@/bitsmixer/features/document/manifest-glue';
import { useBmSettings } from './bm-settings';
import { useEngineStore } from './engine-store';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';

const B64 = 'encode.base64.decode'; // bytes → bytes

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const edges = () => useSheetStore.getState().edges;

describe('twin sockets on a wire', () => {
  it('connects on the sockets given and moves the wire between an input’s two sockets', () => {
    const f = add({ kind: 'file' });
    const op = add({ kind: 'op', op: B64 });
    const s = useSheetStore.getState();
    expect(s.connect({ node: f, port: 'out' }, { node: op, port: 'in' }, { fromTwin: true })).toBe(
      true
    );
    expect(edges()).toEqual([
      { from: { node: f, port: 'out' }, to: { node: op, port: 'in' }, fromTwin: true },
    ]);
    // the same wire onto the input's twin: one wire, moved
    s.connect({ node: f, port: 'out' }, { node: op, port: 'in' }, { fromTwin: true, toTwin: true });
    expect(edges()).toHaveLength(1);
    expect(edges()[0]).toMatchObject({ fromTwin: true, toTwin: true });
    expect([...wiredPortsOf(wiredPortsKey(edges(), op, 'twin')).ports]).toEqual(['in']);
    expect([...wiredPortsOf(wiredPortsKey(edges(), f, 'twin')).ports]).toEqual(['out']);
    // a second source on the side socket replaces it: an input takes one wire
    const g = add({ kind: 'file' });
    s.connect({ node: g, port: 'out' }, { node: op, port: 'in' });
    expect(edges()).toEqual([{ from: { node: g, port: 'out' }, to: { node: op, port: 'in' } }]);
    expect(wiredPortsKey(edges(), op, 'twin')).toBe('');
  });

  it('keeps each end’s socket through a reroute made in the wire and deleted again', () => {
    const f = add({ kind: 'file' });
    const op = add({ kind: 'op', op: B64 });
    const s = useSheetStore.getState();
    s.connect({ node: f, port: 'out' }, { node: op, port: 'in' }, { fromTwin: true, toTwin: true });
    const r = s.splitEdge(portKey({ node: op, port: 'in' }), { x: 10, y: 10 }) as string;
    expect(edges()).toEqual([
      { from: { node: f, port: 'out' }, to: { node: r, port: 'in' }, fromTwin: true },
      { from: { node: r, port: 'out' }, to: { node: op, port: 'in' }, toTwin: true },
    ]);
    useSheetStore.getState().removeNode(r);
    expect(edges()).toEqual([
      {
        from: { node: f, port: 'out' },
        to: { node: op, port: 'in' },
        fromTwin: true,
        toTwin: true,
      },
    ]);
  });

  it('removes a node’s wires and their twins with it', () => {
    const f = add({ kind: 'file' });
    const op = add({ kind: 'op', op: B64 });
    useSheetStore
      .getState()
      .connect({ node: f, port: 'out' }, { node: op, port: 'in' }, { toTwin: true });
    useSheetStore.getState().removeNode(op);
    expect(edges()).toEqual([]);
  });
});

function manifest(sheet: Record<string, unknown>): ManifestDoc {
  const text = JSON.stringify({
    ...createManifest('doc-1'),
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1,
        pan: { x: 0, y: 0 },
        nodes: [
          { id: 'n1', type: 'source', x: 0, y: 0, source: 'src-1' },
          { id: 'n2', type: 'op', x: 0, y: 200, op: B64, opVersion: 1, params: {} },
          { id: 'n3', type: 'op', x: 300, y: 0, op: B64, opVersion: 1, params: {} },
        ],
        edges: [
          { from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'in' } },
          { from: { node: 'n1', port: 'out' }, to: { node: 'n3', port: 'in' } },
        ],
        ...sheet,
      },
    ],
    sources: [
      {
        id: 'src-1',
        kind: 'file',
        kindVersion: 1,
        mode: 'embedded',
        name: 'a.bin',
        size: 3,
        entry: 'sources/src-1/1.bin',
        masking: null,
      },
    ],
  });
  const r = parseManifest(text);
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}

const TWINS = [
  {
    from: { node: 'n1', port: 'out' },
    to: { node: 'n2', port: 'in' },
    fromTwin: true,
    toTwin: true,
  },
];

describe('twin sockets in the document', () => {
  it('reads the twins onto their wires, the others on the side sockets', () => {
    const read = fromManifest(manifest({ twinSockets: TWINS })).sheets[0];
    expect(read.edges).toEqual([
      {
        from: { node: 'n1', port: 'out' },
        to: { node: 'n2', port: 'in' },
        fromTwin: true,
        toTwin: true,
      },
      { from: { node: 'n1', port: 'out' }, to: { node: 'n3', port: 'in' } },
    ]);
  });

  it('writes `twinSockets` only for the wires that use a twin, and round trips', () => {
    const m = manifest({ twinSockets: TWINS });
    const read = fromManifest(m);
    const out = toManifest(m, read.sheets, read.activeSheet, read.sources);
    expect(out.sheets[0].twinSockets).toEqual(TWINS);
    // `edges` still hold every wire, by its ports only
    expect(out.sheets[0].edges).toEqual([
      { from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'in' } },
      { from: { node: 'n1', port: 'out' }, to: { node: 'n3', port: 'in' } },
    ]);
    const again = fromManifest(parseManifestOf(out));
    expect(serializeManifest(toManifest(out, again.sheets, again.activeSheet, again.sources))).toBe(
      serializeManifest(out)
    );
  });

  it('writes no field for a sheet with no twin wire', () => {
    const m = manifest({});
    const read = fromManifest(m);
    const out = toManifest(m, read.sheets, read.activeSheet, read.sources);
    expect(out.sheets[0]).not.toHaveProperty('twinSockets');
  });

  it('drops an entry for a wire the sheet doesn’t have, and a wire gone takes its entry', () => {
    const stale = [
      ...TWINS,
      // wired again from another source by a BinEye that kept the field: no such wire now
      { from: { node: 'n9', port: 'out' }, to: { node: 'n3', port: 'in' }, toTwin: true },
    ];
    const m = manifest({ twinSockets: stale });
    const read = fromManifest(m);
    expect(read.sheets[0].edges[1]).toEqual({
      from: { node: 'n1', port: 'out' },
      to: { node: 'n3', port: 'in' },
    });
    // the twin wire deleted: nothing of it is written
    read.sheets[0].edges = read.sheets[0].edges.filter(e => e.to.node !== 'n2');
    const out = toManifest(m, read.sheets, read.activeSheet, read.sources);
    expect(out.sheets[0]).not.toHaveProperty('twinSockets');
  });
});

function parseManifestOf(m: ManifestDoc): ManifestDoc {
  const r = parseManifest(serializeManifest(m));
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}
