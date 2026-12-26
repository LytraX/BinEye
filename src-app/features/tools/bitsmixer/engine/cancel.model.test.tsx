/**
 * What the sheet says after Cancel, whatever is done next: Run, a parameter, a wire, a new op or view, the
 * same value twice, undo, redo, a view opened later. The page's own code runs on a model of the engine
 * (engine-model-test-utils.ts), with a reader for each hidden op as the views have. Once all has come, each
 * node and each reader has its value, or is cancelled with a Run on the sheet that brings it: none waits for
 * what nothing works for. Then every Run is used, and all of them have what their graph gives afresh.
 *
 * More of it: CANCEL_MODEL_SEQUENCES, from CANCEL_MODEL_FIRST.
 */
import { useEffect, useState } from 'react';
import { render } from '@testing-library/react';
import { useShallow } from 'zustand/react/shallow';
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { isCheckStripNode, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { isDiffPickNode } from '@shared/tools/bitsmixer/projection/diff';
import {
  entropyId,
  hiddenOwner,
  isHiddenNode,
  lineIndexId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { newRow } from '@/bitsmixer/features/check/operands';
import { useFailuresCount } from '@/bitsmixer/features/check/use-failures-count';
import { useEntropyBlocks } from '@/bitsmixer/features/entropy/use-entropy-data';
import { useHexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { useAutoEncoding } from '@/bitsmixer/features/text/use-auto-encoding';
import { useLineIndex } from '@/bitsmixer/features/text/use-line-index';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { engineScope, goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { ModelTransport, valueIn, type Route } from './engine-model-test-utils';
import { at, chain, op, openManifest, settled, wait, wire, xor } from './model-sheet-test-utils';
import { useRuntimeReport } from './report-runtime';
import { runtime } from './runtime';
import { scopeGraph } from './scope-graph';

const SEQUENCES = Number(process.env.CANCEL_MODEL_SEQUENCES ?? 15);
const FIRST = Number(process.env.CANCEL_MODEL_FIRST ?? 1);
const EVENTS = 14;
const MOST_SHOWN = 4;

const mockTransport = new ModelTransport(new Rng(0));
const mockClient = new BmClient(mockTransport);
// React takes its timers as it loads: they are the clock's of this test too
jest.mock('scheduler', () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  return jest.requireActual<object>('scheduler');
});
jest.mock('./engine-client', () => ({
  engineClient: () => Promise.resolve(mockClient),
  engineHost: () => 'desktop',
  webMultiThreaded: () => false,
  isEngineOffline: () => false,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'web', docId: 'test-doc' },
}));

/** Two rows from one input, an op after both, a chain after the first */
const manifest = {
  ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
  sheets: ['sheet-1', 'sheet-2'].map(id => ({
    ...{ id, displayName: id, zoom: 1, pan: at },
    nodes: [
      { id: 'in', type: 'input', ...at, source: 'text' },
      ...[xor('a0', '01'), xor('a1', '02'), xor('b0', '03'), xor('b1', '02')],
      op('h', 'hash.sha2.digest'),
      {
        ...{ id: 'ch', type: 'chain', ...at, chain: chain.id, hash: chain.hash },
        ...{ params: {}, forms: {} },
      },
    ],
    edges: [
      ...[wire('in.out', 'a0.in'), wire('a0.out', 'a1.in'), wire('a1.out', 'h.in')],
      ...[wire('in.out', 'b0.in'), wire('b0.out', 'b1.in'), wire('a0.out', 'ch.i1')],
    ],
  })),
  sources: [{ id: 'text', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' }],
  chains: [chain],
} as unknown as ManifestDoc;

const store = () => useSheetStore.getState();
const engine = () => useEngineStore.getState();
const out = (node: string) => ({ node, port: 'out' });
const xorsOf = () => store().nodes.flatMap(n => (n.kind === 'op' && n.id !== 'h' ? [n] : []));
/** The nodes whose strip says Cancelled, with Run */
const works = () =>
  store().nodes.filter(n => ['input', 'op', 'chain', 'chainInput', 'chainOutput'].includes(n.kind));
const diffs = () => store().nodes.filter(n => n.kind === 'monitor.diff');
const sourcesOf = (id: string) => store().edges.filter(e => e.to.node === id);

const VIEWS = ['text', 'entropy', 'check', 'diff', 'report'] as const;
type ViewKind = (typeof VIEWS)[number];

const PORTS: Record<ViewKind, readonly string[]> = {
  ...{ text: ['in'], entropy: ['in'], check: ['a', 'b'], diff: ['a', 'b'] },
  report: ['a', 'b'].map(reportPortId),
};

/** A new view on these nodes: a Check has a row for each, a Report a slot, a Diff both sides */
function addView(kind: ViewKind, from: readonly string[]): string {
  const id = store().addNode({ kind: `monitor.${kind}` }, at);
  const ports = PORTS[kind];
  if (kind === 'report') store().editReport(id, { text: '${a} ${b}' });
  ports.forEach((port, k) => store().connect(out(from[k % from.length]), { node: id, port }));
  if (kind === 'check')
    for (const letter of ports) store().addCheckRow(id, newRow([letter], { type: () => 'bytes' }));
  return id;
}

/** What each reader has: by its view's place, then what it reads */
const read = new Map<string, unknown>();
const text = (bytes: Uint8Array | undefined) => bytes && new TextDecoder().decode(bytes);

function useSays(name: string, says: unknown): void {
  useEffect(() => {
    read.set(name, says);
    return () => void read.delete(name);
  });
}

/** As a view reads its hidden op: once for each key, again when the read ended for an edit */
function Reader({ id, place }: { id: string; place: string }) {
  const key = useEngineStore(s => s.keys[id]);
  const [retry, setRetry] = useState(0);
  const [got, setGot] = useState<{ key: string; says: string | undefined } | null>(null);
  useEffect(() => {
    if (key === undefined) return;
    let gone = false;
    void runtime
      .ensureClient()
      .then(client => client.request(id, undefined, 0, 64).result)
      .then(
        w => !gone && setGot({ key, says: text(w.bytes) }),
        (e: unknown) => {
          if (gone) return;
          if (isRetryable(e)) setTimeout(() => !gone && setRetry(n => n + 1), 20);
          else if (e instanceof BmError) setGot({ key, says: `error ${e.key ?? e.code}` });
        }
      );
    return () => {
      gone = true;
    };
  }, [id, key, retry]);
  useSays(`${place}${id}`, got?.key === key ? got.says : undefined);
  return null;
}

const FEW_ROWS = { firstRow: 0, rows: 4 };

function TextView({ id, place }: { id: string; place: string }) {
  const source = useSheetStore(s => s.edges.find(e => e.to.node === id)?.from.node ?? null);
  const auto = useAutoEncoding(id, !!source);
  const hex = useHexWindows(source, FEW_ROWS);
  const size = hex.shownSize;
  const index = useLineIndex(
    id,
    !!source && auto.state !== 'pending',
    size !== null ? Math.ceil(size / 65536) : Number.MAX_SAFE_INTEGER,
    size !== null
  );
  useSays(`${place}${id} value`, text(hex.window(0)));
  useSays(`${place}${id} encoding`, auto.state === 'detected' ? auto.id : auto.state);
  useSays(`${place}${id} lines`, index.total);
  return null;
}

function EntropyView({ id, place }: { id: string; place: string }) {
  const key = useEngineStore(s => s.keys[entropyId(id)]);
  const blocks = useEntropyBlocks(id, key !== undefined, key);
  useSays(`${place}${id} measured`, !blocks.reading && blocks.whole !== null);
  return null;
}

function CheckView({ id, place }: { id: string; place: string }) {
  useSays(`${place}${id} failures`, useFailuresCount(id));
  return null;
}

function ReportView({ id, place }: { id: string; place: string }) {
  const { values } = useRuntimeReport(
    id,
    useSheetStore(s => s.loads)
  );
  const slots = [...values].map(([name, value]) => {
    if (value.kind === 'waiting') return [reportPortId(name), value.cancelled ? 'Cancelled' : ''];
    return [reportPortId(name), 'bytes' in value ? text(value.bytes) : value.kind];
  });
  useSays(`${place}${id} slots`, Object.fromEntries(slots));
  return null;
}

/** All the views of the sheet, and a reader for each hidden op */
function Views({ place }: { place: string }) {
  const nodes = useSheetStore(s => s.nodes);
  const hidden = useEngineStore(useShallow(s => Object.keys(s.keys).filter(isHiddenNode)));
  return (
    <>
      {hidden.map(id => (
        <Reader key={id} id={id} place={place} />
      ))}
      {nodes.map(({ id, kind }) => {
        if (kind === 'monitor.text') return <TextView key={id} id={id} place={place} />;
        if (kind === 'monitor.entropy') return <EntropyView key={id} id={id} place={place} />;
        if (kind === 'monitor.report') return <ReportView key={id} id={id} place={place} />;
        if (kind === 'monitor.check') return <CheckView key={id} id={id} place={place} />;
        return null;
      })}
    </>
  );
}

const SIDEBAR = 'in the sidebar: ';
let setBeside: (on: boolean) => void = () => undefined;
function App() {
  const [beside, set] = useState(false);
  setBeside = set;
  return (
    <>
      <Views place="" />
      {beside && <Views place={SIDEBAR} />}
    </>
  );
}

const events: Record<string, (rng: Rng) => string | null> = {
  cancel(rng) {
    const busy = [...works(), ...diffs()].filter(n => engine().status[n.id]?.state === 'running');
    const id = rng.pick(busy)?.id;
    if (!id) return null;
    runtime.cancel(id);
    return id;
  },
  run(rng) {
    const id = rng.pick(works().filter(n => engine().cancelled[n.id]))?.id;
    if (!id) return null;
    runtime.run(id);
    return id;
  },
  key(rng) {
    const id = rng.pick(xorsOf())?.id;
    if (!id) return null;
    const hex = rng.pick(['01', '02', '03', '04', '05', '06', '07']);
    store().setParam(id, 'key', { hex });
    return `${id} ${hex}`;
  },
  /** An op's twin: the same parameters on the same value */
  twin(rng) {
    const node = rng.pick(xorsOf());
    const from = node && sourcesOf(node.id)[0]?.from;
    if (!from) return null;
    const id = store().addNode({ kind: 'op', op: node.op }, at);
    for (const [param, value] of Object.entries(node.params)) store().setParam(id, param, value);
    store().connect(from, { node: id, port: 'in' });
    return `${id} of ${node.id}`;
  },
  op(rng) {
    const from = rng.pick(xorsOf())?.id;
    if (!from) return null;
    const id = store().addNode({ kind: 'op', op: 'hash.sha2.digest' }, at);
    store().connect(out(from), { node: id, port: 'in' });
    return `${id} on ${from}`;
  },
  view(rng) {
    const kind = rng.pick(VIEWS);
    const from = [rng.pick(xorsOf())?.id, rng.pick(xorsOf())?.id].filter(id => !!id);
    if (!from.length) return null;
    return `${kind} ${addView(kind, from)} on ${from.join(', ')}`;
  },
  wire(rng) {
    const edge = rng.pick(store().edges.filter(e => e.to.node !== 'ch'));
    const from = rng.pick(xorsOf())?.id;
    if (!edge || !from || from === edge.to.node) return null;
    return store().connect(out(from), edge.to) ? `${from} to ${edge.to.node}` : null;
  },
  remove(rng) {
    const id = rng.pick(store().nodes.filter(n => !/^(in|ch|a0)$|^chain/.test(n.id)))?.id;
    if (!id || useOpenChain.getState().levels.length) return null;
    store().removeNode(id);
    return id;
  },
  sidebar(rng) {
    const on = rng.int(3) > 0;
    setBeside(on);
    return on ? 'open' : 'closed';
  },
  undo: () => (applyHistory('undo') ? '' : null),
  redo: () => (applyHistory('redo') ? '' : null),
  inside() {
    if (!useOpenChain.getState().levels.length) return openInstance('ch') ? 'in' : null;
    goTo(0);
    return 'out';
  },
  tab() {
    const sheets = useSheetsStore.getState();
    const other = sheets.tabs.find(t => t.id !== sheets.activeId);
    if (other) sheets.select(other.id);
    return other?.id ?? null;
  },
};
const WEIGHTS = [
  ...([
    ['cancel', 16],
    ['key', 7],
    ['view', 5],
    ['run', 3],
    ['op', 3],
    ['twin', 3],
    ['wire', 3],
  ] as const),
  ...([
    ['undo', 3],
    ['redo', 2],
    ['sidebar', 2],
    ['remove', 1],
    ['inside', 1],
    ['tab', 0.3],
  ] as const),
];

/** Values that take their time, so there's something to cancel */
const SLOW: Route[] = [
  { delay: 0, beside: false, stall: 0, work: 200 },
  { delay: 4, beside: true, stall: 0, work: 400 },
  { delay: 20, beside: true, stall: 200, work: 300 },
];

/** The value of a node of the sheet shown, worked out afresh, and the nodes it takes */
function afresh(id: string, port?: string) {
  const { prefix } = engineScope();
  const through = new Set<string>();
  const value = valueIn(scopeGraph(engineScope()), prefix + id, port, path => {
    if (path.startsWith(prefix)) through.add(path.slice(prefix.length));
  });
  const says = !value ? undefined : 'error' in value ? `error ${value.error}` : value.bytes;
  return { says, through };
}

/** What waits for something that nothing works for, or shows another value, each a line */
function wrong(): string[] {
  const { results, status, runningSince, cancelled } = engine();
  const lines: string[] = [];
  if (!mockTransport.quiet) lines.push('messages without an end');
  if (runtime.working) lines.push('works on');
  const runs = new Set(works().flatMap(n => (cancelled[n.id] ? [n.id] : [])));
  /** Cancelled, and a Run on the sheet brings its value: its Diff's own, or one before it */
  const excused = (id: string, owner = id) => {
    if (!cancelled[id]) return false;
    const by = [...afresh(id).through].some(node => runs.has(node));
    const own = diffs().some(n => n.id === owner && cancelled[owner]);
    if (!by && !own) lines.push(`${id}: cancelled, without a Run`);
    return true;
  };
  const is = (name: string, has: unknown, wants: unknown) => {
    if (has !== wants) lines.push(`${name}: ${String(has)}, not ${String(wants)}`);
  };
  for (const { id } of works()) {
    if (status[id]?.state === 'running' || runningSince[id] !== undefined)
      lines.push(`${id}: runs for ever`);
    if (cancelled[id] || !(id in engine().keys)) continue;
    const { says } = afresh(id);
    if (!says?.startsWith('error')) is(`${id}'s row`, text(results[id]?.head), says);
  }
  for (const id of Object.keys(engine().keys).filter(isHiddenNode)) {
    if (excused(id, hiddenOwner(id))) continue;
    const { says } = afresh(id);
    if (!says || says.startsWith('error')) continue;
    if (isCheckStripNode(id) || isDiffPickNode(id))
      is(`${id}'s row`, text(results[id]?.head), says);
    for (const place of read.has(SIDEBAR + id) ? ['', SIDEBAR] : [''])
      is(place + id, read.get(place + id), says);
  }
  for (const [name, says] of read) {
    const [id, what] = name.replace(SIDEBAR, '').split(' ');
    const source = sourcesOf(id)[0]?.from.node;
    if (!what || !source) continue;
    if (what === 'failures') {
      const { says: count } = afresh(summaryId(id), 'failures');
      if (!cancelled[summaryId(id)] && count?.length === 1)
        is(name, says, String(count.charCodeAt(0)));
      continue;
    }
    if (what === 'slots') {
      for (const { from, to } of sourcesOf(id)) {
        const wants = afresh(from.node).says;
        const has = (says as Record<string, string | undefined>)[to.port];
        if ((has === 'Cancelled' && cancelled[from.node]) || wants?.startsWith('error')) continue;
        is(`${name} ${to.port}`, has, wants);
      }
      continue;
    }
    const value = afresh(source).says;
    if (cancelled[source] || value?.startsWith('error')) continue;
    if (what === 'measured') is(name, says, true);
    if (what === 'value') is(name, says, value);
    if (what === 'encoding') is(name, says, afresh(`${id}~autoDetect`, 'encoding').says);
    if (what === 'lines') {
      // Added to the graph once the encoding is known
      const counts = new TextEncoder().encode(afresh(lineIndexId(id)).says);
      is(name, says, counts.length ? new DataView(counts.buffer).getUint32(0, true) : 'counted');
    }
  }
  return lines;
}

beforeEach(() => {
  // Each change is drawn as it comes, not all at the end of an `act`
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  render(<App />);
  runtime.start();
});
afterAll(() => {
  jest.useRealTimers();
});

/** A sheet with a view of each kind on a0 and b1, and a0 cancelled while it works */
async function cancelledAtWork(): Promise<void> {
  mockTransport.rng = new Rng(1);
  mockTransport.route = { delay: 4, beside: true, stall: 0, work: 400, least: 100 };
  mockTransport.forget();
  openManifest(manifest);
  for (const kind of VIEWS) addView(kind, ['a0', 'b1']);
  for (let k = 0; k < 200 && engine().status.a0?.state !== 'running'; k++) await wait(1);
  runtime.cancel('a0');
  await settled(mockTransport);
  expect(mockTransport.hasMade('b1')).toBe(true);
  expect(mockTransport.hasMade('a0')).toBe(false);
}

it('starts no work of a cancelled node for a view, however it comes', async () => {
  await cancelledAtWork();
  for (const kind of VIEWS) addView(kind, ['a0', 'b1']);
  setBeside(true);
  await settled(mockTransport);
  setBeside(false);
  expect(wrong()).toEqual([]);
  expect(mockTransport.hasMade('a0')).toBe(false);
});

it('gives a view its value once the node has it, an op behind it staying cancelled', async () => {
  await cancelledAtWork();
  const id = store().addNode({ kind: 'op', op: 'hash.sha2.digest' }, at);
  store().connect(out('a0'), { node: id, port: 'in' });
  await settled(mockTransport);
  expect(wrong()).toEqual([]);
  expect(mockTransport.hasMade('a0')).toBe(true);
  expect(Object.keys(engine().cancelled).sort()).toEqual(['a1', 'ch', 'h']);
});

it('shows the run of a cancelled node that works for one behind it, and keeps its mark', async () => {
  await cancelledAtWork();
  const states = () => ['a0', 'a1', 'h'].map(id => engine().status[id]?.state);
  const marks = Object.keys(engine().cancelled).sort();
  const others = marks.filter(id => id !== 'h');
  runtime.run('h');
  await wait(60);
  expect(states()).toEqual(['running', 'running', 'running']);
  expect(Object.keys(engine().cancelled).sort()).toEqual(others);
  // Cancel of the one behind, then of the first: nothing works, and no late message says so
  for (const id of ['h', 'a0']) {
    runtime.cancel(id);
    expect(states()).toEqual(['cancelled', 'cancelled', 'cancelled']);
    await settled(mockTransport);
    expect(states()).toEqual(['cancelled', 'cancelled', 'cancelled']);
    expect(Object.keys(engine().cancelled).sort()).toEqual(marks);
    expect(mockTransport.hasMade('a0')).toBe(false);
    runtime.run('h');
    await wait(60);
  }
  await settled(mockTransport);
  expect(states()).toEqual(['done', 'done', 'done']);
  expect(wrong()).toEqual([]);
});

it('gives a Report in an open chain its values, the chain being cancelled outside', async () => {
  await cancelledAtWork();
  expect(engine().cancelled).toMatchObject({ a0: true, ch: true });
  expect(openInstance('ch')).toBe(true);
  addView('report', ['a0', 'a1']);
  const start = store().nodes.find(n => n.kind === 'chainInput');
  if (start) addView('report', [start.id]);
  await settled(mockTransport);
  expect(wrong()).toEqual([]);
});

it('leaves nothing waiting for what nothing works for', async () => {
  const failed: string[] = [];
  let cancels = 0;
  for (let seed = FIRST; seed < FIRST + SEQUENCES && failed.length < MOST_SHOWN; seed++) {
    const rng = new Rng(seed);
    mockTransport.rng = new Rng(seed * 7919);
    mockTransport.route = SLOW[seed % SLOW.length];
    mockTransport.forget();
    openManifest(manifest);
    const said = ['a0', 'b0', 'a1'].map(from => addView(rng.pick(VIEWS), [from, 'b1']));
    if (rng.int(4) === 0) await settled(mockTransport);
    for (let k = 0; k < EVENTS; k++) {
      const name = rng.weighted(WEIGHTS);
      const what = events[name](rng);
      flushHistory();
      const pause = rng.pick([1, 3, 10, 30, 100, 300]);
      if (what !== null) said.push(`${name} ${what}`.trim() + `, ${pause}`);
      if (what !== null && name === 'cancel') cancels++;
      await wait(pause);
    }
    await settled(mockTransport);
    const bad = wrong().map(line => `then ${line}`);
    // Every Run there is, one after the other, as a user presses them
    for (let k = 0; k < 40; k++) {
      const { cancelled } = engine();
      const next = works().find(n => cancelled[n.id]) ?? diffs().find(n => cancelled[n.id]);
      if (!next) break;
      runtime.run(next.id);
      await wait(rng.pick([0, 5, 50]));
    }
    await settled(mockTransport);
    const left = Object.keys(engine().cancelled);
    if (left.length) bad.push(`after every Run still cancelled: ${left.join(', ')}`);
    bad.push(...wrong().map(line => `after every Run ${line}`));
    if (bad.length)
      failed.push(`seed ${seed} (${said.join('; ')}):\n  ${bad.slice(0, 8).join('\n  ')}`);
  }
  expect(failed.join('\n')).toBe('');
  // Else there was nothing to see
  expect(cancels).toBeGreaterThanOrEqual(SEQUENCES);
}, 3_600_000);
