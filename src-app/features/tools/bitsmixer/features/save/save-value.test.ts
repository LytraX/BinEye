import { copyInChunks, saveBlocked } from './save-value';

describe('Save the data as a file…: greyed with a reason', () => {
  const ok = { wired: true, missingInput: false, cancelled: false, failed: false };
  it('needs a value that didn’t fail', () => {
    expect(saveBlocked(ok)).toBeNull();
    expect(saveBlocked({ ...ok, wired: false })).toBe('noValue');
    expect(saveBlocked({ ...ok, missingInput: true })).toBe('noValue');
    expect(saveBlocked({ ...ok, cancelled: true })).toBe('cancelled');
    expect(saveBlocked({ ...ok, failed: true })).toBe('failed');
  });
});

describe('Save the data as a file…: the chunked write', () => {
  /** A value of `size` bytes (each its offset's low byte) and a writer that records each write */
  function stub(size: number, knownSize: boolean) {
    const value = Uint8Array.from({ length: size }, (_, i) => i & 255);
    const reads: [number, number][] = [];
    const writes: { at: number; length: number; last: boolean }[] = [];
    const file = new Uint8Array(size);
    let held = 0;
    let most = 0;
    const read = (offset: number, length: number) => {
      reads.push([offset, length]);
      const w = value.slice(offset, Math.min(size, offset + length));
      held += w.length;
      most = Math.max(most, held);
      return Promise.resolve(w);
    };
    const write = (at: number, bytes: Uint8Array, last: boolean) => {
      writes.push({ at, length: bytes.length, last });
      file.set(bytes, at);
      held -= bytes.length;
      return Promise.resolve();
    };
    return {
      value,
      reads,
      writes,
      file,
      read,
      write,
      size: knownSize ? size : null,
      most: () => most,
    };
  }

  it('writes each window at its offset before reading the next, and ends the file', async () => {
    const s = stub(10_000, true);
    const n = await copyInChunks(s.read, s.write, s.size, null, 4096);
    expect(n).toBe(10_000);
    expect(s.file).toEqual(s.value);
    expect(s.reads).toEqual([
      [0, 4096],
      [4096, 4096],
      [8192, 1808],
    ]);
    expect(s.writes.map(w => w.at)).toEqual([0, 4096, 8192, 10_000]);
    expect(s.writes.at(-1)).toEqual({ at: 10_000, length: 0, last: true });
    // At most one window is held at a time
    expect(s.most()).toBe(4096);
  });

  it('stops at the first short window when the size isn’t known', async () => {
    const s = stub(8192, false);
    await copyInChunks(s.read, s.write, s.size, null, 4096);
    expect(s.reads).toEqual([
      [0, 4096],
      [4096, 4096],
      [8192, 4096],
    ]);
    expect(s.file).toEqual(s.value);
    expect(s.writes.filter(w => w.last)).toEqual([{ at: 8192, length: 0, last: true }]);
  });

  it('writes the window already read first, without reading it again', async () => {
    const s = stub(6000, true);
    await copyInChunks(s.read, s.write, s.size, s.value.slice(0, 4096), 4096);
    expect(s.reads).toEqual([[4096, 1904]]);
    expect(s.file).toEqual(s.value);
  });

  it('empties the file for an empty value', async () => {
    const s = stub(0, true);
    expect(await copyInChunks(s.read, s.write, s.size, new Uint8Array(0), 4096)).toBe(0);
    expect(s.writes).toEqual([{ at: 0, length: 0, last: true }]);
  });

  it('stops when the save is cancelled', async () => {
    const s = stub(10_000, true);
    let n = 0;
    await expect(copyInChunks(s.read, s.write, s.size, null, 4096, () => ++n > 2)).rejects.toThrow(
      'cancelled'
    );
    expect(s.writes.some(w => w.last)).toBe(false);
  });
});
