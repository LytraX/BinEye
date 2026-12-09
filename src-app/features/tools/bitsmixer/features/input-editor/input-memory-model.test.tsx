/**
 * An Input over an embedded entry, edited in Text mode (UI.md, "The value the editor holds"): the
 * sheet's history and the source keep in step. A seeded model test drives the real field over a
 * 64 KiB text (typing, deletes, pastes, a selection typed over), pauses (each closes a step),
 * the sheet's undo and redo, and the document's writes (typed bytes past 4 KiB moved into an
 * entry, a patch folded into a new one, as `applyWritten` does), and after every action compares
 * the bytes the engine reads, the bytes the reference names and the field's text with a plain
 * array of bytes.
 */
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { hexToBytes, inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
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
import { patchOfRef, refWithPatch } from './input-value';
import { applyPatch } from './patched-bytes';

void i18n;

/** The engine's entries: what the document's container holds, by name */
const mockEntries = new Map<string, Uint8Array>();
/** The bytes the engine reads for an input value */
function mockEngineBytes(value: BmInputValue | null | undefined): Uint8Array {
  if (!value) throw new Error('no value');
  if ('hex' in value) return hexToBytes(value.hex);
  if ('entry' in value) {
    const base = mockEntries.get(value.entry.name);
    if (!base) throw new Error('no entry ' + value.entry.name);
    return applyPatch(base, value.patch ?? []);
  }
  throw new Error('a value the model has no bytes for');
}
function mockNodeValue(nodeId: string): BmInputValue | null {
  const node = useSheetStore.getState().nodes.find(n => n.id === nodeId) as { source?: string };
  return useSourceStore.getState().sources[node?.source ?? '']?.value ?? null;
}
const mockClient = {
  request: (nodeId: string, _port: unknown, at: number, length: number) => ({
    result: Promise.resolve({
      bytes: mockEngineBytes(mockNodeValue(nodeId)).slice(at, at + length),
    }),
  }),
};

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getHandle: () => Promise.resolve(null),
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
  mockEntries.clear();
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

/**
 * The document's write, as `current()` and `applyWritten` make it: typed bytes past 4 KiB go into
 * a new entry, a patch is folded into a new one; the source names it, the history told
 */
function write(): void {
  const store = useSourceStore.getState();
  const s = store.sources[SOURCE];
  const r = s.ref as { mode?: string; entry?: string };
  let next: SourceRuntime | null = null;
  if (r.mode === 'inline' && (s.size ?? 0) > 4096) {
    const bytes = refBytes(s.ref);
    next = embedded(newEntry(bytes), bytes.length);
  } else if (r.mode === 'embedded' && patchOfRef(s.ref).length) {
    const bytes = refBytes(s.ref);
    const entry = newEntry(bytes);
    const ref = refWithPatch({ ...s.ref, entry } as SourceDoc, [], bytes.length);
    next = { ...s, ref, value: { entry: { doc: DOC, name: entry, mask: null } } };
  }
  if (!next) return;
  rewriteHistorySource(s.ref, next);
  store.put(SOURCE, next);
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

const latin = (bytes: Uint8Array) => String.fromCharCode(...bytes);

/** A 64 KiB text of LF lines (ASCII: the area's text is the bytes) */
function startText(rng: Rng): number[] {
  const out: number[] = [];
  while (out.length < 64 * 1024) {
    const line = `${out.length.toString(16)} line of the log ${rng.int(1e6)}\n`;
    for (const c of line) out.push(c.charCodeAt(0));
  }
  return out.slice(0, 64 * 1024);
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
  let model = startText(rng);
  useSourceStore.getState().put(SOURCE, embedded(newEntry(Uint8Array.from(model)), model.length));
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

  const check = async (what: string) => {
    await settleLoads();
    const s = useSourceStore.getState().sources[SOURCE];
    const want = Uint8Array.from(model);
    const where = `seed ${seed}, after ${log.slice(-6).join(' | ')} | ${what}`;
    // While typing, a value past 4 KiB is committed after a delay: the text only, until a pause
    if (!typed) {
      expect({ where, same: equal(mockEngineBytes(s.value), want) }).toEqual({ where, same: true });
      expect({ where, same: equal(refBytes(s.ref), want) }).toEqual({ where, same: true });
    }
    expect({ where, same: area()?.value === latin(want) }).toEqual({ where, same: true });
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
    if (!equal(Uint8Array.from(states[at]), Uint8Array.from(model))) {
      states = states.slice(0, at + 1);
      states.push(model.slice());
      at++;
    }
  };

  for (let k = 0; k < actions; k++) {
    const kind = rng.int(20);
    if (kind < 11) {
      // An edit: typed, deleted, pasted or a selection typed over
      const len = model.length;
      const from = rng.int(len + 1);
      const shape = rng.int(4);
      let to = from;
      let text = '';
      if (shape === 0) text = 'abc\nxyz'[rng.int(7)];
      else if (shape === 1) to = Math.min(len, from + 1 + rng.int(5));
      else if (shape === 2)
        text = Array.from({ length: 20 + rng.int(300) }, (_, i) => 'pq\nrs'[(i + seed) % 5]).join(
          ''
        );
      else {
        to = Math.min(len, from + rng.int(40));
        text = 'Q'.repeat(1 + rng.int(8));
      }
      if (to === from && !text) text = 'z';
      edit(area(), from, to, text);
      model = [
        ...model.slice(0, from),
        ...Array.from(text, c => c.charCodeAt(0)),
        ...model.slice(to),
      ];
      typed = true;
      log.push(`edit ${from}-${to} "${text.length > 8 ? text.length + ' chars' : text}"`);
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
      // A write: the document flushes the field and closes the typing first
      pause();
      act(() => write());
      log.push('write');
    }
    await check(log.at(-1) ?? '');
  }
  pause();
  await check('the end');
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
    act(() => write());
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

const SEEDS = Number(process.env.INPUT_MEMORY_SEEDS ?? 6);

describe('an Input over an entry: the history and the source keep in step (seeded model)', () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`seed ${seed}: edits, undos, redos and writes over a 64 KiB text`, async () => {
      await run(seed, 70);
    }, 60_000);
  }
});
