/**
 * An Input over an embedded entry, edited in Text mode (UI.md, "The value the editor holds"): the
 * sheet's history and the source keep in step. A seeded model test drives the real field over a
 * 64 KiB text (typing, deletes, pastes, a selection typed over, all of it replaced by a few
 * bytes), pauses (each closes a step), the sheet's undo and redo, and the document's writes, with
 * edits committed or still waiting: typed bytes past 4 KiB moved into an entry and a patch folded
 * into a new one (as `applyWritten` does), an entry given its hash, a loaded file's entry written
 * while it's typed into (its value read from the picked file until then), and a Save that reads
 * the entries from another container (as `revalue` does). After every action it compares the
 * bytes the engine reads, the bytes the reference names and the field's text with a plain array
 * of bytes, and after every commit the form it took (a patch over an entry, inline within the
 * inline limit). One seed's text has CR LF line ends, which edits keep.
 */
import { Profiler } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { hexToBytes } from '@shared/utils/hex';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { INLINE_MAX_BYTES, isEmbedded } from '@shared/format/bitsmixer/schema';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import {
  applyHistory,
  flushHistory,
  resetHistory,
  rewriteHistorySource,
} from '@/bitsmixer/stores/history';
import { InputField } from './input-field';
import { patchOfRef, refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { applyPatch } from './patched-bytes';
import { ENGINE_WAIT_MS, READ_TRIES } from './use-input-bytes';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { defaultEnter, joinLineEnds, splitLineEnds } from '@shared/tools/bitsmixer/line-ends';

void i18n;

/** The engine's entries: what the document's container holds, by name */
const mockEntries = new Map<string, Uint8Array>();
/** The files the engine has open (Load file…), by id */
const mockFiles = new Map<string, Uint8Array>();
/** The bytes the engine reads for an input value */
function mockEngineBytes(value: BmInputValue | null | undefined): Uint8Array {
  if (!value) throw new Error('no value');
  if ('hex' in value) return hexToBytes(value.hex);
  if ('file' in value) {
    const base = mockFiles.get(value.file);
    if (!base) throw new Error('no file ' + value.file);
    return applyPatch(base, value.patch ?? []);
  }
  if ('entry' in value) {
    const base = mockEntries.get(value.entry.name);
    if (!base) throw new Error('no entry ' + value.entry.name);
    return applyPatch(base, value.patch ?? []);
  }
  throw new Error('a value the model has no bytes for');
}
/** Set: the value the engine still holds for every node (a sync not sent yet) */
let mockEngineLag: BmInputValue | null = null;
/** False while the engine's graph is still another sheet's (its load not landed) */
let mockCurrent = true;
/** Set: the engine's node under this id is another sheet's op, whose value is these bytes */
let mockForeign: Uint8Array | null = null;
/** Set: the engine refused the node's value, and why */
let mockRefused: { key: string; values: Record<string, string> } | null = null;
/** Set: every read fails with this */
let mockReadError: Error | null = null;
let mockReads = 0;
/** The engine's sync events' listeners (`runtime.onSyncChange`) */
const mockListeners = new Set<() => void>();
function mockSyncEvent() {
  act(() => {
    for (const fn of [...mockListeners]) fn();
  });
}
function mockNodeValue(nodeId: string): BmInputValue | null {
  if (mockForeign) return null;
  if (mockEngineLag) return mockEngineLag;
  const node = useSheetStore.getState().nodes.find(n => n.id === nodeId) as { source?: string };
  return useSourceStore.getState().sources[node?.source ?? '']?.value ?? null;
}
const mockClient = {
  request: (nodeId: string, _port: unknown, at: number, length: number) => {
    mockReads++;
    if (mockReadError) return { result: Promise.reject(mockReadError) };
    const bytes = mockForeign ?? mockEngineBytes(mockNodeValue(nodeId));
    return { result: Promise.resolve({ bytes: bytes.slice(at, at + length) }) };
  },
};

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getLinkHandle: () => Promise.resolve(null),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'ensureClient'
          ? () => Promise.resolve(mockClient)
          : k === 'engineInput'
            ? (id: string) => mockNodeValue(id)
            : k === 'inputSent'
              ? (id: string, same: (v: BmInputValue) => boolean) => {
                  if (!mockCurrent) return 'waiting';
                  const ev = mockNodeValue(id);
                  if (!ev || same(ev)) return 'sent';
                  return mockRefused ? { refused: mockRefused } : 'waiting';
                }
              : k === 'onSyncChange'
                ? (fn: () => void) => {
                    mockListeners.add(fn);
                    return () => mockListeners.delete(fn);
                  }
                : () => undefined,
    }
  ),
}));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  mockEngineLag = null;
  mockCurrent = true;
  mockForeign = null;
  mockRefused = null;
  mockReadError = null;
  mockReads = 0;
  mockEntries.clear();
  mockFiles.clear();
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
  resetHistory();
});

class Rng {
  constructor(private state: number) {}
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

const SOURCE = 'src-1';
const DOC = 'doc-model';
let entryCount = 0;

function newEntry(bytes: Uint8Array): string {
  const name = `sources/${SOURCE}/${++entryCount}.bin`;
  mockEntries.set(name, bytes.slice());
  return name;
}

function embedded(entry: string, size: number): SourceRuntime {
  return {
    ref: {
      id: SOURCE,
      kind: 'data',
      kindVersion: 1,
      mode: 'embedded',
      form: 'text',
      size,
      entry,
      masking: null,
    } as SourceDoc,
    state: 'ready',
    value: { entry: { doc: DOC, name: entry, mask: null } },
    size,
  };
}

/** The bytes the source's reference names: inline ones, or its entry with its patch */
function refBytes(ref: SourceDoc): Uint8Array {
  const r = ref as { mode?: string; entry?: string };
  if (r.mode === 'inline')
    return inlineBytes(ref as Parameters<typeof inlineBytes>[0]) ?? new Uint8Array(0);
  const base = mockEntries.get(r.entry ?? '');
  if (!base) throw new Error('no entry ' + r.entry);
  return applyPatch(base, patchOfRef(ref));
}

type WriteKind = 'store' | 'hash' | 'save';
let writes = 0;
/** What the runs went through, over every seed: each new case must be reached */
const reached = new Map<string, number>();
const tally = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);

/**
 * The document's write, as `current()`, `applyWritten` and `revalue` make it:
 * - `store`: typed bytes past 4 KiB go into a new entry, a patch is folded into a new one;
 * - `hash`: the entry the source names, written, given its hash (the same patch);
 * - `save`: the same reference, its entry read from another container.
 * A loaded file's entry not written yet (its value the picked file) is written whatever the kind:
 * the source keeps its reference and its patch, with the hash, and reads from the entry. The
 * history is told of each new reference. Returns what it did
 */
function write(kind: WriteKind): string | null {
  const store = useSourceStore.getState();
  const s = store.sources[SOURCE];
  const r = s.ref as { mode?: string; entry?: string };
  const v = s.value as { file?: string; entry?: { name: string } } | null;
  let next: SourceRuntime | null = null;
  let did: string | null = null;
  if (v?.file !== undefined && r.mode === 'embedded') {
    const patch = patchOfRef(s.ref);
    const value = { entry: { doc: DOC, name: r.entry ?? '', mask: null } };
    next = {
      ...s,
      ref: { ...s.ref, content: `hash-${++writes}` } as SourceDoc,
      value: patch.length ? { ...value, patch } : value,
    };
    did = 'pending';
  } else if (kind === 'hash' && r.mode === 'embedded') {
    next = { ...s, ref: { ...s.ref, content: `hash-${++writes}` } as SourceDoc };
    did = 'hash';
  } else if (kind === 'save' && v?.entry) {
    const e = (s.value as { entry: { doc: string } }).entry;
    store.patch(SOURCE, {
      value: { ...s.value, entry: { ...e, doc: `${DOC}-${++writes}` } } as BmInputValue,
    });
    return 'save';
  } else if (kind === 'save' || kind === 'hash') {
    return null;
  } else if (r.mode === 'inline' && (s.size ?? 0) > INLINE_MAX_BYTES) {
    did = 'into entry';
    const bytes = refBytes(s.ref);
    next = embedded(newEntry(bytes), bytes.length);
  } else if (r.mode === 'embedded' && patchOfRef(s.ref).length) {
    const bytes = refBytes(s.ref);
    const entry = newEntry(bytes);
    const ref = refWithPatch({ ...s.ref, entry } as SourceDoc, [], bytes.length);
    next = { ...s, ref, value: { entry: { doc: DOC, name: entry, mask: null } } };
    did = 'fold';
  }
  if (!next) return null;
  rewriteHistorySource(s.ref, next);
  store.put(SOURCE, next);
  return did;
}

function setValue(area: HTMLTextAreaElement, value: string) {
  Reflect.set(HTMLTextAreaElement.prototype, 'value', value, area);
}

/** The area's text from `from` to `to` replaced by `text`, as typing or a paste does */
function edit(area: HTMLTextAreaElement, from: number, to: number, text: string) {
  const after = area.value.slice(0, from) + text + area.value.slice(to);
  act(() => {
    area.focus();
    area.setSelectionRange(from, to);
    area.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: text
          ? text.length > 3
            ? 'insertFromPaste'
            : 'insertText'
          : 'deleteContentBackward',
      })
    );
    setValue(area, after);
    area.setSelectionRange(from + text.length, from + text.length);
    fireEvent.change(area);
  });
}

const latin = (bytes: ArrayLike<number>) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...Array.from(bytes).slice(i, i + 8192));
  return out;
};
/** The area's text: every line end an LF */
const areaText = (bytes: ArrayLike<number>) => splitLineEnds(latin(bytes)).text;

/**
 * An edit of the area's text as bytes, by the line-ends rule: the line ends before the stretch
 * and after it keep their kinds, the ones typed or pasted are the kind Enter types
 */
function editBytes(bytes: number[], from: number, to: number, text: string): number[] {
  const { text: area, ends } = splitLineEnds(latin(bytes));
  const lfs = (s: string) => s.split('\n').length - 1;
  const before = lfs(area.slice(0, from));
  const removed = lfs(area.slice(from, to));
  const enter = defaultEnter(ends);
  const nextEnds = [
    ...ends.slice(0, before),
    ...Array.from({ length: lfs(text) }, () => enter),
    ...ends.slice(before + removed),
  ];
  const full = joinLineEnds(area.slice(0, from) + text + area.slice(to), nextEnds);
  return Array.from(full, c => c.charCodeAt(0));
}

/** A 64 KiB text of LF lines, or CR LF ones (ASCII: the area's text is the bytes but CRs) */
function startText(rng: Rng, crlf: boolean): number[] {
  const out: number[] = [];
  while (out.length < 64 * 1024) {
    const line = `${out.length.toString(16)} line of the log ${rng.int(1e6)}${crlf ? '\r\n' : '\n'}`;
    for (const c of line) out.push(c.charCodeAt(0));
  }
  const text = out.slice(0, 64 * 1024);
  // Not a CR alone at the end: a line end of another kind
  if (text[text.length - 1] === 13) text[text.length - 1] = 0x2e;
  return text;
}

async function settleLoads() {
  for (let k = 0; k < 6; k++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function run(seed: number, actions: number) {
  const rng = new Rng(seed);
  entryCount = 0;
  writes = 0;
  const crlf = seed === 5;
  // Load file…: the source names its entry, and reads from the picked file until it's written
  const pending = seed % 2 === 0;
  let model = startText(rng, crlf);
  const start = embedded(newEntry(Uint8Array.from(model)), model.length);
  if (pending) {
    mockFiles.set('file-1', Uint8Array.from(model));
    start.value = { file: 'file-1' };
  }
  useSourceStore.getState().put(SOURCE, start);
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  useSheetStore.setState(st => ({
    nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: SOURCE } as typeof n) : n)),
  }));
  flushHistory();
  resetHistory();
  const r = render(<InputField nodeId={id} sourceId={SOURCE} width={300} maxHeight={200} />);
  await settleLoads();
  const area = () => r.container.querySelector('textarea') as HTMLTextAreaElement;

  // The states at each step's end, and where the sheet is among them
  let states: number[][] = [model.slice()];
  let at = 0;
  let typed = false;
  const log: string[] = [];
  // The reference at the last check: a commit over an entry stays a patch over one
  let lastRef: SourceDoc = start.ref;
  const whereNow = (what: string) => `seed ${seed}, after ${log.slice(-6).join(' | ')} | ${what}`;

  const check = async (what: string) => {
    await settleLoads();
    const s = useSourceStore.getState().sources[SOURCE];
    const want = Uint8Array.from(model);
    const where = whereNow(what);
    // While typing, a value past 4 KiB is committed after a delay: the text only, until a pause
    if (!typed) {
      expect({ where, same: equal(mockEngineBytes(s.value), want) }).toEqual({ where, same: true });
      expect({ where, same: equal(refBytes(s.ref), want) }).toEqual({ where, same: true });
    }
    expect({ where, same: area()?.value === areaText(want) }).toEqual({ where, same: true });
    lastRef = s.ref;
  };

  // The sheet's undo and redo, from its toolbar: the field loses the focus first
  const sheetStep = (direction: 'undo' | 'redo') => {
    act(() => area()?.blur());
    act(() => {
      applyHistory(direction);
    });
  };

  const pause = () => {
    act(() => flushHistory());
    if (!typed) return;
    typed = false;
    // The commit's form: inline within the inline limit, else a patch over the entry it was over
    const mode = (useSourceStore.getState().sources[SOURCE].ref as { mode?: string }).mode;
    const where = whereNow('the commit');
    if (model.length <= INLINE_MAX_BYTES) {
      expect({ where, mode }).toEqual({ where, mode: 'inline' });
      if (isEmbedded(lastRef)) tally('inline from an entry');
    } else if (isEmbedded(lastRef)) {
      expect({ where, mode }).toEqual({ where, mode: 'embedded' });
    }
    if (!equal(Uint8Array.from(states[at]), Uint8Array.from(model))) {
      states = states.slice(0, at + 1);
      states.push(model.slice());
      at++;
    }
  };

  const doEdit = (from: number, to: number, text: string) => {
    edit(area(), from, to, text);
    model = editBytes(model, from, to, text);
    typed = true;
    log.push(`edit ${from}-${to} "${text.length > 8 ? text.length + ' chars' : text}"`);
  };

  /** A write, after a pause or over edits not committed yet: those, the caret and focus stay */
  const doWrite = (kind: WriteKind, waiting: boolean) => {
    if (!waiting) pause();
    const el = area();
    const caret = el.selectionStart;
    const focused = document.activeElement === el;
    const out: { did: string | null } = { did: null };
    act(() => {
      out.did = write(kind);
    });
    const did = out.did;
    log.push(`write ${kind}${typed ? ' over waiting edits' : ''}`);
    if (!did) return;
    tally(typed ? `${did} while typed` : did);
    if (typed) {
      const where = whereNow('the write');
      expect({ where, same: area() === el }).toEqual({ where, same: true });
      expect({ where, focused: document.activeElement === el }).toEqual({ where, focused });
      expect({ where, caret: area().selectionStart }).toEqual({ where, caret });
    }
  };

  const pasteText = (n: number) =>
    Array.from({ length: n }, (_, i) => 'pq\nrs'[(i + seed) % 5]).join('');

  if (pending) {
    // Typed into before the first write lands (a patch over the picked file), then while it's
    // written
    for (let k = 0; k < 3; k++) doEdit(10 + k, 10 + k, 'k');
    pause();
    await check('typed over the picked file');
    for (let k = 0; k < 3; k++) doEdit(20 + k, 20 + k, 'w');
    doWrite('store', true);
    await check('the loaded file written');
  }

  for (let k = 0; k < actions; k++) {
    const kind = rng.int(20);
    if (kind < 11) {
      // An edit: typed, deleted, pasted, a selection typed over, all of it replaced
      const len = area().value.length;
      const from = rng.int(len + 1);
      const shape = rng.int(4);
      const whole = rng.int(16) === 0;
      const large = rng.int(8) === 0;
      let to = from;
      let text = '';
      if (whole) {
        doEdit(0, len, crlf ? 'ab\ncd' : 'abc');
      } else {
        if (large) text = pasteText(1000 + rng.int(4000));
        else if (shape === 0) text = 'abc\nxyz'[rng.int(7)];
        else if (shape === 1) to = Math.min(len, from + 1 + rng.int(5));
        else if (shape === 2) text = pasteText(20 + rng.int(300));
        else {
          to = Math.min(len, from + rng.int(40));
          text = 'Q'.repeat(1 + rng.int(8));
        }
        if (to === from && !text) text = 'z';
        doEdit(from, to, text);
      }
      if (rng.int(3) === 0) {
        pause();
        log.push('pause');
      }
    } else if (kind < 15) {
      pause();
      if (at === 0) continue;
      sheetStep('undo');
      at--;
      model = states[at].slice();
      log.push('undo');
    } else if (kind < 18) {
      pause();
      if (at === states.length - 1) continue;
      sheetStep('redo');
      at++;
      model = states[at].slice();
      log.push('redo');
    } else {
      // A write: after a pause (the document flushes the field first), or one that lands while
      // keys typed since it began wait to be committed
      const kinds: WriteKind[] = ['store', 'hash', 'save'];
      doWrite(kinds[rng.int(3)], rng.int(2) === 0);
    }
    await check(log.at(-1) ?? '');
  }
  pause();
  await check('the end');
  if (crlf && model.includes(13)) tally('CR LF');
  // Back to the start, then forward to the end, step by step
  while (at > 0) {
    sheetStep('undo');
    at--;
    model = states[at].slice();
    log.push('undo to the start');
    await check('undo to the start');
  }
  while (at < states.length - 1) {
    sheetStep('redo');
    at++;
    model = states[at].slice();
    log.push('redo to the end');
    await check('redo to the end');
  }
  r.unmount();
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

describe('an edit of an Input over an entry costs the bytes it changed', () => {
  it('commits a patch over the entry, not the value; after a write, over the new entry', async () => {
    const text = Array.from({ length: 64 * 1024 }, (_, i) => (i % 64 === 63 ? 10 : 0x61));
    useSourceStore.getState().put(SOURCE, embedded(newEntry(Uint8Array.from(text)), text.length));
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    useSheetStore.setState(st => ({
      nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: SOURCE } as typeof n) : n)),
    }));
    flushHistory();
    resetHistory();
    const r = render(<InputField nodeId={id} sourceId={SOURCE} width={300} maxHeight={200} />);
    await settleLoads();
    const area = () => r.container.querySelector('textarea') as HTMLTextAreaElement;
    const first = (useSourceStore.getState().sources[SOURCE].ref as { entry: string }).entry;

    for (let k = 0; k < 20; k++) edit(area(), k, k, 'x');
    act(() => flushHistory());
    let s = useSourceStore.getState().sources[SOURCE];
    expect(s.ref).toMatchObject({ mode: 'embedded', entry: first, size: text.length + 20 });
    expect(patchOfRef(s.ref)).toEqual([{ at: 0, delete: 0, hex: '78'.repeat(20) }]);
    expect(s.value).toEqual({
      entry: { doc: DOC, name: first, mask: null },
      patch: [{ at: 0, delete: 0, hex: '78'.repeat(20) }],
    });

    // The document folds the patch into a new entry: the next edit is a patch over that one
    act(() => {
      write('store');
    });
    edit(area(), 100, 101, '');
    act(() => flushHistory());
    s = useSourceStore.getState().sources[SOURCE];
    expect((s.ref as { entry: string }).entry).not.toBe(first);
    // One byte deleted (in a run of the same bytes, the run's last one)
    expect(patchOfRef(s.ref)).toEqual([{ at: expect.any(Number), delete: 1, hex: '' }]);
    expect(Array.from(refBytes(s.ref))).toEqual([
      ...Array<number>(20).fill(0x78),
      ...[...text.slice(0, 100), ...text.slice(101)],
    ]);
    r.unmount();
  });
});

describe('a new source over an Input the engine has not been sent yet', () => {
  it('waits for the engine to read it, never showing the old value cut to the new size', async () => {
    const old = embedded(
      newEntry(new TextEncoder().encode('old value, longer than the new one')),
      34
    );
    useSourceStore.getState().put(SOURCE, old);
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const point = (source: string) =>
      useSheetStore.setState(st => ({
        nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source } as typeof n) : n)),
      }));
    point(SOURCE);
    const r = render(<InputField nodeId={id} sourceId={SOURCE} width={300} maxHeight={200} />);
    await settleLoads();
    const area = () => r.container.querySelector('textarea') as HTMLTextAreaElement;
    expect(area().value).toBe('old value, longer than the new one');

    // A file loaded into it: the engine still holds the old value for the node
    mockEngineLag = old.value;
    const name = 'sources/src-2/1.bin';
    mockEntries.set(name, new TextEncoder().encode('new'));
    useSourceStore.getState().put('src-2', {
      ...old,
      ref: { ...old.ref, id: 'src-2', entry: name, size: 3 } as SourceDoc,
      value: { entry: { doc: DOC, name, mask: null } },
      size: 3,
    });
    point('src-2');
    r.rerender(<InputField nodeId={id} sourceId="src-2" width={300} maxHeight={200} />);
    await act(async () => {
      await new Promise(done => setTimeout(done, 400));
    });
    expect(area()?.value ?? '').not.toBe('old');

    mockEngineLag = null;
    mockSyncEvent();
    await act(async () => {
      await new Promise(done => setTimeout(done, 400));
    });
    expect(area().value).toBe('new');
    r.unmount();
  });

  it('never takes the old value as the new one, however long the engine is held back', async () => {
    const old = embedded(
      newEntry(new TextEncoder().encode('old value, longer than the new one')),
      34
    );
    useSourceStore.getState().put(SOURCE, old);
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const point = (source: string) =>
      useSheetStore.setState(st => ({
        nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source } as typeof n) : n)),
      }));
    point(SOURCE);
    const r = render(<InputField nodeId={id} sourceId={SOURCE} width={300} maxHeight={200} />);
    await settleLoads();
    const area = () => r.container.querySelector('textarea');

    // A file loaded into it, and the engine held back on the old value for seconds: the field
    // waits, and never reads the old value as the new one
    mockEngineLag = old.value;
    const name = 'sources/src-2/1.bin';
    mockEntries.set(name, new TextEncoder().encode('new'));
    useSourceStore.getState().put('src-2', {
      ...old,
      ref: { ...old.ref, id: 'src-2', entry: name, size: 3 } as SourceDoc,
      value: { entry: { doc: DOC, name, mask: null } },
      size: 3,
    });
    point('src-2');
    r.rerender(<InputField nodeId={id} sourceId="src-2" width={300} maxHeight={200} />);
    for (let k = 0; k < 10; k++) {
      await act(async () => {
        await new Promise(done => setTimeout(done, 500));
      });
      // Waiting, with the usual look: never the old value's bytes
      expect(area()).toBeNull();
      expect(r.container.textContent).toContain(i18n.t('tools.bitsmixer.nodes.input.loading'));
    }
    expect(useSourceStore.getState().sources['src-2'].ref).toMatchObject({ entry: name });

    mockEngineLag = null;
    mockSyncEvent();
    await act(async () => {
      await new Promise(done => setTimeout(done, 1500));
    });
    expect(area()?.value).toBe('new');
    // The first key commits over the new value
    edit(area() as HTMLTextAreaElement, 3, 3, '!');
    expect(Array.from(refBytes(useSourceStore.getState().sources['src-2'].ref))).toEqual(
      Array.from(new TextEncoder().encode('new!'))
    );
    r.unmount();
  }, 30_000);
});

/** An Input over a source `id` holding `ref` and `value`, rendered: its node, the area, a rerender */
function mountInput(source: SourceRuntime, id = SOURCE) {
  useSourceStore.getState().put(id, source);
  const node = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const point = (to: string) =>
    useSheetStore.setState(st => ({
      nodes: st.nodes.map(n => (n.id === node ? ({ ...n, source: to } as typeof n) : n)),
    }));
  point(id);
  const r = render(<InputField nodeId={node} sourceId={id} width={300} maxHeight={200} />);
  const show = (to: string) => {
    point(to);
    r.rerender(<InputField nodeId={node} sourceId={to} width={300} maxHeight={200} />);
  };
  const area = () => r.container.querySelector('textarea');
  const failure = () =>
    r.container.querySelector('[data-bm-input-read-failed]')?.textContent ?? null;
  return { r, node, show, area, failure };
}

const encode = (text: string) => new TextEncoder().encode(text);
const later = (ms: number) =>
  act(async () => {
    await new Promise(done => setTimeout(done, ms));
  });

describe('an Input whose value the engine can’t give', () => {
  it('a read that keeps failing says why, and Try again reads again', async () => {
    const name = newEntry(encode('a value over an entry'));
    mockReadError = new BmError('op-error', 'gone', { key: 'engine.errors.ioError' });
    const { r, area, failure } = mountInput(embedded(name, 21));
    await later(1500);
    expect(mockReads).toBe(READ_TRIES);
    expect(area()).toBeNull();
    expect(failure()).toContain(
      i18n.t('tools.bitsmixer.nodes.input.readFailed', {
        message: i18n.t('engine.errors.ioError'),
      })
    );
    // No more reads on their own
    await later(1500);
    expect(mockReads).toBe(READ_TRIES);

    mockReadError = null;
    act(() => {
      fireEvent.click(r.getByText(i18n.t('tools.bitsmixer.nodes.input.retry')));
    });
    await settleLoads();
    expect(area()?.value).toBe('a value over an entry');
    r.unmount();
  });

  it('a value the engine refused says so, in the engine’s words', async () => {
    const old = embedded(newEntry(encode('old value')), 9);
    const { r, show, area, failure } = mountInput(old);
    await settleLoads();
    expect(area()?.value).toBe('old value');
    // A new source the engine refuses: it keeps the old value
    mockEngineLag = old.value;
    mockRefused = { key: 'engine.errors.ioError', values: {} };
    const name = 'sources/src-2/1.bin';
    mockEntries.set(name, encode('new'));
    useSourceStore.getState().put('src-2', {
      ...old,
      ref: { ...old.ref, id: 'src-2', entry: name, size: 3 } as SourceDoc,
      value: { entry: { doc: DOC, name, mask: null } },
      size: 3,
    });
    show('src-2');
    mockSyncEvent();
    await settleLoads();
    expect(area()).toBeNull();
    expect(failure()).toContain(
      i18n.t('tools.bitsmixer.nodes.input.refused', { message: i18n.t('engine.errors.ioError') })
    );
    r.unmount();
  });

  it('a value the engine doesn’t take in time says so, and Try again waits again', async () => {
    jest.useFakeTimers();
    try {
      const old = embedded(newEntry(encode('old value')), 9);
      const { r, show, area, failure } = mountInput(old);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(area()?.value).toBe('old value');
      mockEngineLag = old.value;
      const name = 'sources/src-2/1.bin';
      mockEntries.set(name, encode('new'));
      useSourceStore.getState().put('src-2', {
        ...old,
        ref: { ...old.ref, id: 'src-2', entry: name, size: 3 } as SourceDoc,
        value: { entry: { doc: DOC, name, mask: null } },
        size: 3,
      });
      show('src-2');
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ENGINE_WAIT_MS - 500);
      });
      expect(area()).toBeNull();
      expect(failure()).toBeNull();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(area()).toBeNull();
      expect(failure()).toContain(i18n.t('tools.bitsmixer.nodes.input.notTaken'));

      // The engine catches up; Try again reads the new value
      mockEngineLag = null;
      act(() => {
        fireEvent.click(r.getByText(i18n.t('tools.bitsmixer.nodes.input.retry')));
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(area()?.value).toBe('new');
      r.unmount();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('a value the engine took late', () => {
  it('drops the line that it wasn’t taken at the engine’s first sync with it, and reads it', async () => {
    jest.useFakeTimers();
    try {
      const old = embedded(newEntry(encode('old value')), 9);
      const { r, show, area, failure } = mountInput(old);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      mockEngineLag = old.value;
      const name = 'sources/src-2/1.bin';
      mockEntries.set(name, encode('new'));
      useSourceStore.getState().put('src-2', {
        ...old,
        ref: { ...old.ref, id: 'src-2', entry: name, size: 3 } as SourceDoc,
        value: { entry: { doc: DOC, name, mask: null } },
        size: 3,
      });
      show('src-2');
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ENGINE_WAIT_MS + 500);
      });
      expect(failure()).toContain(i18n.t('tools.bitsmixer.nodes.input.notTaken'));
      // A sync event where the engine still has the old value: the line stays
      mockSyncEvent();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(failure()).toContain(i18n.t('tools.bitsmixer.nodes.input.notTaken'));
      // The engine takes it (a worker restarted, a load held back): no Try again needed
      mockEngineLag = null;
      mockSyncEvent();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(failure()).toBeNull();
      expect(area()?.value).toBe('new');
      r.unmount();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ten Inputs on a sheet, one typed into', () => {
  it('renders only the one typed into at the engine’s sync events', async () => {
    const renders = Array<number>(10).fill(0);
    const roots = Array.from({ length: 10 }, (_, i) => {
      const id = `src-${i + 10}`;
      const text = encode(`value ${i}`);
      const name = `sources/${id}/1.bin`;
      mockEntries.set(name, text);
      const s = embedded(name, text.length);
      useSourceStore.getState().put(id, {
        ...s,
        ref: { ...s.ref, id, entry: name } as SourceDoc,
      });
      const node = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      useSheetStore.setState(st => ({
        nodes: st.nodes.map(n => (n.id === node ? ({ ...n, source: id } as typeof n) : n)),
      }));
      return render(
        <Profiler id={id} onRender={() => renders[i]++}>
          <InputField nodeId={node} sourceId={id} width={300} maxHeight={200} />
        </Profiler>
      );
    });
    await settleLoads();
    const area = roots[0].container.querySelector('textarea') as HTMLTextAreaElement;
    expect(area.value).toBe('value 0');
    renders.fill(0);
    // Each key commits, and the engine syncs after each
    for (let k = 0; k < 5; k++) {
      edit(area, area.value.length, area.value.length, 'x');
      mockSyncEvent();
      await settleLoads();
    }
    expect(area.value).toBe('value 0xxxxx');
    expect(renders[0]).toBeGreaterThan(0);
    expect(renders.slice(1)).toEqual(Array<number>(9).fill(0));
    for (const r of roots) r.unmount();
  });
});

describe('another sheet shown: node ids repeat', () => {
  it('never reads the other sheet’s node of the same id before the engine loads this sheet', async () => {
    const first = embedded(
      newEntry(encode('the first sheet’s input')),
      encode('the first sheet’s input').length
    );
    const { r, show, area } = mountInput(first);
    await settleLoads();
    expect(area()?.value).toBe('the first sheet’s input');
    // The other sheet: its Input has the same node id. The engine still has the sheet before,
    // where that id is an op with a value of its own
    mockCurrent = false;
    mockForeign = encode('AN OP OF THE SHEET BEFORE');
    const name = 'sources/src-2/1.bin';
    const second = encode('the second sheet’s input');
    mockEntries.set(name, second);
    useSourceStore.getState().put('src-2', {
      ...first,
      ref: { ...first.ref, id: 'src-2', entry: name, size: second.length } as SourceDoc,
      value: { entry: { doc: DOC, name, mask: null } },
      size: second.length,
    });
    show('src-2');
    await later(600);
    expect(area()).toBeNull();
    // The sheet's load lands
    mockCurrent = true;
    mockForeign = null;
    mockSyncEvent();
    await settleLoads();
    expect(area()?.value).toBe('the second sheet’s input');
    r.unmount();
  });
});

describe('the engine on the same entry with another patch', () => {
  it('waits for the source’s own patch, never laying the bytes out by another one', async () => {
    const name = newEntry(encode('0123456789abcdefghij'));
    const mine = [{ at: 10, delete: 0, hex: '2121' }];
    const source = embedded(name, 22);
    source.ref = refWithPatch(source.ref, mine, 22);
    source.value = { entry: { doc: DOC, name, mask: null }, patch: mine };
    // The engine reads the same entry with an older patch
    mockEngineLag = {
      entry: { doc: DOC, name, mask: null },
      patch: [{ at: 0, delete: 0, hex: '58595a' }],
    };
    const { r, area } = mountInput(source);
    await later(600);
    expect(area()).toBeNull();
    mockEngineLag = null;
    mockSyncEvent();
    await settleLoads();
    expect(area()?.value).toBe('0123456789!!abcdefghij');
    r.unmount();
  });
});

const SEEDS = Number(process.env.INPUT_MEMORY_SEEDS ?? 6);

describe('an Input over an entry: the history and the source keep in step (seeded model)', () => {
  // A pause in the typing closes a step by the clock: here the model says when one ends
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  afterAll(() => {
    if (SEEDS < 6) return;
    // Every case the seeds are meant to reach, reached
    const want = [
      'pending while typed',
      'hash',
      'hash while typed',
      'save',
      'save while typed',
      'fold while typed',
      'into entry',
      'inline from an entry',
      'CR LF',
    ];
    expect(want.filter(w => !reached.get(w))).toEqual([]);
  });
  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`seed ${seed}: edits, undos, redos and writes over a 64 KiB text`, async () => {
      await run(seed, 70);
    }, 60_000);
  }
});
