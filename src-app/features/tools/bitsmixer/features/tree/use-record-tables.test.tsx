import { act, renderHook, waitFor } from '@testing-library/react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { FORMAT, TRAILER_SCATTERED, TRAILER_SIZE } from '@shared/tools/bitsmixer/record/record';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { STALE_MS } from '@/bitsmixer/stores/old-results';
import { useRecord } from './use-record';

// A Fields record's enum and flags tables: a read of them that failed is asked again when the view
// next wants them, a few times at most for one value, and a new value asks afresh

const TABLES_AT = 100;
const ITEMS_AT = 150;

/** A Fields record: 100 bytes of input, one table with no entries, one item, the trailer */
function fieldsRecord(): Uint8Array {
  const all = new Uint8Array(ITEMS_AT + 32 + TRAILER_SIZE);
  const v = new DataView(all.buffer);
  // The tables' directory: table 0 at 4, not flags, no entries
  v.setUint32(TABLES_AT, 4, true);
  all[ITEMS_AT] = 6;
  const t = ITEMS_AT + 32;
  all.set(new TextEncoder().encode('BMR1'), t);
  v.setUint16(t + 4, 2, true);
  v.setUint16(t + 6, FORMAT.fields, true);
  v.setUint32(t + 8, 1, true);
  v.setUint32(t + 24, ITEMS_AT, true);
  v.setUint32(t + 36, TRAILER_SCATTERED, true);
  v.setUint32(t + 40, TABLES_AT, true);
  v.setUint32(t + 48, TABLES_AT, true);
  v.setUint32(t + 56, 1, true);
  return all;
}

const data = fieldsRecord();
/** Tries at the tables (their directory's reads), and how many more of them fail */
let tableReads = 0;
let failing = 0;
/** How many reads of the items fail, as while the engine starts a new run */
let itemsFailing = 0;
/** Reads that are never answered, by their offset: every one for a value that isn't computed yet */
let isSilent = (_offset: number) => false;
const fakeClient = {
  request(_node: string, _port: string | undefined, offset: number, n: number) {
    let result: Promise<unknown>;
    // Each try reads the directory (4 bytes), then the tables it gives
    if (isSilent(offset)) {
      result = new Promise(() => undefined);
    } else if (offset === TABLES_AT && n === 4) {
      tableReads++;
      result =
        failing-- > 0
          ? Promise.reject(new Error('the engine is busy'))
          : Promise.resolve({ bytes: data.slice(offset, offset + n), offset, size: data.length });
    } else if (offset === ITEMS_AT && itemsFailing-- > 0) {
      result = Promise.reject(new BmError('stale', 'a new run'));
    } else {
      result = Promise.resolve({
        bytes: data.slice(offset, offset + n),
        offset,
        size: data.length,
        state: 'done',
      });
    }
    return { id: 1, result, cancel: () => undefined };
  },
};

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(fakeClient) },
}));

function sync(keys: Record<string, string>): void {
  const s = useEngineStore.getState();
  s.setKeys(keys);
  s.setSynced(s.synced + 1);
}

const flush = () => act(() => new Promise(r => setTimeout(r, 0)));

beforeEach(() => {
  tableReads = 0;
  failing = 0;
  itemsFailing = 0;
  isSilent = () => false;
  useEngineStore.getState().reset();
});

async function opened() {
  act(() => sync({ fr: 'k1' }));
  const end = { node: 'fr' };
  const hook = renderHook(() => useRecord(end));
  for (let k = 0; k < 4 && !hook.result.current.trailer; k++) await flush();
  expect(hook.result.current.trailer?.tables).toBe(1);
  return hook;
}

describe("a Fields record's tables", () => {
  it('are asked again after a read of them failed', async () => {
    const { result } = await opened();
    failing = 1;
    act(() => result.current.wantFieldTables?.());
    await flush();
    expect(tableReads).toBe(1);
    expect(result.current.fieldTables).toBeNull();
    act(() => result.current.wantFieldTables?.());
    await flush();
    await flush();
    expect(tableReads).toBe(2);
    expect(result.current.fieldTables).toEqual([{ flags: false, entries: [] }]);
    // Read: never asked again
    act(() => result.current.wantFieldTables?.());
    await flush();
    expect(tableReads).toBe(2);
  });

  it('are asked a few times at most for one value, and afresh for a new one', async () => {
    const { result } = await opened();
    failing = 100;
    for (let k = 0; k < 10; k++) {
      act(() => result.current.wantFieldTables?.());
      await flush();
    }
    expect(tableReads).toBe(3);
    expect(result.current.fieldTables).toBeNull();
    // A new value: asked again
    failing = 0;
    act(() => sync({ fr: 'k2' }));
    for (let k = 0; k < 4 && result.current.trailer === null; k++) await flush();
    await flush();
    act(() => result.current.wantFieldTables?.());
    await flush();
    await flush();
    expect(tableReads).toBe(4);
    // Shown once the old value's reads give way to the new one's
    await waitFor(() => expect(result.current.stale).toBe(false), { timeout: 3000 });
    expect(result.current.fieldTables).toEqual([{ flags: false, entries: [] }]);
  });
});

it('has the view ask again for items whose read failed for a moment', async () => {
  const { result } = await opened();
  itemsFailing = 1;
  const before = result.current.version;
  act(() => result.current.want([0], []));
  await flush();
  expect(result.current.item(0)).toBeUndefined();
  // Drawn again, as the view asks for what it misses then
  await waitFor(() => expect(result.current.version).toBeGreaterThan(before));
  act(() => result.current.want([0], []));
  await waitFor(() => expect(result.current.item(0)).toBeDefined());
});

it.each([
  ['anything', () => true],
  ['the items', (offset: number) => offset === ITEMS_AT],
])('the rows stay while new values come before %s of the first is read', async (_, silent) => {
  const end = { node: 'n' };
  act(() => sync({ n: 'k1' }));
  const { result } = renderHook(() => useRecord(end));
  await waitFor(() => expect(result.current.trailer).not.toBeNull());
  act(() => result.current.want([0], []));
  await waitFor(() => expect(result.current.item(0)).toBeDefined());

  isSilent = silent;
  jest.useFakeTimers();
  try {
    for (const key of ['k2', 'k3', 'k4']) {
      act(() => sync({ n: key }));
      await act(() => jest.advanceTimersByTimeAsync(STALE_MS - 1));
      act(() => result.current.want([0], []));
      expect(result.current.item(0)).toBeDefined();
      expect(result.current.stale).toBe(true);
    }
    await act(() => jest.advanceTimersByTimeAsync(1));
    expect(result.current.stale).toBe(false);
    expect(result.current.item(0)).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});
