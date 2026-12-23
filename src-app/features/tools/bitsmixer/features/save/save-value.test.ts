import { SAVE_CHUNK, saveBlocked, writeInStretches } from './save-value';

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

describe('Save the data as a file…: the stretches the engine writes', () => {
  /** A value of `size` bytes whose stretches take `ms` each, by a clock of its own */
  function engine(size: number, ms = 1000) {
    let clock = 0;
    const asked: { at: number; length: number; last: boolean }[] = [];
    const wrote: number[] = [];
    return {
      asked,
      wrote,
      save: (known: boolean) =>
        writeInStretches(
          (at, length, last) => {
            asked.push({ at, length, last });
            clock += ms;
            return Promise.resolve(Math.min(length, size - at));
          },
          known ? size : null,
          n => wrote.push(n),
          () => clock
        ),
    };
  }
  const MIB = SAVE_CHUNK;

  it('asks each stretch at the end of the one before, and ends the file', async () => {
    const e = engine(2 * MIB + 5);
    expect(await e.save(true)).toBe(2 * MIB + 5);
    expect(e.asked).toEqual([
      { at: 0, length: MIB, last: false },
      { at: MIB, length: MIB, last: false },
      { at: 2 * MIB, length: 5, last: false },
      { at: 2 * MIB + 5, length: 0, last: true },
    ]);
    expect(e.wrote).toEqual([MIB, 2 * MIB, 2 * MIB + 5]);
  });

  it('stops at the first short stretch when the size isn’t known', async () => {
    const e = engine(2 * MIB);
    expect(await e.save(false)).toBe(2 * MIB);
    expect(e.asked.map(a => a.at)).toEqual([0, MIB, 2 * MIB, 2 * MIB]);
    expect(e.asked.map(a => a.last)).toEqual([false, false, false, true]);
  });

  it('asks nothing of an empty value but the file’s end', async () => {
    const e = engine(0);
    expect(await e.save(true)).toBe(0);
    expect(e.asked).toEqual([{ at: 0, length: 0, last: true }]);
  });

  it('takes longer stretches while they are quick, up to 16 MiB, and shorter ones once slow', async () => {
    const quick = engine(64 * MIB, 10);
    await quick.save(true);
    expect(quick.asked.map(a => a.length / MIB)).toEqual([1, 2, 4, 8, 16, 16, 16, 1, 0]);
    let clock = 0;
    const lengths: number[] = [];
    await writeInStretches(
      (at, length) => {
        if (length) lengths.push(length / MIB);
        clock += at < 7 * MIB ? 10 : 500;
        return Promise.resolve(length);
      },
      24 * MIB,
      undefined,
      () => clock
    );
    expect(lengths).toEqual([1, 2, 4, 8, 4, 2, 1, 1, 1]);
  });

  it('leaves the file unended when a stretch fails', async () => {
    const asked: boolean[] = [];
    const failing = writeInStretches((at, length, last) => {
      asked.push(last);
      return at ? Promise.reject(new Error('disk')) : Promise.resolve(length);
    }, 10 * MIB);
    await expect(failing).rejects.toThrow('disk');
    expect(asked).toEqual([false, false]);
  });
});
