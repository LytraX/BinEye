/**
 * Bypass on the page: which nodes can be bypassed, the toggle of several, what the
 * engine's graph gets, the manifest's field, the sheet's selection and the status icon's state.
 */
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { applyEdit, diffGraphs, projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { fromManifest, nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { offersTurnOn, statusStates } from '@/bitsmixer/features/nodes/status/status-model';
import {
  bypassOf,
  bypassToggle,
  brokenBypass,
  canBypass,
  passingPair,
} from '@shared/tools/bitsmixer/edit/bypass';
import { missingInput } from './ports';
import { useSheetStore } from './sheet-store';
import type { BmSheet, BmUiNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';

const XOR = 'bits.logic.xor';
const QUERY = 'record.path.query';
const PARSE = 'parse.json.parse';
const CONCAT = 'bytes.join.concat';

const op = (id: string, opId: string, bypass?: boolean): OpNode => ({
  id,
  x: 0,
  y: 0,
  kind: 'op',
  op: opId,
  params: {},
  ...(bypass ? { bypass: true } : {}),
});
const file = (id: string): BmUiNode => ({ id, x: 0, y: 0, kind: 'file', source: 's1' });
const monitor = (id: string): BmUiNode => ({
  id,
  x: 0,
  y: 0,
  kind: 'monitor.hex',
  width: 1,
  height: 1,
});
const edge = (from: string, fromPort: string, to: string, toPort: string) => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});
const projectGraph = (s: BmSheet) => project(s, id => (id ? { file: 'f1' } : null), {}, {}, {}, {});

describe('which nodes can be bypassed', () => {
  it('infers XOR, takes Query’s declared pair, refuses Parse JSON, and leaves other kinds out', () => {
    expect(bypassOf(op('a', XOR))).toEqual({ from: 'in', to: 'out', declared: false });
    expect(bypassOf(op('a', QUERY))).toEqual({ from: 'in', to: 'out', declared: true });
    // Its two outputs, the tree and the comments: no pair
    expect(bypassOf(op('a', PARSE))).toEqual({ kind: 'ports' });
    expect(bypassOf(monitor('m'))).toBeNull();
    expect(canBypass(op('a', XOR))).toBe(true);
    expect(canBypass(op('a', PARSE))).toBe(false);
  });

  it('passes on only while bypassed; a document’s bypass without a pair is broken', () => {
    expect(passingPair(op('a', XOR))).toBeNull();
    expect(passingPair(op('a', XOR, true))?.to).toBe('out');
    expect(passingPair(op('a', PARSE, true))).toBeNull();
    expect(brokenBypass(op('a', PARSE, true))).toBe(true);
    expect(brokenBypass(op('a', XOR, true))).toBe(false);
  });
});

describe('toggling several nodes', () => {
  it('bypasses the ones that can be when any is on, and counts the skipped', () => {
    const t = bypassToggle([op('a', XOR), op('b', QUERY, true), op('c', PARSE), monitor('m')]);
    expect(t).toEqual({ ids: ['a'], on: true, skipped: 2 });
  });

  it('turns them all on when all are bypassed, a broken one too', () => {
    const t = bypassToggle([op('a', XOR, true), op('b', PARSE, true), op('c', PARSE)]);
    expect(t).toEqual({ ids: ['a', 'b'], on: false, skipped: 1 });
  });
});

describe("the engine's graph", () => {
  // Parse JSON → Query (bypassed) → XOR; Query's count into Concat's second input
  const sheet = (bypass: boolean): BmSheet => ({
    nodes: [
      file('f'),
      op('p', PARSE),
      op('q', QUERY, bypass),
      op('j', 'format.json.format'),
      op('c', CONCAT),
    ],
    edges: [
      edge('f', 'out', 'p', 'in'),
      edge('p', 'out', 'q', 'in'),
      edge('q', 'out', 'j', 'in'),
      edge('f', 'out', 'c', 'a'),
      edge('q', 'count', 'c', 'b'),
    ],
  });

  it('sends bypass, and no wire from a bypassed node’s other outputs', () => {
    const g = projectGraph(sheet(true));
    expect(g.nodes.q).toMatchObject({ type: 'op', op: QUERY, bypass: true });
    expect(g.wires).toContainEqual({ from: 'q.out', to: 'j.in' });
    expect(g.wires?.some(w => w.from === 'q.count')).toBe(false);
    expect(projectGraph(sheet(false)).wires).toContainEqual({ from: 'q.count', to: 'c.b' });
  });

  it('keeps the wires of a node bypassed without a pair, so the nodes after it show its error', () => {
    const s: BmSheet = {
      nodes: [file('f'), op('p', PARSE, true), op('j', 'format.json.format')],
      edges: [edge('f', 'out', 'p', 'in'), edge('p', 'out', 'j', 'in')],
    };
    const g = projectGraph(s);
    expect(g.nodes.p).toMatchObject({ bypass: true });
    expect(g.wires).toContainEqual({ from: 'p.out', to: 'j.in' });
  });

  it('a toggle is a setBypass edit (and the count’s reader, which gets nothing), never a reload', () => {
    const before = projectGraph(sheet(false));
    const after = projectGraph(sheet(true));
    const edits = diffGraphs(before, after);
    const reader = { type: 'op', op: 'bytes.join.concat', opVersion: 1, params: {} };
    expect(edits).toEqual([
      { removeNode: 'c' },
      { addNode: { id: 'c', ...reader, noValue: ['b'] } },
      { setBypass: { node: 'q', bypass: true } },
      { connect: { from: 'f.out', to: 'c.a' } },
    ]);
    expect(edits.reduce(applyEdit, before)).toEqual(after);
    const back = diffGraphs(after, before);
    expect(back).toEqual([
      { removeNode: 'c' },
      { addNode: { id: 'c', ...reader } },
      { setBypass: { node: 'q', bypass: false } },
      { connect: { from: 'f.out', to: 'c.a' } },
      { connect: { from: 'q.count', to: 'c.b' } },
    ]);
    expect(back.reduce(applyEdit, after)).toEqual(before);
  });
});

describe('the sheet', () => {
  beforeEach(() => useSheetStore.getState().reset());

  it('sets bypass and turns it on; nothing to change leaves the nodes as they were', () => {
    const store = useSheetStore.getState();
    const id = store.addNode({ kind: 'op', op: XOR }, { x: 0, y: 0 });
    store.setParam(id, 'key', { hex: 'ff' });
    const nodes = useSheetStore.getState().nodes;
    store.setBypass([id], false);
    expect(useSheetStore.getState().nodes).toBe(nodes);
    store.setBypass([id], true);
    const on = useSheetStore.getState().nodes[0] as OpNode;
    expect(on.bypass).toBe(true);
    expect(on.params.key).toEqual({ hex: 'ff' });
    store.setBypass([id], false);
    expect('bypass' in useSheetStore.getState().nodes[0]).toBe(false);
  });

  it('selects one, adds and takes away with a modifier, clears, and forgets a removed node', () => {
    const store = useSheetStore.getState();
    const a = store.addNode({ kind: 'op', op: XOR }, { x: 0, y: 0 });
    const b = store.addNode({ kind: 'op', op: XOR }, { x: 0, y: 0 });
    const nodes = useSheetStore.getState().nodes;
    store.select(a, false);
    store.select(b, true);
    expect(useSheetStore.getState().selected).toEqual([a, b]);
    store.select(a, true);
    expect(useSheetStore.getState().selected).toEqual([b]);
    store.select(a, false);
    expect(useSheetStore.getState().selected).toEqual([a]);
    // The selection is no edit: the nodes are the same array
    expect(useSheetStore.getState().nodes).toBe(nodes);
    store.select(b, true);
    store.removeNode(b);
    expect(useSheetStore.getState().selected).toEqual([a]);
    store.clearSelection();
    expect(useSheetStore.getState().selected).toEqual([]);
  });

  it('a bypassed node needs only the input it passes on; a wire from its other output waits', () => {
    const s: BmSheet = {
      nodes: [file('f'), op('c', CONCAT, true), op('q', QUERY, true), op('x', XOR)],
      edges: [edge('f', 'out', 'c', 'a'), edge('q', 'count', 'x', 'in')],
    };
    const has = { source: () => true };
    expect(missingInput(s, 'c', undefined, has)).toBeNull();
    expect(missingInput(s, 'x', undefined, has)).toBe('in');
  });
});

describe("the manifest's field", () => {
  const doc = (extra: Record<string, unknown>) =>
    ({ id: 'n1', type: 'op', x: 0, y: 0, op: XOR, opVersion: 1, params: {}, ...extra }) as never;

  it('reads true as bypassed and writes it back; off is the field’s absence', () => {
    const on = nodeFromDoc(doc({ bypass: true }));
    expect(on).toMatchObject({ kind: 'op', bypass: true });
    expect(nodeToDoc(on)).toMatchObject({ bypass: true });
    const off = nodeFromDoc(doc({}));
    expect('bypass' in off).toBe(false);
    expect('bypass' in nodeToDoc(off)).toBe(false);
  });

  it('reads anything else as off, so a wrong value never fails a document', () => {
    for (const value of [false, 'yes', 1]) {
      const n = nodeFromDoc(doc({ bypass: value }));
      expect('bypass' in n).toBe(false);
      expect('bypass' in nodeToDoc(n)).toBe(false);
    }
  });

  it('a document bypassing Parse JSON opens with the node bypassed, not refused', () => {
    const text = JSON.stringify({
      ...createManifest('doc-1'),
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Sheet 1',
          zoom: 1,
          pan: { x: 0, y: 0 },
          nodes: [{ id: 'n1', type: 'op', x: 0, y: 0, op: PARSE, params: {}, bypass: true }],
          edges: [],
        },
      ],
    });
    const r = parseManifest(text);
    expect(r.success).toBe(true);
    if (!r.success) return;
    const { sheets } = fromManifest(r.manifest);
    const node = sheets[0].nodes[0];
    expect(node).toMatchObject({ kind: 'op', op: PARSE, bypass: true });
    expect(brokenBypass(node)).toBe(true);
  });
});

describe('the status icon', () => {
  const facts = { nodeId: 'n1', host: 'web' as const, multiThreaded: false, spilledBytes: 0 };

  it('shows Bypassed alone: nothing about running holds', () => {
    const states = statusStates({
      ...facts,
      spec: specOf('cipher.aes.decrypt'),
      status: { state: 'bypassed' },
    });
    expect(states.map(s => s.kind)).toEqual(['bypassed']);
    expect(offersTurnOn(states[0])).toBe(true);
  });

  it('offers Turn on for a document’s bypass without a pair', () => {
    const states = statusStates({
      ...facts,
      spec: specOf(PARSE),
      status: {
        state: 'error',
        error: { key: 'engine.errors.bypassNoPair', values: {}, node: 'n1' },
      },
    });
    // Alone: it doesn't run, so the web's speed notes don't hold
    expect(states.map(s => s.kind)).toEqual(['inputError']);
    expect(offersTurnOn(states[0])).toBe(true);
  });
});
