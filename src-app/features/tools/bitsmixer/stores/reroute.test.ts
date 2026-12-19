/**
 * The Reroute: a wire's dot. Its output carries what feeds its input; a wire into it
 * must suit every wire it feeds; the engine reads it as its source; removing it dissolves it.
 */
import { portKey } from '@shared/domain/edges';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useBmSettings } from './bm-settings';
import { useEngineStore } from './engine-store';
import { canConnect, missingInput } from './ports';
import { outputTypeOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';

const B64 = 'encode.base64.decode'; // bytes → bytes
const DECODE = 'text.encoding.decode'; // bytes → text
const TON = 'bridge.text.to-number'; // text → number

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

function add(node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) {
  return useSheetStore.getState().addNode(node, { x: 0, y: 0 });
}
const reroute = () => add({ kind: 'reroute' });
const link = (from: string, fromPort: string, to: string, toPort: string) =>
  useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort });
const sheet = () => {
  const s = useSheetStore.getState();
  return { nodes: s.nodes, edges: s.edges };
};

describe("a Reroute's type", () => {
  it('carries on the type wired into it, through any number of them', () => {
    const f = add({ kind: 'file' });
    const r1 = reroute();
    const r2 = reroute();
    expect(link(f, 'out', r1, 'in')).toBe(true);
    expect(link(r1, 'out', r2, 'in')).toBe(true);
    expect(outputTypeOf(sheet(), { node: r2, port: 'out' })).toBe('bytes');
    // through the chain its engine end is the file itself
    expect(engineEndOf(sheet(), { node: r2, port: 'out' })).toEqual({ node: f, port: 'out' });
  });

  it('carries `any` with nothing on its input, and takes any wire while it does', () => {
    const r = reroute();
    expect(outputTypeOf(sheet(), { node: r, port: 'out' })).toBe('any');
    // a number into it (its input has nothing: it does not refuse yet)
    const n = add({ kind: 'input.number' });
    expect(link(n, 'out', r, 'in')).toBe(true);
  });

  it('takes a wire only when every wire it feeds takes it', () => {
    const r = reroute();
    const b = add({ kind: 'op', op: B64 }); // in: bytes
    const t = add({ kind: 'op', op: TON }); // in: text
    // the reroute feeds a bytes port and a text one
    expect(link(r, 'out', b, 'in')).toBe(true);
    expect(link(r, 'out', t, 'in')).toBe(true);
    const f = add({ kind: 'file' });
    const n = add({ kind: 'input.number' });
    const s = sheet();
    // bytes suits both (into the text one with a Decode text chip, the canvas's rule)
    expect(canConnect(s, { node: f, port: 'out' }, { node: r, port: 'in' })).toBe(true);
    // a number suits neither
    expect(canConnect(s, { node: n, port: 'out' }, { node: r, port: 'in' })).toBe(false);
  });

  it('feeds a view as its source does, and waits when its input has nothing', () => {
    const f = add({ kind: 'file' });
    const r = reroute();
    const m = add({ kind: 'monitor.hex' });
    link(f, 'out', r, 'in');
    link(r, 'out', m, 'in');
    expect(wiredSource(sheet(), { node: m, port: 'in' })?.resultId).toBe(f);
    // with nothing on it, what it feeds waits, as for an unplugged input
    const r2 = reroute();
    link(r2, 'out', m, 'in');
    expect(missingInput(sheet(), r2)).toBe('in');
    expect(missingInput(sheet(), m)).toBe('in');
  });
});

describe('a Reroute in the sheet', () => {
  it('is made in a wire by splitting it, and dissolves back into it', () => {
    const f = add({ kind: 'file' });
    const b = add({ kind: 'op', op: B64 });
    link(f, 'out', b, 'in');
    const store = useSheetStore.getState();
    const id = store.splitEdge(portKey({ node: b, port: 'in' }), { x: 100, y: 50 });
    expect(id).toBeTruthy();
    let s = sheet();
    expect(s.edges).toHaveLength(2);
    expect(s.edges).toContainEqual({
      from: { node: f, port: 'out' },
      to: { node: id, port: 'in' },
    });
    expect(s.edges).toContainEqual({
      from: { node: id, port: 'out' },
      to: { node: b, port: 'in' },
    });
    expect(useSheetStore.getState().selected).toEqual([id]);
    // removing it joins the two again, the wire as it was
    useSheetStore.getState().removeNode(id as string);
    s = sheet();
    expect(s.edges).toEqual([{ from: { node: f, port: 'out' }, to: { node: b, port: 'in' } }]);
  });

  it('dissolves into every wire it feeds, and drops its own when unwired', () => {
    const f = add({ kind: 'file' });
    const r = reroute();
    const b = add({ kind: 'op', op: B64 });
    const d = add({ kind: 'op', op: DECODE });
    link(f, 'out', r, 'in');
    link(r, 'out', b, 'in');
    link(r, 'out', d, 'in');
    useSheetStore.getState().removeNode(r);
    const edges = sheet().edges;
    expect(edges).toHaveLength(2);
    expect(edges.every(e => e.from.node === f)).toBe(true);
    // an unwired reroute's wires have nothing to carry on from: they go with it
    const before = sheet().edges.length;
    const r2 = reroute();
    const m = add({ kind: 'monitor.hex' });
    link(r2, 'out', m, 'in');
    useSheetStore.getState().removeNode(r2);
    expect(sheet().edges).toHaveLength(before); // only the reroute's own wire is gone
    expect(sheet().edges.some(e => e.from.node === r2 || e.to.node === r2)).toBe(false);
  });

  it('turns a quarter from the shortcut and the menu, and takes one side from the menu', () => {
    const r = reroute();
    const at = () =>
      useSheetStore.getState().nodes.find(n => n.id === r) as { angleIn: number; angleOut: number };
    expect(at()).toMatchObject({ angleIn: 180, angleOut: 0 });
    useSheetStore.getState().rotateReroutes([r]);
    expect(at()).toMatchObject({ angleIn: 270, angleOut: 90 });
    useSheetStore.getState().rotateReroutes([r]);
    expect(at()).toMatchObject({ angleIn: 0, angleOut: 180 });
    useSheetStore.getState().setRerouteDirections(r, { angleIn: 90 });
    expect(at()).toMatchObject({ angleIn: 90, angleOut: 180 });
  });

  it('fans out: any number of wires leave its output', () => {
    const f = add({ kind: 'file' });
    const r = reroute();
    link(f, 'out', r, 'in');
    for (const op of [B64, DECODE]) {
      const b = add({ kind: 'op', op });
      expect(link(r, 'out', b, 'in')).toBe(true);
    }
    expect(sheet().edges.filter(e => e.from.node === r)).toHaveLength(2);
  });
});

describe('a reroute in a wire with a converter', () => {
  it('leaves the converter on the part into its receiver, and gives it back when it goes', () => {
    const f = add({ kind: 'file' });
    const t = add({ kind: 'op', op: TON });
    expect(link(f, 'out', t, 'in')).toBe(true);
    const into = () => sheet().edges.find(e => e.to.node === t);
    useSheetStore.getState().setConverterParam({ node: t, port: 'in' }, 'encoding', 'windows-1253');
    const converter = { op: DECODE, params: { encoding: 'windows-1253' } };
    expect(into()?.converter).toEqual(converter);

    const r = useSheetStore.getState().splitEdge(portKey({ node: t, port: 'in' }), { x: 0, y: 0 });
    expect(into()).toEqual({
      from: { node: r, port: 'out' },
      to: { node: t, port: 'in' },
      converter,
    });
    expect(sheet().edges.find(e => e.to.node === r)).not.toHaveProperty('converter');

    useSheetStore.getState().removeNode(r as string);
    expect(into()).toEqual({
      from: { node: f, port: 'out' },
      to: { node: t, port: 'in' },
      converter,
    });
  });
});
