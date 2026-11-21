/**
 * Repeat on the page (task 123): which nodes can repeat, a selection, the mode as a document and
 * the engine read it, what the engine's graph gets, the sheet's changes, the strip's note and the
 * status icon's states.
 */
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import type { BmRepeatFacts } from '@shared/bitsmixer/client/types';
import { repeatReason, specOf } from '@/bitsmixer/engine/ops';
import { applyEdit, diffGraphs, projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { fromManifest, nodeFromDoc, nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import {
  iconState,
  offersRaise,
  offersRepeatOff,
  statusStates,
} from '@/bitsmixer/features/nodes/status/status-model';
import { maxProblem } from '@/bitsmixer/features/nodes/repeat-popover';
import {
  brokenRepeat,
  canRepeat,
  DEFAULT_REPEAT,
  noRepeatOf,
  passNote,
  readRepeat,
  repeatApply,
  repeating,
} from './repeat';
import { useSheetStore } from './sheet-store';
import type { BmSheet, BmUiNode, OpNode, RepeatMode } from './types';

const B64 = 'encode.base64.decode';
const QUERY = 'parse.record.query';
const PARSE = 'parse.json.parse';

const op = (id: string, opId: string, repeat?: Partial<RepeatMode>, bypass?: boolean): OpNode => ({
  id,
  x: 0,
  y: 0,
  kind: 'op',
  op: opId,
  params: {},
  ...(repeat ? { repeat: { ...DEFAULT_REPEAT, ...repeat } } : {}),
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

describe('which nodes can repeat', () => {
  it('the ops with a bypass pair: Base64 decode and Query, not Parse JSON nor a monitor', () => {
    expect(canRepeat(op('a', B64))).toBe(true);
    expect(canRepeat(op('a', QUERY))).toBe(true);
    expect(canRepeat(op('a', PARSE))).toBe(false);
    expect(canRepeat(monitor('m'))).toBe(false);
    expect(noRepeatOf(op('a', PARSE))).toEqual({ kind: 'types', from: 'bytes', to: 'record' });
    // A reason (its words are the bypass's, i18n's: not loaded here)
    expect(repeatReason(specOf(PARSE) as NonNullable<ReturnType<typeof specOf>>)).not.toBeNull();
    expect(repeatReason(specOf(B64) as NonNullable<ReturnType<typeof specOf>>)).toBeNull();
  });

  it('repeats only while not bypassed: bypass wins; a document’s repeat without a pair is broken', () => {
    expect(repeating(op('a', B64, {}))).toBe(true);
    expect(repeating(op('a', B64, {}, true))).toBe(false);
    expect(repeating(op('a', B64))).toBe(false);
    expect(brokenRepeat(op('a', PARSE, {}))).toBe(true);
    expect(brokenRepeat(op('a', B64, {}))).toBe(false);
  });

  it('a selection: the ones that can get it, the others counted; off takes it from all', () => {
    const nodes = [op('a', B64), op('b', QUERY, {}), op('c', PARSE), monitor('m')];
    expect(repeatApply(nodes, true)).toEqual({ ids: ['a', 'b'], skipped: 2 });
    expect(repeatApply([op('a', B64, {}), op('c', PARSE, {}), op('d', B64)], false)).toEqual({
      ids: ['a', 'c'],
      skipped: 0,
    });
  });
});

describe('the mode as a document has it', () => {
  it('fills in the defaults and checks each field', () => {
    expect(readRepeat({})).toEqual(DEFAULT_REPEAT);
    expect(readRepeat({ until: 'same', max: 10, text: true, pass: 3 })).toEqual({
      until: 'same',
      max: 10,
      text: true,
      pass: 3,
    });
    expect(readRepeat({ until: 'often', max: 0, text: 'yes', pass: 'first' })).toEqual(
      DEFAULT_REPEAT
    );
    expect(readRepeat({ max: 2.5, pass: -1 })).toEqual(DEFAULT_REPEAT);
    expect(readRepeat({ max: 2_000_000 })).toEqual(DEFAULT_REPEAT);
    for (const off of [undefined, null, true, 'fails', [1]])
      expect(readRepeat(off)).toBeUndefined();
  });

  it('writes every field back, and off is the field’s absence', () => {
    const doc = (extra: Record<string, unknown>) =>
      ({ id: 'n1', type: 'op', x: 0, y: 0, op: B64, opVersion: 2, params: {}, ...extra }) as never;
    const on = nodeFromDoc(doc({ repeat: { until: 'count', max: 3 } }));
    expect(on).toMatchObject({ kind: 'op', repeat: { until: 'count', max: 3, pass: 'last' } });
    expect(nodeToDoc(on)).toMatchObject({
      repeat: { until: 'count', max: 3, text: false, pass: 'last' },
    });
    const off = nodeFromDoc(doc({}));
    expect('repeat' in off).toBe(false);
    expect('repeat' in nodeToDoc(off)).toBe(false);
  });

  it('a document repeating Parse JSON opens with the node repeating, not refused', () => {
    const text = JSON.stringify({
      ...createManifest('doc-1'),
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Sheet 1',
          zoom: 1,
          pan: { x: 0, y: 0 },
          nodes: [{ id: 'n1', type: 'op', x: 0, y: 0, op: PARSE, params: {}, repeat: {} }],
          edges: [],
        },
      ],
    });
    const r = parseManifest(text);
    expect(r.success).toBe(true);
    if (!r.success) return;
    const node = fromManifest(r.manifest).sheets[0].nodes[0];
    expect(node).toMatchObject({ kind: 'op', op: PARSE, repeat: DEFAULT_REPEAT });
    expect(brokenRepeat(node)).toBe(true);
  });
});

describe("the engine's graph", () => {
  const sheet = (repeat?: Partial<RepeatMode>): BmSheet => ({
    nodes: [file('f'), op('b', B64, repeat), op('p', PARSE)],
    edges: [edge('f', 'out', 'b', 'in'), edge('b', 'out', 'p', 'in')],
  });

  it('sends the mode, every field; a document’s broken repeat goes as it is', () => {
    expect(projectGraph(sheet({ text: true })).nodes.b).toMatchObject({
      repeat: { until: 'fails', max: 64, text: true, pass: 'last' },
    });
    expect('repeat' in projectGraph(sheet()).nodes.b).toBe(false);
    const broken: BmSheet = { nodes: [file('f'), op('p', PARSE, {})], edges: [] };
    expect(projectGraph(broken).nodes.p).toMatchObject({ repeat: DEFAULT_REPEAT });
  });

  it('turning it on, changing the pass and taking it off are setRepeat edits, never a reload', () => {
    const off = projectGraph(sheet());
    const on = projectGraph(sheet({}));
    const back = projectGraph(sheet({ pass: 2 }));
    expect(diffGraphs(off, on)).toEqual([
      { setRepeat: { node: 'b', repeat: { until: 'fails', max: 64, text: false, pass: 'last' } } },
    ]);
    expect(diffGraphs(on, back)).toEqual([
      { setRepeat: { node: 'b', repeat: { until: 'fails', max: 64, text: false, pass: 2 } } },
    ]);
    expect(diffGraphs(back, off)).toEqual([{ setRepeat: { node: 'b', repeat: null } }]);
    for (const [a, b] of [
      [off, on],
      [on, back],
      [back, off],
    ]) {
      expect(diffGraphs(a, b).reduce(applyEdit, a)).toEqual(b);
    }
  });
});

describe('the sheet', () => {
  beforeEach(() => useSheetStore.getState().reset());

  it('sets repeat, changes one field, and takes it off; no change keeps the nodes as they were', () => {
    const store = useSheetStore.getState();
    const id = store.addNode({ kind: 'op', op: B64 }, { x: 0, y: 0 });
    let nodes = useSheetStore.getState().nodes;
    store.setRepeat([id], null);
    expect(useSheetStore.getState().nodes).toBe(nodes);
    store.setRepeat([id], {});
    expect((useSheetStore.getState().nodes[0] as OpNode).repeat).toEqual(DEFAULT_REPEAT);
    nodes = useSheetStore.getState().nodes;
    store.setRepeat([id], {});
    expect(useSheetStore.getState().nodes).toBe(nodes);
    store.setRepeat([id], { pass: 3 });
    store.setRepeat([id], { text: true });
    expect((useSheetStore.getState().nodes[0] as OpNode).repeat).toEqual({
      ...DEFAULT_REPEAT,
      pass: 3,
      text: true,
    });
    store.setRepeat([id], null);
    expect('repeat' in useSheetStore.getState().nodes[0]).toBe(false);
  });
});

describe('the result strip’s note', () => {
  const facts = (f: Partial<BmRepeatFacts>): BmRepeatFacts => ({ passes: 4, list: [], ...f });

  it('says the pass when it isn’t the last, and a pass past the last', () => {
    expect(passNote(facts({ last: 3, output: 3 }))).toBeNull();
    expect(passNote(facts({ last: 3, output: 2 }))).toEqual({ pass: 2, of: 3, past: false });
    expect(passNote(facts({ last: 3, output: 3, past: true }))).toEqual({
      pass: 3,
      of: 3,
      past: true,
    });
    // While it runs: no note
    expect(passNote(facts({}))).toBeNull();
    expect(passNote(undefined)).toBeNull();
  });
});

describe('the status icon', () => {
  const base = { nodeId: 'n1', host: 'desktop' as const, multiThreaded: true, spilledBytes: 0 };
  const done: BmRepeatFacts = {
    passes: 4,
    last: 3,
    output: 3,
    stop: 'fails',
    list: [
      { size: 80, head: '56' },
      { size: 60, head: '56' },
      { size: 43, head: '54' },
    ],
  };

  it('lists the passes, with no glyph of their own (the badge opens them)', () => {
    const states = statusStates({
      ...base,
      spec: specOf(B64),
      status: { state: 'done', repeat: done },
      repeats: true,
    });
    expect(states.map(s => s.kind)).toEqual(['repeat']);
    expect(iconState(states)).toBeNull();
  });

  it('reads the pass under way while it runs', () => {
    const states = statusStates({
      ...base,
      spec: specOf(B64),
      status: { state: 'running', repeat: { passes: 2, list: [] } },
      repeats: true,
    });
    expect(states[0]).toMatchObject({ kind: 'running', repeat: { passes: 2 } });
  });

  it('the pass limit is a limit error with Run with 10×', () => {
    const states = statusStates({
      ...base,
      spec: specOf(B64),
      status: {
        state: 'cut',
        cut: { limit: 'passes', value: '64' },
        repeat: { ...done, stop: 'max', last: 64, output: 64, passes: 64 },
      },
      repeats: true,
    });
    expect(states.map(s => s.kind)).toEqual(['limitError', 'repeat']);
    expect(offersRaise(states[0])).toBe(true);
    expect(iconState(states)?.kind).toBe('limitError');
  });

  it('offers Turn off for a document’s repeat without a pair', () => {
    const states = statusStates({
      ...base,
      spec: specOf(PARSE),
      status: {
        state: 'error',
        error: { key: 'engine.errors.repeatNoPair', values: {}, node: 'n1' },
      },
    });
    expect(states.map(s => s.kind)).toEqual(['inputError']);
    expect(offersRepeatOff(states[0])).toBe(true);
  });

  it('a node that doesn’t repeat shows no passes, whatever the status says', () => {
    const states = statusStates({
      ...base,
      spec: specOf(B64),
      status: { state: 'done', repeat: done },
    });
    expect(states).toEqual([]);
  });
});

describe('the popover’s Max', () => {
  it('takes a whole number from 1 to 1,000,000', () => {
    for (const ok of ['1', '64', '640', '1,000,000']) expect(maxProblem(ok, 'no')).toBeNull();
    for (const bad of ['0', '-3', '2.5', 'many', '', '1000001'])
      expect(maxProblem(bad, 'no')).toBe('no');
  });
});

// Task 123 fix 1: the size limit, kept in the mode; until it fails on an op that never fails
describe('the size limit and an op that never fails', () => {
  const base = { nodeId: 'n1', host: 'desktop' as const, multiThreaded: true, spilledBytes: 0 };

  it('reads and writes maxSize; a wrong one is the default', () => {
    expect(readRepeat({ maxSize: 1000 })).toEqual({ ...DEFAULT_REPEAT, maxSize: 1000 });
    expect(readRepeat({ maxSize: 0 })).toEqual(DEFAULT_REPEAT);
    expect(readRepeat({ maxSize: 'big' })).toEqual(DEFAULT_REPEAT);
  });

  it('the size limit is a limit error with Run with 10×', () => {
    const states = statusStates({
      ...base,
      spec: specOf('encode.base64.encode'),
      status: {
        state: 'cut',
        cut: { limit: 'passSize', value: '67108864' },
        repeat: { passes: 58, last: 57, output: 57, stop: 'size', list: [] },
      },
      repeats: true,
    });
    expect(states.map(s => s.kind)).toEqual(['limitError', 'repeat']);
    expect(offersRaise(states[0])).toBe(true);
  });

  it('a document’s until it fails on an encoder: its error, with Turn off', () => {
    const states = statusStates({
      ...base,
      spec: specOf('encode.base64.encode'),
      status: {
        state: 'error',
        error: { key: 'engine.errors.repeatNeverFails', values: {}, node: 'n1' },
      },
    });
    expect(states.map(s => s.kind)).toEqual(['inputError']);
    expect(offersRepeatOff(states[0])).toBe(true);
  });
});
