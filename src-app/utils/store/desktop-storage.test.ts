/**
 * The desktop storage (desktop-storage.ts) with a fake `writeStorage` binding: reads from memory,
 * coalesced writes, writes one at a time, flush, failed writes, and other windows' writes taken
 * in.
 */
import type { HostStorageRead, StorageWriteResult } from '@shared/host/bindings';
import { createDesktopStorage } from './desktop-storage';

/** A fake binding whose writes finish when the test says so */
function fakeBinding() {
  const writes: {
    json: string;
    finish: (result?: StorageWriteResult) => void;
    fail: () => void;
  }[] = [];
  const write = jest.fn(
    (json: string) =>
      new Promise<StorageWriteResult>((resolve, reject) => {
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
    const storage = createDesktopStorage({ a: '1' }, binding.write, { onError });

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
    const storage = createDesktopStorage({}, binding.write, { onError });

    storage.setItem('a', '1');
    const flushed = storage.flush();
    await settle();
    binding.writes[0].fail();
    await expect(flushed).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(new Error('binding failed'));
  });

  it("a refresh takes in other windows' keys, and keeps the ones changed here and not written", async () => {
    const binding = fakeBinding();
    const file = diskFile({ a: '1', b: '2', c: '3' });
    const storage = createDesktopStorage(file.content(), binding.write, file.options());
    const taken: string[][] = [];
    storage.onTakenIn(keys => taken.push(keys));

    storage.setItem('a', 'mine');
    file.set({ a: 'theirs', b: 'theirs', d: 'new' });
    expect(storage.refresh().sort()).toEqual(['b', 'c', 'd']);
    expect(taken).toEqual([['b', 'c', 'd']]);
    expect([storage.getItem('a'), storage.getItem('b'), storage.getItem('c')]).toEqual([
      'mine',
      'theirs',
      null,
    ]);

    // Written: the key is this window's no more, and the next refresh takes it in
    jest.advanceTimersByTime(0);
    await settle();
    binding.writes[0].finish();
    await settle();
    file.set({ ...file.content(), a: 'later' });
    expect(storage.refresh()).toEqual(['a']);
  });

  it('a write first takes in what other windows wrote, so it never puts back an old copy', async () => {
    const binding = fakeBinding();
    const file = diskFile({ words: 'w1', bm: 'b1' });
    const storage = createDesktopStorage(file.content(), binding.write, file.options());
    const taken: string[][] = [];
    storage.onTakenIn(keys => taken.push(keys));

    file.set({ words: 'w1', bm: 'b2' });
    storage.setItem('words', 'w2');
    jest.advanceTimersByTime(0);
    await settle();
    expect(binding.values(0)).toEqual({ words: 'w2', bm: 'b2' });
    expect(taken).toEqual([['bm']]);
  });

  describe('a value other windows change too (update)', () => {
    const also = (word: string) => (value: string | null) => (value ? `${value} ${word}` : word);

    it('gets its change again on what another window wrote, each change once', async () => {
      const binding = fakeBinding();
      const file = diskFile({ list: 'a' });
      const storage = createDesktopStorage(file.content(), binding.write, file.options());
      const taken: string[][] = [];
      storage.onTakenIn(keys => taken.push(keys));

      storage.update('list', also('mine'));
      file.set({ list: 'a theirs' });
      jest.advanceTimersByTime(0);
      await settle();
      expect(binding.values(0)).toEqual({ list: 'a theirs mine' });
      expect(taken).toEqual([['list']]);

      // Changed again while the write runs: only that change is still to be written
      storage.update('list', also('later'));
      binding.writes[0].finish({ success: true, data: file.write(binding.values(0)) } as never);
      await settle();
      file.set({ list: 'cleared' });
      storage.refresh();
      expect(storage.getItem('list')).toBe('cleared later');
    });

    it('is this window’s once it is set whole', () => {
      const binding = fakeBinding();
      const file = diskFile({ list: 'a' });
      const storage = createDesktopStorage(file.content(), binding.write, file.options());
      storage.update('list', also('b'));
      storage.setItem('list', 'set');
      storage.update('list', also('c'));
      file.set({ list: 'theirs' });
      storage.refresh();
      expect(storage.getItem('list')).toBe('set c');
    });

    it('and one that changes nothing writes nothing', () => {
      const binding = fakeBinding();
      const storage = createDesktopStorage({ list: 'a' }, binding.write);
      storage.update('list', value => value);
      jest.advanceTimersByTime(10);
      expect(binding.write).not.toHaveBeenCalled();
    });
  });

  it('a write another window’s came before is made again on what that one wrote', async () => {
    const file = diskFile({ words: 'w1', bm: 'b1' });
    let between: (() => void) | null = () => file.set({ words: 'w1', bm: 'b2' });
    const onError = jest.fn();
    const storage = createDesktopStorage(
      file.content(),
      (json, since) => {
        between?.();
        between = null;
        if (since !== file.options().stamp)
          return Promise.resolve({ success: false, error: 'file-changed' });
        return Promise.resolve({ success: true, data: file.write(JSON.parse(json)) });
      },
      { ...file.options(), onError }
    );
    storage.setItem('words', 'w2');
    await storage.flush();
    expect(file.content()).toEqual({ words: 'w2', bm: 'b2' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('a file gone (deleted, or unreadable and kept aside) takes in nothing; the next write puts all back', async () => {
    const binding = fakeBinding();
    const file = diskFile({ session: 'the session', 'tool-bitsmixer-settings': '{"version":1}' });
    const storage = createDesktopStorage(file.content(), binding.write, file.options());

    file.set(null);
    // The window gets the focus: nothing to take in
    expect(storage.refresh()).toEqual([]);
    expect(storage.getItem('session')).toBe('the session');
    // An edit: its write still holds the session
    storage.setItem('words', 'an edit');
    jest.advanceTimersByTime(0);
    await settle();
    expect(binding.values(0)).toEqual({
      session: 'the session',
      'tool-bitsmixer-settings': '{"version":1}',
      words: 'an edit',
    });
  });

  it('reads the file only when its stamp moved since this window last read or wrote it', async () => {
    const binding = fakeBinding();
    const file = diskFile({ a: '1' });
    const storage = createDesktopStorage(file.content(), binding.write, file.options());

    storage.refresh();
    storage.refresh();
    expect(file.reads()).toBe(0);
    file.set({ a: '2' });
    expect(storage.refresh()).toEqual(['a']);
    expect(storage.refresh()).toEqual([]);
    expect(file.reads()).toBe(1);

    // Its own write: the stamp the host answers is the one the next read compares
    storage.setItem('a', '3');
    jest.advanceTimersByTime(0);
    await settle();
    binding.writes[0].finish({ success: true, data: file.write(binding.values(0)) } as never);
    await settle();
    storage.refresh();
    expect(file.reads()).toBe(1);
  });
});

/** The storage file as the host reads it: its content (null: no file) and its change stamp */
function diskFile(initial: Record<string, string> | null) {
  let content = initial;
  let stamp = 1;
  let reads = 0;
  return {
    content: () => ({ ...(content ?? {}) }),
    set(next: Record<string, string> | null) {
      content = next;
      stamp++;
    },
    /** Another write, as the host does it: the new stamp */
    write(next: unknown) {
      content = next as Record<string, string>;
      return String(++stamp);
    },
    reads: () => reads,
    options: () => ({
      stamp: String(stamp),
      read: (since: string | null): HostStorageRead => {
        if (content === null) return { status: 'none' };
        if (since === String(stamp)) return { status: 'unchanged' };
        reads++;
        return { status: 'changed', storage: { ...content }, stamp: String(stamp) };
      },
    }),
  };
}
