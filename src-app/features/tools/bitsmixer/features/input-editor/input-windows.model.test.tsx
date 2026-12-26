/**
 * A large Input (read in windows), and one that grows or is cut across the size for that, whose
 * value changes in every way it can while windows are on their way: what the field shows is the value's bytes at that place, or nothing yet, and never
 * another value's (UI.md, "The value the editor holds"). The page's own parts run here (the
 * engine's runtime, its sync, the shared reads, the windows, the editor's bytes); only the engine
 * is a model. It takes commands in order and late, and its answers come late too, each with the
 * bytes the node had when the engine read them.
 */
import { useEffect, useLayoutEffect } from 'react';
import { act, render } from '@testing-library/react';
import '@i18n';
import type { BmEdit, BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { patchOfRef, refWithPatch, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { applyEdits } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import {
  applyHistory,
  flushHistory,
  resetHistory,
  rewriteHistorySource,
} from '@/bitsmixer/stores/history';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import {
  deleteForward,
  INITIAL_EDIT,
  selection,
  typeBytes,
  typeNibble,
  type EditState,
} from './hex-edit-model';
import { applyPatch, type PatchPiece } from './patched-bytes';
import { COMMIT_DELAY_MS, useInputBytes, type InputBytes } from './use-input-bytes';

/** What each entry (by its container and name) and each picked file holds */
const mockHeld = new Map<string, Uint8Array>();
const entryKey = (doc: string, name: string) => `${doc}|${name}`;
function mockBytesOf(value: BmInputValue): Uint8Array {
  const v = value as { file?: string; entry?: { doc: string; name: string }; patch?: PatchPiece[] };
  const base = mockHeld.get(v.entry ? entryKey(v.entry.doc, v.entry.name) : (v.file ?? ''));
  if (!base) throw new Error('nothing held for ' + JSON.stringify(value).slice(0, 200));
  return v.patch?.length ? applyPatch(base, v.patch) : base;
}

let random = new Rng(1);
const upTo = (n: number) => random.int(n);
/** The longest a command or an answer is on its way */
const LATE_MS = 60;

/** The engine: its graph, its commands in the order they were sent */
const mockEngine = {
  graph: { nodes: {}, wires: [] } as BmGraph,
  arrives: 0,
  answers: 0,
  generation: 0,
  /** When what's sent now arrives: after all that was sent before it */
  post(): number {
    const now = Date.now();
    this.arrives = Math.max(this.arrives, now + upTo(LATE_MS));
    return this.arrives - now;
  },
  command(run: () => void): Promise<number> {
    return new Promise(done =>
      setTimeout(() => {
        run();
        const generation = ++this.generation;
        setTimeout(() => done(generation), upTo(LATE_MS));
      }, this.post())
    );
  },
};
const inputOf = (node: string) => {
  const n = mockEngine.graph.nodes[node];
  return n?.type === 'input' ? n.value : null;
};
const mockClient = {
  on: () => () => undefined,
  checkpoint: () => undefined,
  get generation() {
    return mockEngine.generation;
  },
  load: (graph: BmGraph) => mockEngine.command(() => (mockEngine.graph = graph)),
  edit: (edit: BmEdit) =>
    mockEngine.command(() => (mockEngine.graph = applyEdits(mockEngine.graph, [edit]))),
  editAll: (edits: BmEdit[]) =>
    mockEngine.command(() => (mockEngine.graph = applyEdits(mockEngine.graph, edits))),
  status: () => Promise.resolve({ generation: mockEngine.generation, nodes: {} }),
  stats: () => Promise.resolve({}),
  request: (node: string, _port: unknown, at: number, length: number) => {
    let cancelled = false;
    const result = new Promise((done, fail) => {
      setTimeout(() => {
        const value = inputOf(node);
        if (!value) return fail(new BmError('stale', 'no node'));
        const bytes = mockBytesOf(value);
        setTimeout(() => {
          if (cancelled) return fail(new BmError('cancelled', 'cancelled'));
          // The engine says so where it learns of a new value before it answers; an answer on its
          // way already comes as it is
          if (inputOf(node) !== value && random.next() < 0.4)
            return fail(new BmError('stale', 'stale'));
          mockEngine.answers++;
          done({ bytes: bytes.slice(at, at + length), size: bytes.length, state: 'done' });
        }, upTo(LATE_MS));
      }, mockEngine.post());
    });
    result.catch(() => undefined);
    return { id: 0, result, cancel: () => (cancelled = true) };
  },
} as unknown as BmClient;

jest.mock('@/bitsmixer/engine/engine-client', () => ({
  engineClient: () => Promise.resolve(mockClient),
  isEngineOffline: () => false,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'web', docId: 'doc', forget: () => undefined },
}));

const NODE = 'n1';
const ROWS = 12;
const MIB = 1024 * 1024;

/** The value the Input has, with the edits not committed yet: what the field may show */
let truth: Uint8Array = new Uint8Array(0);
let firstRow = 0;
let field: InputBytes | null = null;
/** What the last drawing showed: the first byte, and which of them were there */
let drawn: { from: number; known: number; of: number } = { from: 0, known: 0, of: 0 };
let doing = '';
/** What was done lately, for a failure's message */
let trail: string[] = [];
const reached = new Map<string, number>();

function look(value: InputBytes) {
  const { bytes } = value;
  if (!bytes) {
    drawn = { from: 0, known: 0, of: 1 };
    return;
  }
  const from = firstRow * 16;
  const got = bytes.read(from, from + ROWS * 16);
  let known = 0;
  for (let i = 0; i < got.bytes.length; i++) {
    if (!got.known[i]) continue;
    known++;
    if (got.bytes[i] !== truth[from + i])
      throw new Error(
        `byte ${from + i} is shown as ${got.bytes[i]}, the value has ${truth[from + i]}; ${trail.slice(-8).join(' > ')}`
      );
  }
  if (bytes.length !== truth.length)
    throw new Error(
      `${bytes.length} bytes, the value has ${truth.length}; ${trail.slice(-8).join(' > ')}`
    );
  drawn = { from, known, of: got.bytes.length };
}

function Bytes({ source }: { source: string }) {
  const value = useInputBytes(NODE, source, { mode: 'hex' } as never);
  const { setView } = value;
  const first = firstRow;
  useEffect(() => setView(first, ROWS, 16), [setView, first]);
  useLayoutEffect(() => {
    field = value;
    look(value);
  });
  return null;
}
/** As the Input's node makes its field: afresh for another source or another sheet */
function Field({ at }: { at: number }) {
  const source = useSheetStore(
    s => (s.nodes.find(n => n.id === NODE) as { source?: string } | undefined)?.source
  );
  const loads = useSheetStore(s => s.loads);
  return source ? <Bytes key={`${source}:${loads}:${at}`} source={source} /> : null;
}

let serial = 0;
/** Mostly past 1 MiB, else around it (up to 1 MiB is edited in memory), or as long as the one before */
function someSize(): number {
  const sizes = [MIB - 40, MIB - 1, MIB, MIB + 1, MIB + 17, truth.length || MIB + 5];
  return random.next() < 0.4 ? sizes[upTo(sizes.length)] : MIB + 1 + upTo(200_000);
}
function someBytes(length = someSize()): Uint8Array {
  const out = new Uint8Array(length);
  const seed = ++serial * 37;
  for (let i = 0; i < out.length; i++) out[i] = (i * 5 + (i >> 8) * 11 + seed) & 0xff;
  return out;
}

const sourceNow = () =>
  (useSheetStore.getState().nodes.find(n => n.id === NODE) as { source: string }).source;
const runtimeNow = () => useSourceStore.getState().sources[sourceNow()];
const entryOf = (ref: SourceDoc) => (ref as unknown as { entry: string }).entry;

/** The bytes the document would save: the reference's entry with its patch */
function saved(): Uint8Array {
  const { ref } = runtimeNow();
  const base = mockHeld.get('saved|' + entryOf(ref));
  if (!base) throw new Error('no entry ' + entryOf(ref));
  return applyPatch(base, patchOfRef(ref));
}

function embedded(id: string, entry: string, bytes: Uint8Array, value: BmInputValue) {
  mockHeld.set('saved|' + entry, bytes);
  return {
    ref: {
      id,
      ...{ kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex' },
      ...{ size: bytes.length, entry, masking: null },
    } as unknown as SourceDoc,
    state: 'ready',
    value,
    size: bytes.length,
  } as SourceRuntime;
}

let doc = 'work-0';
/** An entry as the engine reads it from the document's container */
function entryIn(name: string, bytes: Uint8Array): BmInputValue {
  mockHeld.set(entryKey(doc, name), bytes);
  return { entry: { doc, name, mask: null } };
}

function commitNow() {
  act(() => flushInputs());
  expect({ trail: trail.slice(-8), saved: same(saved(), truth) }).toEqual({
    trail: trail.slice(-8),
    saved: true,
  });
}
function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

/** A document with one Input: its ids and its entries' names are those of every other version */
function openDocument(bytes = someBytes()) {
  doc = `work-${++serial}`;
  truth = bytes;
  act(() => {
    useSourceStore.getState().replaceAll({
      s1: embedded('s1', 'sources/s1/1.bin', bytes, entryIn('sources/s1/1.bin', bytes)),
    });
    useSheetsStore.getState().loadAll(
      [
        {
          id: 'sheet-1',
          displayName: 'One',
          nodes: [{ id: NODE, kind: 'input', x: 0, y: 0, source: 's1' }],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          hideSpeedNotes: false,
          frames: {},
        },
        {
          id: 'sheet-2',
          displayName: 'Two',
          nodes: [],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          hideSpeedNotes: false,
          frames: {},
        },
      ] as never,
      'sheet-1'
    );
  });
  resetHistory();
}

let place = 0;
/** The digits typed: the editing state after the last, and the high one that waits for its low one */
let typing: { s: EditState; waits?: number; truth: Uint8Array; mount: string } | null = null;
/** Which drawing of the field it is: another source, sheet or place makes a new one */
const mount = () => `${sourceNow()}:${useSheetStore.getState().loads}:${place}`;

/**
 * A digit changes half of the byte that is there. Over one that isn't shown yet the first of two
 * waits for the second, and one alone changes nothing
 */
function typeDigit(b: NonNullable<InputBytes['bytes']>) {
  const { s, waits } = typing as NonNullable<typeof typing>;
  const { caret, nibble } = s;
  if (caret >= truth.length) return;
  const d = upTo(16);
  const there = b.isKnown(caret, caret + 1);
  let next = s;
  act(() => {
    const before = b.version;
    next = typeNibble(s, b, d);
    if (there || waits !== undefined) {
      truth = truth.slice();
      const high = waits !== undefined ? waits << 4 : truth[caret] & 0xf0;
      truth[caret] = nibble ? high | d : (d << 4) | (truth[caret] & 0x0f);
    }
    if (b.version !== before) field?.edited();
  });
  typing = { s: next, truth, mount: mount(), ...(!there && !nibble && { waits: d }) };
}

const ACTIONS: Record<string, (redraw: () => void) => void> = {
  'load a file': () => {
    const bytes = someBytes();
    const file = `file-${++serial}`;
    mockHeld.set(file, bytes);
    truth = bytes;
    act(() => {
      const sources = useSourceStore.getState();
      const id = sources.newId();
      sources.put(id, embedded(id, `sources/${id}/1.bin`, bytes, { file }));
      useSheetStore.getState().setSource(NODE, id);
    });
    flushHistory();
  },
  'the source updated from its file': () => {
    commitNow();
    const bytes = someBytes();
    const file = `file-${++serial}`;
    mockHeld.set(file, bytes);
    truth = bytes;
    act(() => {
      const id = sourceNow();
      useSourceStore
        .getState()
        .put(id, embedded(id, `sources/${id}/${serial}.bin`, bytes, { file }));
    });
    flushHistory();
  },
  'the document writes': () => {
    // A fold, or a loaded file's entry: the same bytes under a new reference
    act(() => flushInputs());
    const s = runtimeNow();
    const patch = patchOfRef(s.ref);
    let next: SourceRuntime;
    if ('file' in (s.value ?? {})) {
      const base = mockHeld.get('saved|' + entryOf(s.ref)) as Uint8Array;
      next = {
        ...s,
        ref: { ...s.ref, content: 'h' + ++serial } as SourceDoc,
        value: valueWithPatch(entryIn(entryOf(s.ref), base), patch),
      };
    } else if (patch.length) {
      const bytes = saved();
      const entry = `sources/${sourceNow()}/${++serial}.bin`;
      mockHeld.set('saved|' + entry, bytes);
      next = {
        ...s,
        ref: refWithPatch({ ...s.ref, entry } as unknown as SourceDoc, [], bytes.length),
        value: entryIn(entry, bytes),
      };
    } else return;
    rewriteHistorySource(s.ref, next);
    act(() => useSourceStore.getState().put(sourceNow(), next));
  },
  'a Save moves the entries': () => {
    act(() => flushInputs());
    const from = doc;
    doc = `work-${++serial}`;
    act(() => {
      for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
        const e = (s.value as { entry?: { doc: string; name: string } } | null)?.entry;
        if (!e) continue;
        const bytes = mockHeld.get(entryKey(e.doc, e.name)) ?? mockHeld.get(entryKey(from, e.name));
        if (bytes) mockHeld.set(entryKey(doc, e.name), bytes);
        useSourceStore.getState().patch(id, {
          value: { ...s.value, entry: { ...e, doc } } as BmInputValue,
        });
      }
    });
  },
  'an agent changes bytes': () => {
    commitNow();
    const s = runtimeNow();
    const base = mockHeld.get('saved|' + entryOf(s.ref)) as Uint8Array;
    const at = Math.min(upTo(ROWS * 16) + firstRow * 16, base.length - 8);
    const patch: PatchPiece[] = [{ at, delete: upTo(3), hex: ['', 'aa', 'aabbcc'][upTo(3)] }];
    if (!patch[0].delete && !patch[0].hex) return;
    truth = applyPatch(base, patch);
    act(() =>
      useSourceStore.getState().put(sourceNow(), {
        ...s,
        ref: refWithPatch(s.ref, patch, truth.length),
        value: s.value && valueWithPatch(s.value, patch),
        size: truth.length,
      })
    );
    flushHistory();
  },
  undo: () => step('undo'),
  redo: () => step('redo'),
  'another document': () => {
    act(() => flushInputs());
    openDocument();
  },
  'another sheet and back': () => {
    act(() => useSheetsStore.getState().select('sheet-2'));
    act(() => useSheetsStore.getState().select('sheet-1'));
  },
  'edited in the other place': redraw => {
    act(() => flushInputs());
    place++;
    redraw();
  },
  'a byte typed': () => {
    const b = field?.bytes;
    if (!b) return;
    const caret = firstRow * 16 + upTo(ROWS * 16);
    if (caret >= b.length) return;
    typing = { s: { ...INITIAL_EDIT, caret, nibble: upTo(2) as 0 | 1 }, truth, mount: mount() };
    typeDigit(b);
    if (upTo(2)) typeDigit(b);
  },
  'the next digit': () => {
    // Whatever came between the two that left the value and the field as they were
    if (field?.bytes && typing?.truth === truth && typing.mount === mount()) typeDigit(field.bytes);
  },
  'bytes of the value before typed': () => {
    // Bytes typed over a place are the value's from then on, whatever was shown there
    const b = field?.bytes;
    if (!b) return;
    const at = firstRow * 16 + upTo(ROWS * 16 - 8);
    const typed = Uint8Array.from({ length: 4 }, (_, i) => old[at + i] ?? 0);
    act(() => {
      typeBytes({ ...INITIAL_EDIT, caret: at, column: 'text' }, b, typed);
      truth = truth.slice();
      truth.set(typed, at);
      field?.edited();
    });
  },
  'bytes put in': () => {
    const b = field?.bytes;
    if (!b) return;
    const at = firstRow * 16 + upTo(ROWS * 16 - 8);
    const n = upTo(4);
    const typed = Uint8Array.from({ length: 1 + upTo(40) }, () => upTo(256));
    act(() => {
      const s = { ...INITIAL_EDIT, caret: at + n, anchor: at, insert: true };
      expect(selection(s)).toEqual(n ? { start: at, end: at + n } : null);
      typeBytes(s, b, typed);
      const next = new Uint8Array(truth.length - n + typed.length);
      next.set(truth.subarray(0, at));
      next.set(typed, at);
      next.set(truth.subarray(at + n), at + typed.length);
      truth = next;
      field?.edited();
    });
  },
  'bytes cut': () => {
    const b = field?.bytes;
    if (!b) return;
    const at = firstRow * 16 + upTo(ROWS * 16 - 8);
    const n = Math.min(1 + upTo(30), b.length - at);
    act(() => {
      deleteForward({ ...INITIAL_EDIT, caret: at + n, anchor: at }, b);
      const next = new Uint8Array(truth.length - n);
      next.set(truth.subarray(0, at));
      next.set(truth.subarray(at + n), at);
      truth = next;
      field?.edited();
    });
  },
  'loaded twice': redraw => {
    ACTIONS['load a file'](redraw);
    ACTIONS['load a file'](redraw);
  },
  scroll: redraw => {
    const last = Math.floor(truth.length / 16) - ROWS;
    firstRow = [0, 3, 4096 - 5, 4096 * 2, last, upTo(last)][upTo(6)];
    redraw();
  },
};
let old: Uint8Array = new Uint8Array(MIB * 2);

function step(direction: 'undo' | 'redo') {
  commitNow();
  flushHistory();
  act(() => {
    applyHistory(direction);
    // The document gives the restored entries the container that is open now
    for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
      const e = (s.value as { entry?: { doc: string; name: string } } | null)?.entry;
      const bytes = mockHeld.get('saved|' + entryOf(s.ref));
      if (!e || !bytes) continue;
      const value = valueWithPatch(entryIn(e.name, bytes), patchOfRef(s.ref));
      if (JSON.stringify(value) !== JSON.stringify(s.value))
        useSourceStore.getState().patch(id, { value });
    }
    truth = saved();
  });
}

/** Time goes by in parts: an `act` runs the effects of what it drew only at its end */
async function pass(ms: number, most = 24) {
  for (let left = ms; left > 0; ) {
    const part = Math.min(left, 1 + upTo(most));
    await act(async () => {
      // `advanceTimersByTimeAsync` waits on the computer's own timer at each step, 15 ms on Windows
      for (let ms = 0; ms < part; ms++) {
        jest.advanceTimersByTime(1);
        for (let k = 0; k < 20; k++) await Promise.resolve();
      }
    });
    left -= part;
  }
}

/** What the field shows once nothing is on its way */
async function settled() {
  await pass(COMMIT_DELAY_MS + 12 * LATE_MS, LATE_MS);
  expect({ trail: trail.slice(-8), drawn }).toEqual({
    trail: trail.slice(-8),
    drawn: { ...drawn, known: drawn.of },
  });
}

async function run(seed: number, steps: number, only?: string[]) {
  random = new Rng(seed);
  trail = [];
  firstRow = 0;
  mockEngine.arrives = 0;
  // What a request of the run before may still ask for stays
  for (const key of [...mockHeld.keys()].slice(0, -60)) mockHeld.delete(key);
  openDocument();
  runtime.start();
  const view = render(<Field at={place} />);
  const redraw = () => view.rerender(<Field at={place} />);
  try {
    await settled();
    const names = Object.keys(ACTIONS).filter(n => !only || only.includes(n));
    for (let i = 0; i < steps; i++) {
      doing = names[upTo(names.length)];
      trail.push(doing);
      reached.set(doing, (reached.get(doing) ?? 0) + 1);
      // A smaller value: the view goes no further than its end
      firstRow = Math.min(firstRow, Math.floor(truth.length / 16) - ROWS);
      const before = truth;
      ACTIONS[doing](redraw);
      if (truth !== before && truth.length !== before.length) old = before;
      const wait = [0, 0, 5, 30, 90, 400][upTo(6)];
      if (wait) await pass(wait);
      if (random.next() < 0.15) await settled();
    }
    commitNow();
    await settled();
  } finally {
    // The runtime is one for all runs: what it waits for has to come before the clock stops
    await pass(COMMIT_DELAY_MS + 12 * LATE_MS, LATE_MS);
    view.unmount();
  }
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it.each([
  ['load a file', 1],
  ['bytes put in', 20],
])(
  'shows a value’s own bytes after an undo and a redo, whatever windows come late: %s',
  async (way, seed) => {
    await run(seed, 30, [way, 'undo', 'redo', 'scroll']);
  }
);

/** More of them for a longer look: INPUT_WINDOWS_SEEDS, from INPUT_WINDOWS_FIRST */
const SEEDS = Number(process.env.INPUT_WINDOWS_SEEDS ?? 6);
const FIRST = Number(process.env.INPUT_WINDOWS_FIRST ?? 1);
/** A seed that never comes to rest fails by its name */
const SEED_MS = 20_000;

it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))(
  'shows the value’s bytes or none yet, however late its windows come (seed %i)',
  async seed => {
    await run(seed, 40);
  },
  SEED_MS
);

it('keeps a digit typed as the value grows past 1 MiB, with the engine behind', async () => {
  random = new Rng(3);
  trail = [];
  firstRow = 0;
  mockEngine.arrives = 0;
  openDocument(someBytes(MIB - 1));
  runtime.start();
  const view = render(<Field at={place} />);
  const over = (at: number) => {
    act(() => {
      typeNibble({ ...INITIAL_EDIT, caret: at }, field?.bytes as never, 15 - (truth[at] >> 4));
      truth = truth.slice();
      truth[at] ^= 0xf0;
      field?.edited();
    });
  };
  try {
    await settled();
    over(5);
    await pass(COMMIT_DELAY_MS + 100);
    ACTIONS['the document writes'](() => undefined);
    act(() => {
      const s = { ...INITIAL_EDIT, caret: 40, insert: true };
      typeBytes(s, field?.bytes as never, Uint8Array.of(1, 2, 3));
      const next = new Uint8Array(truth.length + 3);
      next.set(truth.subarray(0, 40));
      next.set([1, 2, 3], 40);
      next.set(truth.subarray(40), 43);
      truth = next;
      field?.edited();
    });
    act(() => flushInputs());
    // The bytes were in memory, and stay there until the engine has their entry
    expect(field?.bytes?.isKnown(60, 61)).toBe(true);
    over(60);
    await pass(2);
    await settled();
    commitNow();
  } finally {
    await pass(COMMIT_DELAY_MS + 12 * LATE_MS, LATE_MS);
    view.unmount();
  }
});

it('went through every change', () => {
  for (const name of Object.keys(ACTIONS))
    expect([name, reached.get(name) ?? 0]).not.toEqual([name, 0]);
});
