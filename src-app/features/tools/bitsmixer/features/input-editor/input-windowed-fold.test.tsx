/**
 * A large Input (edited in windows) while the document folds its patch into a new entry (UI.md,
 * "The value the editor holds"): keys typed while the write runs, still waiting on the commit
 * delay when it lands, are kept and committed over the new entry. The windows are the engine's
 * value, read from a model of its entries; the fold is the document's (`current()` names the new
 * entry with what's left of the patch, `applyWritten` gives it to the source once written).
 */
import { act, renderHook } from '@testing-library/react';
import { i18n } from '@i18n';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { resetHistory, rewriteHistorySource } from '@/bitsmixer/stores/history';
import { WINDOW_BYTES } from '@/bitsmixer/features/hex/hex-windows';
import { patchOfRef, refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { INITIAL_EDIT, typeNibble, type EditState } from './hex-edit-model';
import { applyPatch, PATCH_MAX_BYTES, splitPatch, type PatchedBytes } from './patched-bytes';
import { COMMIT_DELAY_MS, ENGINE_WAIT_MS, useInputBytes } from './use-input-bytes';

void i18n;

const mockEntries = new Map<string, Uint8Array>();
function mockEngineBytes(value: BmInputValue | null | undefined): Uint8Array {
  if (!value || !('entry' in value)) throw new Error('no entry value');
  const base = mockEntries.get(value.entry.name);
  if (!base) throw new Error('no entry ' + value.entry.name);
  return applyPatch(base, value.patch ?? []);
}
/** Set: the value the engine still holds for every node (a sync not sent yet) */
let mockEngineLag: BmInputValue | null = null;
/**
 * Set: the engine takes the value right after the next check that finds it waiting, with no sync
 * event after (one fired before the field listened)
 */
let mockTakeAfterCheck = false;
/** The engine's sync events' listeners (`runtime.onSyncChange`) */
const mockListeners = new Set<() => void>();
function mockSyncEvent() {
  act(() => {
    for (const fn of [...mockListeners]) fn();
  });
}
function mockNodeValue(nodeId: string): BmInputValue | null {
  if (mockEngineLag) return mockEngineLag;
  const node = useSheetStore.getState().nodes.find(n => n.id === nodeId) as { source?: string };
  return useSourceStore.getState().sources[node?.source ?? '']?.value ?? null;
}
/** The windows of the value the engine has now, which is their key */
function mockWindows(nodeId: string | null) {
  const value = nodeId ? mockNodeValue(nodeId) : null;
  const key = JSON.stringify(value);
  const bytes = value ? mockEngineBytes(value) : new Uint8Array(0);
  return {
    window: (i: number, of = key) =>
      of === key ? bytes.slice(i * WINDOW_BYTES, (i + 1) * WINDOW_BYTES) : undefined,
    version: 0,
    key,
  };
}

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getLinkHandle: () => Promise.resolve(null),
}));
jest.mock('@/bitsmixer/features/hex/use-hex-windows', () => ({
  useHexWindows: (node: string | null) => mockWindows(node),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'inputUnder'
          ? (id: string, key: string) =>
              JSON.stringify(mockNodeValue(id)) === key ? mockNodeValue(id) : null
          : k === 'inputSent'
            ? (id: string, same: (v: BmInputValue) => boolean) => {
                const ev = mockNodeValue(id);
                const sent = !ev || same(ev) ? 'sent' : 'waiting';
                if (sent === 'waiting' && mockTakeAfterCheck) {
                  mockTakeAfterCheck = false;
                  mockEngineLag = null;
                }
                return sent;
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

const SOURCE = 'src-1';
const DOC = 'doc-fold';

beforeEach(() => {
  mockEngineLag = null;
  mockTakeAfterCheck = false;
  mockEntries.clear();
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
  resetHistory();
});

function embedded(entry: string, size: number): SourceRuntime {
  return {
    ref: {
      id: SOURCE,
      kind: 'data',
      kindVersion: 1,
      mode: 'embedded',
      form: 'hex',
      size,
      entry,
      masking: null,
    } as SourceDoc,
    state: 'ready',
    value: { entry: { doc: DOC, name: entry, mask: null } },
    size,
  };
}

/** The bytes the source's reference names: its entry with its patch */
function refBytes(ref: SourceDoc): Uint8Array {
  const base = mockEntries.get((ref as { entry: string }).entry);
  if (!base) throw new Error('no entry');
  return applyPatch(base, patchOfRef(ref));
}

function same(a: Uint8Array, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise(done => setTimeout(done, ms));
  });

/**
 * The document's fold, in two halves: `begin` is `current()` (the patch's first MiB into a new
 * entry, the rest kept over it), `land` is `applyWritten` once the engine wrote it: the source
 * takes the new reference only when it still has the one the write began from
 */
function beginFold() {
  const s = useSourceStore.getState().sources[SOURCE];
  const before = s.ref;
  const { first, rest } = splitPatch(patchOfRef(before), PATCH_MAX_BYTES);
  const base = mockEntries.get((before as { entry: string }).entry) as Uint8Array;
  const entry = `sources/${SOURCE}/${mockEntries.size + 1}.bin`;
  const size = s.size ?? 0;
  return {
    before,
    /** `meanwhile`: run before the field renders again (a commit that came due) */
    land(meanwhile?: () => void) {
      mockEntries.set(entry, applyPatch(base, first));
      const now = useSourceStore.getState().sources[SOURCE];
      if (now.ref !== before) return false;
      const ref = refWithPatch({ ...before, entry } as SourceDoc, rest, size);
      const value: BmInputValue = { entry: { doc: DOC, name: entry, mask: null } };
      const next: SourceRuntime = {
        ...now,
        ref,
        value: rest.length ? { ...value, patch: rest } : value,
      };
      rewriteHistorySource(now.ref, next);
      act(() => {
        useSourceStore.getState().put(SOURCE, next);
        meanwhile?.();
      });
      return true;
    },
  };
}

async function setup(size: number) {
  const start = Uint8Array.from({ length: size }, (_, i) => (i * 7 + (i >> 9)) & 0xff);
  mockEntries.set(`sources/${SOURCE}/1.bin`, start);
  useSourceStore.getState().put(SOURCE, embedded(`sources/${SOURCE}/1.bin`, size));
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  useSheetStore.setState(st => ({
    nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: SOURCE } as typeof n) : n)),
  }));
  const r = renderHook(() => useInputBytes(id, SOURCE, { mode: 'hex' } as never));
  await wait(0);
  expect(r.result.current.windowed).toBe(true);
  let model = Array.from(start);
  /** One edit, by the editor and in the model */
  const edit = (at: number, count: number, bytes: number[]) => {
    act(() => {
      r.result.current.bytes?.replace(at, count, Uint8Array.from(bytes));
      r.result.current.edited();
    });
    model = model.slice(0, at).concat(bytes, model.slice(at + count));
  };
  const check = (what: string) => {
    const s = useSourceStore.getState().sources[SOURCE];
    expect({ what, ref: same(refBytes(s.ref), model) }).toEqual({ what, ref: true });
    expect({ what, engine: same(mockEngineBytes(s.value), model) }).toEqual({ what, engine: true });
    expect({ what, size: s.size }).toEqual({ what, size: model.length });
  };
  return { r, edit, check };
}

describe('a large Input folded while it is typed into', () => {
  it('keeps the keys typed while the fold was written, committed over the new entry', async () => {
    const { r, edit, check } = await setup(2 * 1024 * 1024);
    // Past 4 KiB of edits: the patch is due to be folded
    edit(1000, 0, Array<number>(4100).fill(0x41));
    await wait(COMMIT_DELAY_MS + 50);
    check('the edits committed as a patch');
    const fold = beginFold();
    // Keys while the write runs, landing within the commit delay
    edit(300_000, 0, [0x6b]);
    edit(300_001, 0, [0x6c]);
    edit(5, 1, []);
    edit(1_500_000, 2, [0x7a, 0x7a]);
    expect(fold.land()).toBe(true);
    await wait(COMMIT_DELAY_MS + 50);
    const s = useSourceStore.getState().sources[SOURCE];
    expect((s.ref as { entry: string }).entry).not.toBe(`sources/${SOURCE}/1.bin`);
    check('the keys typed during the fold, over the new entry');
    // And the field goes on over it
    edit(2_000_000, 0, [0x01, 0x02]);
    await wait(COMMIT_DELAY_MS + 50);
    check('an edit after');
    r.unmount();
  });

  it('keeps them when the fold leaves part of a large patch over the new entry', async () => {
    const { r, edit, check } = await setup(2 * 1024 * 1024);
    // Past the 1 MiB a fold takes at once: the rest stays as a patch over the new entry
    edit(10, 0, Array<number>(PATCH_MAX_BYTES + 3000).fill(0x42));
    await wait(COMMIT_DELAY_MS + 50);
    check('the edits committed as a patch');
    const fold = beginFold();
    edit(1_800_000, 0, [0x6b, 0x6b, 0x6b]);
    edit(20, 4, [0x30]);
    expect(fold.land()).toBe(true);
    expect(patchOfRef(useSourceStore.getState().sources[SOURCE].ref).length).toBeGreaterThan(0);
    await wait(COMMIT_DELAY_MS + 50);
    check('the keys typed during the fold, over the new entry and the rest');
    r.unmount();
  });
});

describe('a large Input whose commit comes due as the fold lands', () => {
  it('keeps a first digit typed over a byte not read yet for its second one', async () => {
    const { r, edit, check } = await setup(2 * 1024 * 1024);
    edit(1000, 1, [0x41]);
    await wait(COMMIT_DELAY_MS + 50);
    const fold = beginFold();
    // The engine's windows are another value's for a while
    mockEntries.set('other', new Uint8Array(64));
    mockEngineLag = { entry: { doc: DOC, name: 'other', mask: null } };
    r.rerender();
    const digit = (from: EditState, d: number) => {
      let to = from;
      act(() => {
        to = typeNibble(from, r.result.current.bytes as PatchedBytes, d);
      });
      return to;
    };
    const s = digit({ ...INITIAL_EDIT, caret: 700_000 }, 0xf);
    expect(r.result.current.bytes?.byteAt(700_000)).toBeUndefined();
    expect(fold.land()).toBe(true);
    digit(s, 0xe);
    expect(r.result.current.bytes?.byteAt(700_000)).toBe(0xfe);
    mockEngineLag = null;
    edit(700_000, 1, [0xfe]);
    await wait(COMMIT_DELAY_MS + 50);
    check('both digits, over the new entry');
    r.unmount();
  });

  it('never commits a patch made over the old entry onto the new one', async () => {
    const { r, edit, check } = await setup(2 * 1024 * 1024);
    edit(1000, 0, Array<number>(4100).fill(0x41));
    await wait(COMMIT_DELAY_MS + 50);
    const fold = beginFold();
    edit(300_000, 0, [0x6b]);
    edit(7, 2, [0x01]);
    // The document's write lands, and the commit waiting on its delay runs before the field
    // renders the new reference
    expect(fold.land(() => r.result.current.flush())).toBe(true);
    await wait(COMMIT_DELAY_MS + 50);
    check('the keys committed over the new entry');
    r.unmount();
  });
});

describe('a large Input left while the fold lands', () => {
  it('commits the keys typed meanwhile over the new entry', async () => {
    const { r, edit, check } = await setup(2 * 1024 * 1024);
    edit(1000, 0, Array<number>(4100).fill(0x41));
    await wait(COMMIT_DELAY_MS + 50);
    const fold = beginFold();
    edit(300_000, 0, [0x6b]);
    edit(7, 2, [0x01]);
    // The document's write lands, and the field leaves (the node deleted, another sheet shown)
    // before it renders the new reference
    expect(fold.land(() => r.unmount())).toBe(true);
    await wait(COMMIT_DELAY_MS + 50);
    check('the keys committed over the new entry');
  });
});

/** A large Input over `SOURCE`, then over a new source `src-2` the engine hasn't taken yet */
async function newLargeValue() {
  const size = 2 * 1024 * 1024;
  const old = Uint8Array.from({ length: size }, (_, i) => i & 0xff);
  const next = Uint8Array.from({ length: size }, (_, i) => (i * 3 + 1) & 0xff);
  mockEntries.set(`sources/${SOURCE}/1.bin`, old);
  mockEntries.set('sources/src-2/1.bin', next);
  useSourceStore.getState().put(SOURCE, embedded(`sources/${SOURCE}/1.bin`, size));
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const point = (source: string) =>
    useSheetStore.setState(st => ({
      nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source } as typeof n) : n)),
    }));
  point(SOURCE);
  const r = renderHook(
    ({ source }: { source: string }) => useInputBytes(id, source, { mode: 'hex' } as never),
    { initialProps: { source: SOURCE } }
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(r.result.current.state).toBe('ready');
  mockEngineLag = useSourceStore.getState().sources[SOURCE].value;
  const two = embedded('sources/src-2/1.bin', size);
  useSourceStore.getState().put('src-2', { ...two, ref: { ...two.ref, id: 'src-2' } as SourceDoc });
  point('src-2');
  return { r, show: () => r.rerender({ source: 'src-2' }) };
}

describe('a large Input the engine takes late', () => {
  it('drops the line that it wasn’t taken at the engine’s first sync with it', async () => {
    jest.useFakeTimers();
    try {
      const { r, show } = await newLargeValue();
      show();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ENGINE_WAIT_MS + 500);
      });
      expect(r.result.current.state).toBe('failed');
      mockEngineLag = null;
      mockSyncEvent();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(r.result.current.readFailure).toBeNull();
      expect(r.result.current.state).toBe('ready');
      r.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it('takes a value the engine took before the field listened for its sync events', async () => {
    const { r, show } = await newLargeValue();
    // The engine's sync event comes between the field's render and its listening
    mockTakeAfterCheck = true;
    show();
    await wait(50);
    expect(mockTakeAfterCheck).toBe(false);
    expect(r.result.current.state).toBe('ready');
    r.unmount();
  });
});

describe('a new large value the engine has not taken yet', () => {
  it('waits for the engine to read its base before the bytes are there to type over', async () => {
    const size = 2 * 1024 * 1024;
    const old = Uint8Array.from({ length: size }, (_, i) => i & 0xff);
    const next = Uint8Array.from({ length: size }, (_, i) => (i * 3 + 1) & 0xff);
    mockEntries.set(`sources/${SOURCE}/1.bin`, old);
    mockEntries.set('sources/src-2/1.bin', next);
    useSourceStore.getState().put(SOURCE, embedded(`sources/${SOURCE}/1.bin`, size));
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const point = (source: string) =>
      useSheetStore.setState(st => ({
        nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source } as typeof n) : n)),
      }));
    point(SOURCE);
    const r = renderHook(
      ({ source }: { source: string }) => useInputBytes(id, source, { mode: 'hex' } as never),
      { initialProps: { source: SOURCE } }
    );
    await wait(0);
    expect(r.result.current.state).toBe('ready');

    // A file loaded into it: the engine still holds the old value for the node
    mockEngineLag = useSourceStore.getState().sources[SOURCE].value;
    const two = embedded('sources/src-2/1.bin', size);
    useSourceStore.getState().put('src-2', {
      ...two,
      ref: { ...two.ref, id: 'src-2' } as SourceDoc,
    });
    point('src-2');
    r.rerender({ source: 'src-2' });
    await wait(50);
    // Its windows would be the old value's: no bytes to type over until the engine has it
    expect(r.result.current.state).toBe('loading');
    expect(r.result.current.bytes).toBeNull();

    mockEngineLag = null;
    mockSyncEvent();
    await wait(0);
    expect(r.result.current.state).toBe('ready');
    // A byte typed that equals the old value's there, not the new one's: an edit
    expect(old[10]).not.toBe(next[10]);
    act(() => {
      r.result.current.bytes?.replace(10, 1, Uint8Array.of(old[10]));
      r.result.current.edited();
    });
    await wait(COMMIT_DELAY_MS + 50);
    const s = useSourceStore.getState().sources['src-2'];
    expect(refBytes(s.ref)[10]).toBe(old[10]);
    r.unmount();
  });
});
