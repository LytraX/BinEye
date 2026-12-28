/**
 * The list's trailer and the number value in the page: what the engine writes
 * (engine/list.h, core/number.h) read back; a list of another version or item type, and a number of
 * a kind this BinEye doesn't know (2, the reserved decimal), refused
 */
import { entryOffset, itemRange, LIST_TRAILER, readListTrailer } from './list-value';
import { numberValueText, readNumber } from './number-value';

function trailer(o: {
  type?: number;
  version?: number;
  flags?: number;
  count: number;
  indexOffset: number;
  stride?: number;
  base?: number;
  last?: number;
  skipped?: number;
  first?: number;
}): Uint8Array {
  const t = new Uint8Array(LIST_TRAILER);
  t.set([0x42, 0x4d, 0x4c, 0x31]);
  const v = new DataView(t.buffer);
  v.setUint16(4, o.version ?? 1, true);
  t[6] = o.type ?? 2;
  t[7] = o.flags ?? 0;
  v.setBigUint64(8, BigInt(o.count), true);
  v.setBigUint64(16, BigInt(o.indexOffset), true);
  v.setBigUint64(24, BigInt(o.stride ?? 0), true);
  v.setBigUint64(32, BigInt(o.base ?? 0), true);
  v.setBigUint64(40, BigInt(o.last ?? 0), true);
  v.setBigUint64(48, BigInt(o.skipped ?? 0), true);
  v.setBigUint64(56, BigInt(o.first ?? 0), true);
  return t;
}

describe('the list trailer', () => {
  it('reads an indexed list, and an item from its index entry', () => {
    // 3 items in 10 bytes of payload, then 48 bytes of index
    const info = readListTrailer(
      trailer({ count: 3, indexOffset: 10, flags: 1, skipped: 2, first: 4 }),
      10 + 48 + 64
    );
    expect(info).toMatchObject({
      item: 'text',
      source: true,
      count: 3,
      skipped: 2,
      firstSkipped: 4,
    });
    if (!info) return;
    expect(entryOffset(info, 2)).toBe(10 + 32);
    const e = new Uint8Array(16);
    new DataView(e.buffer).setBigUint64(0, 7n, true);
    new DataView(e.buffer).setBigUint64(8, 3n, true);
    expect(itemRange(info, 2, e)).toEqual({ offset: 7, length: 3 });
    expect(itemRange(info, 3, e)).toBeNull();
  });

  it('reads a stride (no index): the last item shorter', () => {
    const info = readListTrailer(
      trailer({ type: 1, count: 3, indexOffset: 10, stride: 4, last: 2 }),
      10 + 64
    );
    expect(info?.item).toBe('bytes');
    if (!info) return;
    expect(entryOffset(info, 1)).toBeNull();
    expect(itemRange(info, 1)).toEqual({ offset: 4, length: 4 });
    expect(itemRange(info, 2)).toEqual({ offset: 8, length: 2 });
  });

  it('refuses another magic, version, item type, or sizes that don’t add up', () => {
    const ok = trailer({ count: 0, indexOffset: 0 });
    expect(readListTrailer(ok, 64)).not.toBeNull();
    expect(readListTrailer(trailer({ count: 0, indexOffset: 0, version: 2 }), 64)).toBeNull();
    expect(readListTrailer(trailer({ count: 0, indexOffset: 0, type: 6 }), 64)).toBeNull();
    expect(readListTrailer(trailer({ count: 0, indexOffset: 0, type: 5 }), 64)?.item).toBe('image');
    expect(readListTrailer(trailer({ count: 1, indexOffset: 0 }), 64)).toBeNull();
    const bad = ok.slice();
    bad[0] = 0;
    expect(readListTrailer(bad, 64)).toBeNull();
  });
});

describe('the number value', () => {
  it('reads integers at their width and sign, and a binary64', () => {
    expect(numberValueText(new Uint8Array([0, 0, 8, 0, 200]))).toBe('200');
    expect(numberValueText(new Uint8Array([0, 1, 8, 0, 0xff]))).toBe('-1');
    expect(readNumber(new Uint8Array([0, 1, 16, 0, 0x38, 0xff]))).toMatchObject({
      kind: 'integer',
      value: -200n,
      width: 16,
      signed: true,
    });
    const floatText = (value: number) => {
      const f = new Uint8Array(12);
      f.set([1, 1, 64, 0]);
      new DataView(f.buffer).setFloat64(4, value, true);
      return numberValueText(f);
    };
    // A whole float isn't the integer of its digits
    expect([19.99, 20, -3, -0, 1e21].map(floatText)).toEqual([
      '19.99',
      '20.0',
      '-3.0',
      '-0.0',
      '1e+21',
    ]);
  });

  it('refuses a kind it doesn’t know: 2 is the reserved decimal, never read as another', () => {
    const decimal = new Uint8Array([2, 0, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(readNumber(decimal)).toEqual({ kind: 'unknownKind', code: 2 });
    expect(numberValueText(decimal)).toBeNull();
    expect(readNumber(new Uint8Array([9, 0, 8, 0, 1]))).toEqual({ kind: 'unknownKind', code: 9 });
    // A head that doesn't fit its bytes
    expect(readNumber(new Uint8Array([0, 0, 24, 0, 1, 2, 3]))).toBeNull();
    expect(readNumber(new Uint8Array([1, 1, 32, 0, 0, 0, 0, 0]))).toBeNull();
  });
});
