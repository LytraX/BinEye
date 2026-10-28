/**
 * The desktop storage (desktop-storage.ts) with a fake `writeStorage` binding: reads from memory,
 * coalesced writes, writes one at a time, flush, and failed writes.
 */
import type { WriteResult } from '@shared/host/bindings';
import { createDesktopStorage } from './desktop-storage';

/** A fake binding whose writes finish when the test says so */
function fakeBinding() {
  const writes: { json: string; finish: (result?: WriteResult) => void; fail: () => void }[] = [];
  const write = jest.fn(
    (json: string) =>
      new Promise<WriteResult>((resolve, reject) => {
        writes.push({
          json,
          finish: (result = { success: true }) => resolve(result),
          fail: () => reject(new Error('binding failed')),
        });
      })
  );
  return { write, writes, values: (i: number) => JSON.parse(writes[i].json) as unknown };
}

/** Let resolved promises run */
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('desktop storage', () => {
  it('reads the initial values from memory', () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({ a: '1', b: '2' }, binding.write);

    expect(storage.getItem('a')).toBe('1');
    expect(storage.getItem('missing')).toBeNull();
    expect(storage.keys()).toEqual(['a', 'b']);
    expect(binding.write).not.toHaveBeenCalled();
  });

  it('a change is in memory at once, and the changes of one task are one write', async () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({ a: '1', b: '2' }, binding.write);

    storage.setItem('a', 'one');
    storage.setItem('c', '3');
    storage.removeItem('b');
    expect(storage.getItem('a')).toBe('one');
    expect(storage.keys()).toEqual(['a', 'c']);
    expect(binding.write).not.toHaveBeenCalled();

    jest.advanceTimersByTime(0);
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(1);
    expect(binding.values(0)).toEqual({ a: 'one', c: '3' });
  });

  it('writing the same value or removing a missing key writes nothing', () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({ a: '1' }, binding.write);

    storage.setItem('a', '1');
    storage.removeItem('missing');
    jest.advanceTimersByTime(10);
    expect(binding.write).not.toHaveBeenCalled();
  });

  it('flush writes a pending change now and resolves when the write is done', async () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({}, binding.write);
    const flushed = jest.fn();

    storage.setItem('a', '1');
    void storage.flush().then(flushed);
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(1);
    expect(flushed).not.toHaveBeenCalled();

    binding.writes[0].finish();
    await settle();
    expect(flushed).toHaveBeenCalled();

    // The scheduled write was the one flush made
    jest.advanceTimersByTime(10);
    expect(binding.write).toHaveBeenCalledTimes(1);
  });

  it('flush with nothing pending writes nothing', async () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({ a: '1' }, binding.write);

    await storage.flush();
    expect(binding.write).not.toHaveBeenCalled();
  });

  it('changes made during a write are written once after it, with the latest values', async () => {
    const binding = fakeBinding();
    const storage = createDesktopStorage({}, binding.write);

    storage.setItem('a', '1');
    jest.advanceTimersByTime(0);
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(1);

    // The first write is still running
    storage.setItem('a', '2');
    jest.advanceTimersByTime(0);
    storage.setItem('b', '3');
    const flushed = jest.fn();
    void storage.flush().then(flushed);
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(1);

    binding.writes[0].finish();
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(2);
    expect(binding.values(1)).toEqual({ a: '2', b: '3' });
    expect(flushed).not.toHaveBeenCalled();

    binding.writes[1].finish();
    await settle();
    expect(flushed).toHaveBeenCalled();
  });

  it('a failed write is reported, and the next flush writes everything again', async () => {
    const binding = fakeBinding();
    const onError = jest.fn();
    const storage = createDesktopStorage({ a: '1' }, binding.write, onError);

    storage.setItem('b', '2');
    const first = storage.flush();
    await settle();
    binding.writes[0].finish({ success: false, error: 'file-write-failed' });
    await first;
    expect(onError).toHaveBeenCalledWith('file-write-failed');
    // Memory keeps the change
    expect(storage.getItem('b')).toBe('2');

    const second = storage.flush();
    await settle();
    expect(binding.write).toHaveBeenCalledTimes(2);
    expect(binding.values(1)).toEqual({ a: '1', b: '2' });
    binding.writes[1].finish();
    await second;

    // Written: nothing pending any more
    await storage.flush();
    expect(binding.write).toHaveBeenCalledTimes(2);
  });

  it('a binding that rejects is reported, and flush still resolves', async () => {
    const binding = fakeBinding();
    const onError = jest.fn();
    const storage = createDesktopStorage({}, binding.write, onError);

    storage.setItem('a', '1');
    const flushed = storage.flush();
    await settle();
    binding.writes[0].fail();
    await expect(flushed).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(new Error('binding failed'));
  });
});
