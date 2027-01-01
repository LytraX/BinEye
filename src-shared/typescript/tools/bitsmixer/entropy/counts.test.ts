import '@shared/i18n/init';
import i18n from 'i18next';
import { LIST_ENTRY, LIST_TRAILER, readListTrailer } from '../list-value';
import { asTr } from '../tr';
import { barsOf, countsOf, countText, type Counts } from './counts';

/** An integer as the engine writes it: its width's flag byte, its width, its two's complement */
function integer(value: bigint, bits = 64, flags = value < 0n ? 1 : 0): Uint8Array {
  const item = new Uint8Array(4 + bits / 8);
  item.set([0, flags, bits & 255, bits >> 8]);
  let rest = BigInt.asUintN(bits, value);
  for (let i = 4; i < item.length; i++, rest >>= 8n) item[i] = Number(rest & 255n);
  return item;
}

function float(value: number): Uint8Array {
  const item = new Uint8Array(12);
  item.set([1, 1, 64, 0]);
  new DataView(item.buffer).setFloat64(4, value, true);
  return item;
}

/** A list of numbers of any lengths: the items, an index entry for each, the trailer */
function read(items: Uint8Array[]): Counts {
  const payload = items.reduce((sum, item) => sum + item.length, 0);
  const size = payload + items.length * LIST_ENTRY + LIST_TRAILER;
  const list = new Uint8Array(size);
  const view = new DataView(list.buffer);
  let at = 0;
  items.forEach((item, i) => {
    list.set(item, at);
    view.setBigUint64(payload + i * LIST_ENTRY, BigInt(at), true);
    view.setBigUint64(payload + i * LIST_ENTRY + 8, BigInt(item.length), true);
    at += item.length;
  });
  const trailer = size - LIST_TRAILER;
  list.set([0x42, 0x4d, 0x4c, 0x31, 1, 0, 3], trailer);
  view.setBigUint64(trailer + 8, BigInt(items.length), true);
  view.setBigUint64(trailer + 16, BigInt(payload), true);
  const info = readListTrailer(list.subarray(trailer), size);
  if (!info) throw new Error('not a list');
  return countsOf(info, list);
}

/** 256 numbers, 0 but where `at` says otherwise */
const numbers = (at: Record<number, Uint8Array>) =>
  Array.from({ length: 256 }, (_, i) => at[i] ?? integer(0n, 8));
const words = (counts: Counts) =>
  counts.problem && asTr(i18n.t)(counts.problem.key, counts.problem.values);

describe('counts wired into an Entropy view', () => {
  it('are read at any width, whole floats too', () => {
    const { counts } = read(
      numbers({
        0: integer(7n, 8),
        1: integer(70000n, 32),
        128: float(3),
        255: integer(1n << 100n, 128),
      })
    );
    expect(counts?.[0]).toBe(7n);
    expect(counts?.[1]).toBe(70000n);
    expect(counts?.[128]).toBe(3n);
    expect(counts?.[255]).toBe(1n << 100n);
    expect(counts?.[2]).toBe(0n);
  });

  it('are said to be something else when they are', () => {
    expect(words(read([integer(1n), integer(2n)]))).toBe(
      'The graph takes a list of 256 counts, one for each value from 0x00 to 0xFF. This list’s length is 2'
    );
    expect(words(read([]))).toMatch(/length is 0$/);
    expect(words(read(Array.from({ length: 1000 }, () => integer(1n, 8))))).toMatch(/is 1,000$/);
    const rest = 'which isn’t a count: a whole number, 0 or more';
    expect(words(read(numbers({ 10: integer(-3n, 8) })))).toBe(`0x0A has -3, ${rest}`);
    expect(words(read(numbers({ 255: float(0.5) })))).toBe(`0xFF has 0.5, ${rest}`);
    expect(words(read(numbers({ 0: float(NaN) })))).toBe(`0x00 has NaN, ${rest}`);
    expect(words(read(numbers({ 0: float(Infinity) })))).toBe(`0x00 has Infinity, ${rest}`);
    // A long one is cut
    expect(words(read(numbers({ 0: integer(-(10n ** 40n), 256) })))).toBe(
      `0x00 has -${'1'.padEnd(23, '0')}…, ${rest}`
    );
    expect(words(read(numbers({})))).toBe('All 256 counts are 0');
  });

  it('are drawn against the largest, however large it is', () => {
    const bars = barsOf([0n, 1n << 1000n, 1n << 999n, 1n]);
    expect(bars.slice(0, 3)).toEqual([0, 1, 0.5]);
    // One that is there is never none
    expect(bars[3]).toBeGreaterThan(0);
    expect(barsOf([3n, 4n])).toEqual([0.75, 1]);
  });

  it('are written whole past 2^53, with their share, and with no character', () => {
    const t = asTr(i18n.t);
    expect(countText([9007199254740993n], 0, t)).toBe('0x00: 9,007,199,254,740,993 (100.0 %)');
    const counts = Array<bigint>(256).fill(0n);
    counts[0x41] = 1n;
    counts[0x42] = 3n;
    expect(countText(counts, 0x41, t)).toBe('0x41: 1 (25.0 %)');
    expect(countText(counts, 0x43, t)).toBe('0x43: 0 (0.0 %)');
  });
});
