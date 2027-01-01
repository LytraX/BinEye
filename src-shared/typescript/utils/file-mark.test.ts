import { fileMark, isOtherFile } from './file-mark';

const SAMPLE = 64 * 1024;
const bytes = (size: number, at = -1) => {
  const made = new Uint8Array(size).fill(7);
  if (at >= 0) made[at] = 8;
  return made;
};
/** A file with these bytes, and how many of them were read */
function held(content: Uint8Array, time: number | string = 1) {
  const reads = { bytes: 0 };
  const read = (at: number, length: number) => {
    reads.bytes += length;
    return Promise.resolve(content.subarray(at, at + length));
  };
  return { reads, file: { size: content.length, time, read } };
}
const mark = (content: Uint8Array, whole = false) => fileMark(held(content).file, null, whole);

it('reads nothing of a file whose size and time are those it was known by', async () => {
  const content = bytes(100);
  const was = await mark(content);
  const { file, reads } = held(content);
  expect(await fileMark(file, was)).toBe(was);
  expect(reads.bytes).toBe(0);
  const later = held(content, 2);
  const now = await fileMark(later.file, was);
  expect(later.reads.bytes).toBe(100);
  expect(now).not.toBe(was);
  expect(isOtherFile(was, now)).toBe(false);
});

it.each([
  ['its contents', bytes(100, 50)],
  ['its size', bytes(101)],
])('a file with another of %s is another', async (_, other) => {
  expect(isOtherFile(await mark(bytes(100)), await mark(other))).toBe(true);
});

it('reads the first, the middle and the last 64 KiB of a large file, or the whole of it', async () => {
  const size = 10 * SAMPLE;
  const was = await mark(bytes(size));
  const { file, reads } = held(bytes(size));
  await fileMark(file);
  expect(reads.bytes).toBe(3 * SAMPLE);
  for (const at of [0, size / 2, size - 1])
    expect(isOtherFile(was, await mark(bytes(size, at)))).toBe(true);
  expect(isOtherFile(was, await mark(bytes(size, 2 * SAMPLE)))).toBe(false);
  const whole = [await mark(bytes(size), true), await mark(bytes(size, 2 * SAMPLE), true)] as const;
  expect(isOtherFile(...whole)).toBe(true);
});

it('a file that is gone, or of which nothing is known, is no other', async () => {
  const was = await mark(bytes(5));
  expect([isOtherFile(was, null), isOtherFile(null, was), isOtherFile(undefined, was)]).toEqual([
    false,
    false,
    false,
  ]);
});
