import { act, renderHook } from '@testing-library/react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import { useRecord } from './use-record';

// Task 125 fix 2: the Tree view's reader and a Query's count read their node's value again when
// its value key changes, not after every sync: a node added or deleted elsewhere leaves them as
// they were (no new requests, no stale layer, no "running" count)

const asked: { node: string; port?: string; offset: number }[] = [];
const fakeClient = {
  request(node: string, port: string | undefined, offset: number) {
    asked.push({ node, port, offset });
    // The count: a number value; the record's reads never answer
    const result =
      port === 'count'
        ? Promise.resolve({ bytes: countBytes(12), offset: 0, size: 12, state: 'done' })
        : new Promise(() => undefined);
    return { id: asked.length, result, cancel: () => undefined };
  },
};

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(fakeClient) },
}));

/** A number value: its head (an unsigned integer, 64 bits wide), then the integer, little-endian */
function countBytes(n: number): Uint8Array {
  const out = new Uint8Array(12);
  out.set([0x00, 0x00, 64, 0x00]);
  new DataView(out.buffer).setBigUint64(4, BigInt(n), true);
  return out;
}

/** A sync: the engine's generation moves on, with these keys */
function sync(keys: Record<string, string>): void {
  const s = useEngineStore.getState();
  s.setKeys(keys);
  s.setSynced(s.synced + 1);
}

const flush = () => act(() => new Promise(r => setTimeout(r, 0)));

beforeEach(() => {
  asked.length = 0;
  useEngineStore.getState().reset();
});

describe("the Tree view's reader", () => {
  it('keeps its reads across a sync that left its node alone, and starts again on a new key', async () => {
    act(() => sync({ xml: 'k1', q: 'kq' }));
    const end = { node: 'xml' };
    const { result } = renderHook(() => useRecord(end));
    await flush();
    const epoch = result.current.epoch;
    const reads = asked.length;
    expect(reads).toBeGreaterThan(0);

    // A Query added elsewhere, then deleted: two syncs, the parser's key unchanged
    act(() => sync({ xml: 'k1', q: 'kq', q3: 'k3' }));
    await flush();
    act(() => sync({ xml: 'k1', q: 'kq' }));
    await flush();
    expect(result.current.epoch).toBe(epoch);
    expect(result.current.stale).toBe(false);
    expect(asked.length).toBe(reads);

    // The parser's value changed: read again
    act(() => sync({ xml: 'k2', q: 'kq2' }));
    await flush();
    expect(result.current.epoch).toBe(epoch + 1);
    expect(asked.length).toBeGreaterThan(reads);
  });
});

describe("a Query's count", () => {
  it('stays shown across a sync that left the Query alone, and is asked again on a new key', async () => {
    act(() => sync({ xml: 'k1', q: 'kq' }));
    const { result } = renderHook(() => useQueryCount('q', true));
    await flush();
    expect(result.current).toEqual({ state: 'value', count: 12 });
    const counts = asked.filter(a => a.port === 'count').length;

    const seen: string[] = [];
    act(() => sync({ xml: 'k1', q: 'kq', q3: 'k3' }));
    seen.push(result.current.state);
    await flush();
    act(() => sync({ xml: 'k1', q: 'kq' }));
    seen.push(result.current.state);
    await flush();
    seen.push(result.current.state);
    expect(seen).toEqual(['value', 'value', 'value']);
    expect(asked.filter(a => a.port === 'count').length).toBe(counts);

    // Its expression changed: running (the last count kept), then the new count
    act(() => sync({ xml: 'k1', q: 'kq2' }));
    expect(result.current).toEqual({ state: 'running', last: 12 });
    await flush();
    expect(result.current).toEqual({ state: 'value', count: 12 });
    expect(asked.filter(a => a.port === 'count').length).toBe(counts + 1);
  });
});
