import fs from 'node:fs';
import path from 'node:path';
import {
  decodeTrailer,
  FIELD_STYLE,
  FIELD_TYPE,
  FORMAT,
  inputSize,
  isComputedField,
  ITEM_SIZE,
  keyTextOf,
  numberJsonOf,
  recordItemOf,
  textOf,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
} from './record';
import { engineShortest, fieldInteger, fieldNonFiniteText } from './fields-text';

/**
 * A small Fields record laid out as record.h says: an input of `input`, a block of names (each
 * JSON-quoted), no tables, one computed value; then the items and the trailer. The root holds a
 * u16be `n`, a computed `k` and a bytes field `rho`.
 */
function fieldsRecord(input: Uint8Array) {
  const names = new TextEncoder().encode('"n""k""rho"');
  const computed = new Uint8Array(8);
  new DataView(computed.buffer).setBigInt64(0, -5n, true);
  const namesAt = input.length;
  const tablesAt = namesAt + names.length;
  const computedAt = tablesAt;
  const itemsOffset = computedAt + 8;
  const items = new Uint8Array(4 * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  const item = (
    i: number,
    kind: number,
    style: number,
    offset: number,
    length: number,
    key: [number, number] | null,
    count = 0,
    first = 0
  ) => {
    const at = i * ITEM_SIZE;
    items[at] = kind;
    iv.setUint32(at + 2, offset, true);
    iv.setUint32(at + 8, length, true);
    iv.setUint16(at + 14, style, true);
    iv.setUint32(at + 16, count, true);
    iv.setUint32(at + 20, first, true);
    if (key) {
      iv.setUint32(at + 24, key[0], true);
      iv.setUint32(at + 28, key[1], true);
    }
  };
  item(0, 3, FIELD_TYPE.u16be, 0, 2, [0, 3]);
  item(1, 3, FIELD_TYPE.i64le | FIELD_STYLE.computed, computedAt, 8, [3, 3]);
  item(2, 4, FIELD_TYPE.bytes | FIELD_STYLE.at, 2, 3, [6, 5]);
  item(3, 6, 0, 0, input.length, null, 3, 0);
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, 4, true);
  tv.setUint32(16, 3, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, namesAt, true);
  tv.setUint32(48, tablesAt, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(input);
  all.set(names, namesAt);
  all.set(computed, computedAt);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

describe('a Fields record (format 8)', () => {
  const input = new Uint8Array([0x12, 0x34, 0xab, 0xcd, 0xef]);
  const rec = fieldsRecord(input);
  const decoded = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
  if (!decoded) throw new Error('the record has no trailer');
  const t = decoded;

  it('reads its trailer: its block between its input and its items', () => {
    expect(t).toMatchObject({ format: 8, version: 2, namesAt: 5, tablesAt: 16, tables: 0 });
    expect(inputSize(t)).toBe(5);
    const bad = rec.slice(rec.length - TRAILER_SIZE);
    new DataView(bad.buffer).setUint32(48, 99999, true);
    expect(decodeTrailer(bad)).toBeNull();
  });

  it('reads each item: its name from the block, its value by its type', () => {
    const items = [0, 1, 2].map(i => recordItemOf(rec, t.itemsOffset + i * ITEM_SIZE, t));
    const at = (o: number, n: number) => rec.subarray(o, o + n);
    expect(items.map(it => keyTextOf(it, at(it.keyOffset, it.keyLength)))).toEqual([
      'n',
      'k',
      'rho',
    ]);
    expect(numberJsonOf(items[0], at(items[0].offset, 2))).toBe('4660');
    expect(numberJsonOf(items[1], at(items[1].offset, 8))).toBe('-5');
    expect(isComputedField(items[1])).toBe(true);
    expect(isComputedField(items[0])).toBe(false);
    expect(textOf(items[2], at(2, 3))).toBe('abcdef');
    expect(items[2].style & FIELD_STYLE.at).toBe(FIELD_STYLE.at);
    expect(items[2].table).toBe(0);
  });

  it('reads integers whole at every width, signed or not', () => {
    const ff = new Uint8Array(8).fill(0xff);
    expect(fieldInteger(FIELD_TYPE.u64le, ff)).toBe(18446744073709551615n);
    expect(fieldInteger(FIELD_TYPE.i64be, ff)).toBe(-1n);
    expect(fieldInteger(FIELD_TYPE.i16le, new Uint8Array([0x00, 0x80]))).toBe(-32768n);
    expect(fieldInteger(FIELD_TYPE.u32be, new Uint8Array([1, 2, 3, 4]))).toBe(0x01020304n);
  });

  it('reads a bit field: its bits of its bytes, as the engine reads them', () => {
    // `n`'s bytes (0x1234, u16be) as a bit field: 8 bits from bit 4, 0x23
    const bits = rec.slice();
    const at = t.itemsOffset;
    new DataView(bits.buffer).setUint16(at + 14, FIELD_TYPE.u16be | FIELD_STYLE.bits, true);
    bits[at + 20] = 4;
    bits[at + 21] = 8;
    const it = recordItemOf(bits, at, t);
    expect(numberJsonOf(it, bits.subarray(0, 2))).toBe('35');
    // Bits past its bytes' integer: not a bit field, its integer whole
    bits[at + 21] = 13;
    const whole = recordItemOf(bits, at, t);
    expect(whole.style & FIELD_STYLE.bits).toBe(0);
    expect(numberJsonOf(whole, bits.subarray(0, 2))).toBe('4660');
  });

  it('reads LEB128, unsigned and signed, ten bytes at most', () => {
    const leb = (type: number, b: number[]) => fieldInteger(type, new Uint8Array(b));
    expect(leb(FIELD_TYPE.uleb128, [0xe5, 0x8e, 0x26])).toBe(624485n);
    expect(leb(FIELD_TYPE.sleb128, [0xc0, 0xbb, 0x78])).toBe(-123456n);
    expect(leb(FIELD_TYPE.sleb128, [0x7f])).toBe(-1n);
    expect(leb(FIELD_TYPE.uleb128, [0x80, 0x00])).toBe(0n);
    const max = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
    expect(leb(FIELD_TYPE.uleb128, max)).toBe(18446744073709551615n);
    const min = [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x7f];
    expect(leb(FIELD_TYPE.sleb128, min)).toBe(-9223372036854775808n);
  });

  it('reads text in each encoding, a malformed unit as U+FFFD', () => {
    expect(textOf({ ...base(), style: FIELD_TYPE.ascii }, new Uint8Array([0x41, 0x80]))).toBe(
      'A\uFFFD'
    );
    expect(textOf({ ...base(), style: FIELD_TYPE.latin1 }, new Uint8Array([0xe9]))).toBe('é');
    expect(textOf({ ...base(), style: FIELD_TYPE.utf8 }, new Uint8Array([0xe2, 0x82]))).toBe(
      '\uFFFD'
    );
    expect(
      textOf({ ...base(), style: FIELD_TYPE.utf16be }, new Uint8Array([0xd8, 0x3d, 0xde, 0x00]))
    ).toBe('\u{1F600}');
    expect(textOf({ ...base(), style: FIELD_TYPE.utf16le }, new Uint8Array([0x00, 0xdc]))).toBe(
      '\uFFFD'
    );
  });

  it('keeps a leading U+FEFF, as the engine does', () => {
    const bom = (style: number, b: number[]) => textOf({ ...base(), style }, new Uint8Array(b));
    expect(bom(FIELD_TYPE.utf8, [0xef, 0xbb, 0xbf, 0x41])).toBe('\uFEFFA');
    expect(bom(FIELD_TYPE.utf16le, [0xff, 0xfe, 0x41, 0x00])).toBe('\uFEFFA');
    expect(bom(FIELD_TYPE.utf16be, [0xfe, 0xff, 0x00, 0x41])).toBe('\uFEFFA');
  });
});

/** A Fields leaf with no name, for its value's reading alone */
function base() {
  return {
    kind: 'string' as const,
    flags: 0,
    style: 0,
    format: FORMAT.fields,
    offset: 0,
    length: 0,
    count: 0,
    first: 0,
    keyDelta: 0,
    keyLength: 0,
    keyOffset: 0,
    attrs: 0,
  };
}

describe('a float by the engine’s shortest rule', () => {
  // The engine's own vectors (floats-oracle.py's): the same text, binary64 by binary64
  const vectors = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '../../../../cpp/bitsmixer/tests/floats-vectors.json'),
      'utf8'
    )
  ) as { format: { bits: string; shortest: string }[] };

  it('writes each finite value as the engine does', () => {
    let checked = 0;
    for (const v of vectors.format) {
      const x = new DataView(new Uint8Array(Buffer.from(v.bits, 'hex')).buffer).getFloat64(0);
      if (!Number.isFinite(x)) continue;
      expect([v.bits, engineShortest(x)]).toEqual([v.bits, v.shortest]);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('writes a float field by it, none for NaN', () => {
    const f32 = new Uint8Array([0x00, 0x00, 0xc0, 0x3f]);
    expect(numberJsonOf({ ...base(), kind: 'number', style: FIELD_TYPE.f32le }, f32)).toBe('1.5');
    const nan = new Uint8Array([0x7f, 0xf8, 0, 0, 0, 0, 0, 0]);
    expect(numberJsonOf({ ...base(), kind: 'number', style: FIELD_TYPE.f64be }, nan)).toBeNull();
  });

  it('gives NaN and the infinities in words from the value, both widths and ends', () => {
    const words = (style: number, b: number[]) => fieldNonFiniteText(style, new Uint8Array(b));
    expect(words(FIELD_TYPE.f32le, [0x00, 0x00, 0x80, 0xff])).toBe('-.inf');
    expect(words(FIELD_TYPE.f32be, [0x7f, 0x80, 0x00, 0x00])).toBe('.inf');
    expect(words(FIELD_TYPE.f32le, [0x00, 0x00, 0xc0, 0xff])).toBe('.nan');
    expect(words(FIELD_TYPE.f64le, [0, 0, 0, 0, 0, 0, 0xf8, 0x7f])).toBe('.nan');
    expect(words(FIELD_TYPE.f64be, [0xff, 0xf0, 0, 0, 0, 0, 0, 0])).toBe('-.inf');
    expect(words(FIELD_TYPE.f64be, [0x7f, 0xf0, 0, 0, 0, 0, 0, 0])).toBe('.inf');
  });
});
