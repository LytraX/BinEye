/**
 * What the sheet shows after quick edits, undo and redo while the messages to and from the engine are late.
 * The page's own code runs, from the sheet's store and its history to the client, on a model of the engine
 * (engine-model-test-utils.ts). Once every message has come, each node has to show what its graph gives when
 * it's worked out afresh: no value of another key, none that's waited for, no error of a node that is there.
 * On the way there a row may be empty or old, but what it shows as a key's value is that key's.
 *
 * More of it: LATE_MODEL_SEQUENCES, from LATE_MODEL_FIRST.
 */
import { useEffect, useState } from 'react';
import { cleanup, render } from '@testing-library/react';
import '@i18n';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { useHexWindows, type HexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { useNodeStates } from '@/bitsmixer/features/nodes/status/use-node-states';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { engineScope, goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  BAD_KEY,
  ModelTransport,
  NO_INPUT,
  valueIn,
  WEAK_KEY,
  type Route,
} from './engine-model-test-utils';
import { runtime } from './runtime';
import { scopeGraph } from './scope-graph';

const SEQUENCES = Number(process.env.LATE_MODEL_SEQUENCES ?? 150);
const FIRST = Number(process.env.LATE_MODEL_FIRST ?? 1);
const EVENTS = 12;
const MOST_SHOWN = Number(process.env.LATE_MODEL_SHOWN ?? 5);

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

const at = { x: 0, y: 0 };
const wire = (from: string, to: string) => {
  const end = (text: string) => ({ node: text.split('.')[0], port: text.split('.')[1] });
  return { from: end(from), to: end(to) };
};
const op = (id: string, name: string, params: Record<string, BmParam> = {}) => ({
  ...{ id, type: 'op', ...at, op: name, opVersion: 1, params, forms: {} },
});
const xor = (id: string, key: string) => op(id, 'bits.logic.xor', { key: { hex: key } });

const chain = (() => {
  const doc = {
    id: `ch-${'a'.repeat(32)}`,
    hash: '',
    defVersion: 1,
    history: [],
    card: { name: 'Chain', description: '', aliases: [], category: 'chain', colour: null },
    inputs: [{ port: 'i1', node: 'ci' }],
    outputs: [{ port: 'o1', node: 'co' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          type: 'chainInput',
          id: 'ci',
          port: 'i1',
          valueType: 'bytes',
          order: 0,
          name: 'i',
          ...at,
        },
        xor('a0', '01'),
        xor('a1', '02'),
        {
          type: 'chainOutput',
          id: 'co',
          port: 'o1',
          valueType: 'bytes',
          order: 1,
          name: 'o',
          ...at,
        },
      ],
      edges: [wire('ci.out', 'a0.in'), wire('a0.out', 'a1.in'), wire('a1.out', 'co.in')],
    },
    sources: [],
    view: { zoom: 1, pan: at },
  } as unknown as ChainDoc;
  doc.hash = hashChain(doc);
  return doc;
})();

/** Two equal rows: three XORs, then a digest; a DES; a chain */
const sheet = (id: string, key: string) => ({
  ...{ id, displayName: id, zoom: 1, pan: at },
  nodes: [
    { id: 'in', type: 'input', ...at, source: 'text' },
    ...['a', 'b'].flatMap(row => [
      ...[0, 1, 2].map(k => xor(`${row}${k}`, key)),
      op(`${row}h`, 'hash.sha2.digest'),
    ]),
    op('des', 'cipher.des.encrypt', { key: { hex: key } }),
    {
      ...{ id: 'ch', type: 'chain', ...at, chain: chain.id, hash: chain.hash },
      ...{ params: {}, forms: {} },
    },
  ],
  edges: [
    ...['a', 'b'].flatMap(row => [
      wire('in.out', `${row}0.in`),
      wire(`${row}0.out`, `${row}1.in`),
      wire(`${row}1.out`, `${row}2.in`),
      wire(`${row}2.out`, `${row}h.in`),
    ]),
    wire('in.out', 'des.in'),
    wire('a0.out', 'ch.i1'),
  ],
});

/** Documents with the same node ids and other keys */
const manifest = (key: string) =>
  ({
    ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
    sheets: [sheet('sheet-1', key), sheet('sheet-2', '33')],
    sources: [
      { id: 'text', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
    ],
    chains: [chain],
  }) as unknown as ManifestDoc;

function open(key: string): void {
  const doc = manifest(key);
  const read = fromManifest(doc);
  useSourceStore.setState({ sources: {} });
  useSourceStore.getState().put('text', {
    ref: doc.sources[0],
    state: 'ready',
    value: { text: 'x' },
    size: 1,
  });
  useChainsStore.getState().loadRead(chainsOf(doc.chains));
  useSheetsStore.getState().loadAll(read.sheets, 'sheet-1');
  resetHistory();
}

const VIEWED = ['a0', 'a1', 'a2', 'ah', 'b2', 'des', 'ch'];
const shown: Record<
  string,
  { hex: HexWindows; weak: number | undefined; once: string | undefined }
> = {};
const BESIDE = ' in the sidebar';
const FEW_ROWS = { firstRow: 0, rows: 4 };

/** As a note that asks once for each value and leaves it at that when the read ends without one */
function useOnce(id: string, on: boolean): string | undefined {
  const key = useEngineStore(s => (on ? s.keys[id] : undefined));
  const [got, setGot] = useState<{ key: string; says: string } | null>(null);
  useEffect(() => {
    if (key === undefined) return;
    let gone = false;
    void runtime
      .ensureClient()
      .then(client => client.request(id, undefined, 0, 64).result)
      .then(
        w => !gone && setGot({ key, says: text(w.bytes) ?? '' }),
        (e: unknown) => {
          if (!gone && e instanceof BmError && e.key) setGot({ key, says: errorOf(e.key) });
        }
      );
    return () => {
      gone = true;
    };
  }, [id, key]);
  return got && got.key === key ? got.says : undefined;
}

/** `beside`: a second view of the node, as the monitor sidebar's, which shares its reads */
function View({ id, beside = '' }: { id: string; beside?: string }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id));
  const hex = useHexWindows(node ? id : null, FEW_ROWS);
  const { states } = useNodeStates(id, node?.kind === 'op' ? specOf(node.op) : undefined);
  const once = useOnce(id, !!node);
  shown[id + beside] = { hex, once, weak: states.find(s => s.kind === 'weakKey')?.weak };
  return null;
}

const text = (bytes: Uint8Array | undefined) => bytes && new TextDecoder().decode(bytes);
const errorOf = (key: string) => `error ${key.split('.').pop()}`;

/** What the rows ever showed as the value of a key, and those that showed two things as one */
const valueOf = new Map<string, string>();
const mixed: string[] = [];
function watchRows(): void {
  useEngineStore.subscribe((state, before) => {
    if (state.results === before.results) return;
    for (const [id, row] of Object.entries(state.results)) {
      if (row === before.results[id] || row.key === undefined || row.state === 'cancelled')
        continue;
      const says = row.error ? errorOf(row.error.key) : (text(row.head) ?? '');
      const first = valueOf.get(row.key) ?? says;
      valueOf.set(row.key, first);
      if (first !== says) mixed.push(`${id}: ${first} and ${says} for one key`);
    }
  });
}

const KEYS = ['01', '02', '05', BAD_KEY, WEAK_KEY];
const store = () => useSheetStore.getState();
const ops = () => store().nodes.flatMap(n => (n.kind === 'op' && n.id !== 'ah' ? [n] : []));

const events: Record<string, (rng: Rng) => string | null> = {
  key(rng) {
    const node = rng.pick(ops().filter(n => !n.id.endsWith('h')));
    if (!node) return null;
    const hex = rng.pick(KEYS);
    store().setParam(node.id, 'key', { hex });
    return `${node.id} ${hex}`;
  },
  remove(rng) {
    const id = rng.pick(store().nodes.filter(n => /^[ab]|^des$/.test(n.id)))?.id;
    if (!id || useOpenChain.getState().levels.length) return null;
    store().removeNode(id);
    return id;
  },
  undo: () => (applyHistory('undo') ? '' : null),
  redo: () => (applyHistory('redo') ? '' : null),
  bypass(rng) {
    const node = rng.pick(ops().filter(n => n.op === 'bits.logic.xor'));
    if (!node) return null;
    store().setBypass([node.id], !node.bypass);
    return node.id;
  },
  tab() {
    const sheets = useSheetsStore.getState();
    const other = sheets.tabs.find(t => t.id !== sheets.activeId);
    if (!other) return null;
    sheets.select(other.id);
    return other.id;
  },
  inside() {
    if (!useOpenChain.getState().levels.length) return openInstance('ch') ? 'in' : null;
    goTo(0);
    return 'out';
  },
  document(rng) {
    const key = rng.pick(KEYS);
    open(key);
    return key;
  },
};
const WEIGHTS = [
  ...([
    ['key', 10],
    ['undo', 9],
    ['redo', 6],
    ['remove', 4],
    ['bypass', 2],
  ] as const),
  ...([
    ['inside', 1],
    ['tab', 1],
    ['document', 1],
  ] as const),
] as const;

const ROUTES: Route[] = [
  { delay: 0, beside: false, stall: 0, work: 0 },
  { delay: 4, beside: false, stall: 0, work: 8 },
  { delay: 4, beside: true, stall: 0, work: 8 },
  { delay: 40, beside: false, stall: 400, work: 60 },
  { delay: 40, beside: true, stall: 400, work: 60 },
];

/** The clock goes on a millisecond at a time, and all that a timer leads to is done before the next */
async function wait(ms: number): Promise<void> {
  for (let k = 0; k < ms; k++) {
    jest.advanceTimersByTime(1);
    for (let turn = 0; turn < 30; turn++) await Promise.resolve();
  }
}

/** Long after the last message: what asks again by itself has done it too */
async function settled(): Promise<void> {
  for (let quiet = 0, k = 0; quiet < 3 && k < 400; k++) {
    await wait(50);
    quiet = mockTransport.quiet && !runtime.working ? quiet + 1 : 0;
  }
  await wait(1200);
}

/** What is wrong on the sheet, each a line */
function wrong(): string[] {
  const { prefix } = engineScope();
  const graph = scopeGraph(engineScope());
  const { results, status, runningSince } = useEngineStore.getState();
  const out: string[] = [];
  if (!mockTransport.quiet) out.push('messages without an end');
  if (runtime.working) out.push('works on');
  for (const { id, kind } of store().nodes) {
    if (kind === 'chainInput' || kind === 'chainOutput') continue;
    const fresh = valueIn(graph, prefix + id);
    if (!fresh) {
      out.push(`${id}: not in the graph`);
      continue;
    }
    // A node that nothing comes to shows no value and no error
    const value = 'error' in fresh ? `error ${fresh.error}` : fresh.bytes;
    const expected = value === `error ${NO_INPUT}` ? undefined : value;
    const row = results[id];
    const strip = row?.error ? errorOf(row.error.key) : text(row?.head);
    if (strip !== expected) out.push(`${id}: its row ${strip}, not ${expected}`);
    if (status[id]?.state === 'running' || runningSince[id] !== undefined)
      out.push(`${id}: runs for ever`);
    for (const place of [id, id + BESIDE]) {
      const view = shown[place];
      if (!view) continue;
      const hex = view.hex.error ? errorOf(view.hex.error.key) : text(view.hex.window(0));
      if (hex !== expected) out.push(`${place}: its Hex view ${hex}, not ${expected}`);
      if (view.once !== value) out.push(`${place}: its note ${view.once}, not ${value}`);
    }
    if (id !== 'des') continue;
    const node = store().nodes.find(n => n.id === id);
    const key = node?.kind === 'op' ? (node.params.key as { hex: string }).hex : '';
    const weak = key === WEAK_KEY && !('error' in fresh) ? 1 : undefined;
    if (shown.des.weak !== weak) out.push(`${id}: weak key ${shown.des.weak}, not ${weak}`);
  }
  return out;
}

beforeAll(() => {
  // Each change is drawn as it comes, not all at the end of an `act`
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  render(
    <>
      {VIEWED.map(id => (
        <View key={id} id={id} />
      ))}
      <View id="a2" beside={BESIDE} />
    </>
  );
  watchRows();
  runtime.start();
});
afterAll(() => {
  cleanup();
  jest.useRealTimers();
});

it('shows what its graph gives once all has come', async () => {
  const failed: string[] = [];
  let sequences = 0;
  for (let seed = FIRST; seed < FIRST + SEQUENCES && failed.length < MOST_SHOWN; seed++) {
    sequences++;
    const rng = new Rng(seed);
    mockTransport.rng = new Rng(seed * 7919);
    mockTransport.route = ROUTES[seed % ROUTES.length];
    open('01');
    if (rng.int(4)) await settled();
    const said: string[] = [];
    for (let k = 0; k < EVENTS; k++) {
      const name = rng.weighted(WEIGHTS);
      const what = events[name](rng);
      flushHistory();
      const pause = rng.pick([0, 0, 1, 3, 10, 30, 100, 300]);
      if (what !== null) said.push(`${name} ${what}`.trim() + `, ${pause}`);
      if (pause) await wait(pause);
    }
    await settled();
    const bad = [...mixed.splice(0), ...wrong()];
    if (bad.length)
      failed.push(`seed ${seed} (${said.join('; ')}):\n  ${bad.slice(0, 6).join('\n  ')}`);
  }
  expect(failed.join('\n')).toBe('');
  expect(sequences).toBe(SEQUENCES);
}, 3_600_000);
