/**
 * A Fields record's values (record format 8, the engine's `record/fields.h`): what a format
 * description read, each leaf a range of the input with a type that says how its bytes are read.
 * The item's style holds the type (bits 0..4) and its marks; a leaf's bytes 16..19 its enum or
 * flags table. The engine's own reader (`fieldText`, `fieldNumberText`) gives the same texts:
 * - text in UTF-8, a byte that isn't the encoding's (or a lone surrogate) as U+FFFD;
 * - plain bytes in lowercase hex;
 * - an integer in decimal, whole at every width (BigInt past 2^53);
 * - a float by the engine's shortest rule (std::to_chars's: fixed or scientific, whichever is
 *   shorter, fixed on a tie, an exponent of at least two digits); none for NaN and the infinities.
 */

/** A field's type (bits 0..4 of its style), as record.h's field::Type */
export const FIELD_TYPE = {
  none: 0,
  u8: 1,
  i8: 2,
  u16le: 3,
  u16be: 4,
  i16le: 5,
  i16be: 6,
  u32le: 7,
  u32be: 8,
  i32le: 9,
  i32be: 10,
  u64le: 11,
  u64be: 12,
  i64le: 13,
  i64be: 14,
  f32le: 15,
  f32be: 16,
  f64le: 17,
  f64be: 18,
  ascii: 19,
  latin1: 20,
  utf8: 21,
  utf16le: 22,
  utf16be: 23,
  bytes: 24,
  /** LEB128, 1 to 10 bytes: a 64-bit integer, unsigned or signed */
  uleb128: 25,
  sleb128: 26,
} as const;

/** A field's marks, in its style */
export const FIELD_STYLE = {
  typeMask: 31,
  /** A `let`: its value is in the record's block (an integer), not read from the input */
  computed: 1 << 5,
  /** A data error stopped the parse inside it */
  partial: 1 << 6,
  /** Read at an offset (`at`), not in sequence */
  at: 1 << 7,
  /** A string that ended at a zero (the zero isn't in its range) */
  zeroEnded: 1 << 8,
  /** A container with a field read at an offset inside it, wherever its own range is */
  holdsAt: 1 << 9,
  /**
   * A bit field: its value is some bits of its bytes' unsigned integer. The item's byte 20 holds
   * their shift and byte 21 their count; the page's reader keeps them in the style, above its
   * 16 bits (fieldBitShift, fieldBitCount)
   */
  bits: 1 << 10,
} as const;

export const FIELD_STYLE_MASK =
  FIELD_STYLE.typeMask |
  FIELD_STYLE.computed |
  FIELD_STYLE.partial |
  FIELD_STYLE.at |
  FIELD_STYLE.zeroEnded |
  FIELD_STYLE.holdsAt |
  FIELD_STYLE.bits;

/** A bit field's shift and count, as the page's reader keeps them in its style */
export function fieldBitShift(style: number): number {
  return Math.floor(style / 0x10000) & 0xff;
}
export function fieldBitCount(style: number): number {
  return Math.floor(style / 0x1000000) & 0xff;
}
/** A style with a bit field's shift and count kept above its 16 bits */
export function withFieldBits(style: number, shift: number, count: number): number {
  return (style & 0xffff) + shift * 0x10000 + count * 0x1000000;
}

const NAMES = [
  '',
  'u8',
  'i8',
  'u16le',
  'u16be',
  'i16le',
  'i16be',
  'u32le',
  'u32be',
  'i32le',
  'i32be',
  'u64le',
  'u64be',
  'i64le',
  'i64be',
  'f32le',
  'f32be',
  'f64le',
  'f64be',
  'ascii',
  'latin1',
  'utf8',
  'utf16le',
  'utf16be',
  'bytes',
  'uleb128',
  'sleb128',
];

export function fieldType(style: number): number {
  return style & FIELD_STYLE.typeMask;
}

/** A type's name as a description writes it (`u32le`, `utf16be`, `bytes`) */
export function fieldTypeName(type: number): string {
  return NAMES[type] ?? '';
}

export function isIntegerField(type: number): boolean {
  return (
    (type >= FIELD_TYPE.u8 && type <= FIELD_TYPE.i64be) ||
    type === FIELD_TYPE.uleb128 ||
    type === FIELD_TYPE.sleb128
  );
}

export function isLebField(type: number): boolean {
  return type === FIELD_TYPE.uleb128 || type === FIELD_TYPE.sleb128;
}

export function isFloatField(type: number): boolean {
  return type >= FIELD_TYPE.f32le && type <= FIELD_TYPE.f64be;
}

export function isTextField(type: number): boolean {
  return type >= FIELD_TYPE.ascii && type <= FIELD_TYPE.utf16be;
}

/** A number type's width in bytes (0 for the others) */
export function fieldWidth(type: number): number {
  if (type === FIELD_TYPE.u8 || type === FIELD_TYPE.i8) return 1;
  if (type >= FIELD_TYPE.u16le && type <= FIELD_TYPE.i16be) return 2;
  if (type >= FIELD_TYPE.u32le && type <= FIELD_TYPE.i32be) return 4;
  if (type >= FIELD_TYPE.u64le && type <= FIELD_TYPE.i64be) return 8;
  if (type === FIELD_TYPE.f32le || type === FIELD_TYPE.f32be) return 4;
  if (type === FIELD_TYPE.f64le || type === FIELD_TYPE.f64be) return 8;
  // A LEB128's value, whatever its length
  if (isLebField(type)) return 8;
  return 0;
}

export function isSignedField(type: number): boolean {
  return (
    type === FIELD_TYPE.i8 ||
    type === FIELD_TYPE.i16le ||
    type === FIELD_TYPE.i16be ||
    type === FIELD_TYPE.i32le ||
    type === FIELD_TYPE.i32be ||
    type === FIELD_TYPE.i64le ||
    type === FIELD_TYPE.i64be ||
    type === FIELD_TYPE.sleb128
  );
}

/** Big-endian: the number types written `be`, and UTF-16BE */
export function isBigField(type: number): boolean {
  return (
    type === FIELD_TYPE.u16be ||
    type === FIELD_TYPE.i16be ||
    type === FIELD_TYPE.u32be ||
    type === FIELD_TYPE.i32be ||
    type === FIELD_TYPE.u64be ||
    type === FIELD_TYPE.i64be ||
    type === FIELD_TYPE.f32be ||
    type === FIELD_TYPE.f64be ||
    type === FIELD_TYPE.utf16be
  );
}

// A leading U+FEFF is the field's own character, kept as the engine keeps it
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
const utf16le = new TextDecoder('utf-16le', { ignoreBOM: true });
const utf16be = new TextDecoder('utf-16be', { ignoreBOM: true });

/** A text or bytes field's value from its bytes */
export function fieldText(style: number, raw: Uint8Array): string {
  const type = fieldType(style);
  switch (type) {
    case FIELD_TYPE.ascii: {
      let s = '';
      for (const b of raw) s += b < 0x80 ? String.fromCharCode(b) : '\uFFFD';
      return s;
    }
    case FIELD_TYPE.latin1: {
      let s = '';
      for (const b of raw) s += String.fromCharCode(b);
      return s;
    }
    case FIELD_TYPE.utf8:
      return utf8.decode(raw);
    case FIELD_TYPE.utf16le:
      return utf16le.decode(raw);
    case FIELD_TYPE.utf16be:
      return utf16be.decode(raw);
    case FIELD_TYPE.bytes: {
      let s = '';
      for (const b of raw) s += b.toString(16).padStart(2, '0');
      return s;
    }
    default:
      return '';
  }
}

/**
 * An integer field's value: unsigned, or a signed one's two's complement, whole; a LEB128 decoded;
 * a bit field's bits of its bytes
 */
export function fieldInteger(style: number, raw: Uint8Array): bigint {
  const type = fieldType(style);
  if (isLebField(type)) {
    // Its seven-bit groups, lowest first; a signed one's sign is the last group's top bit
    let v = 0n;
    const n = Math.min(raw.length, 10);
    for (let k = 0; k < n; k++) v |= BigInt(raw[k] & 0x7f) << BigInt(7 * k);
    if (type === FIELD_TYPE.sleb128 && n > 0 && n < 10 && raw[n - 1] & 0x40)
      v |= -1n << BigInt(7 * n);
    return type === FIELD_TYPE.sleb128 ? BigInt.asIntN(64, v) : BigInt.asUintN(64, v);
  }
  const w = fieldWidth(type);
  const big = isBigField(type);
  let v = 0n;
  for (let k = 0; k < w && k < raw.length; k++) {
    const i = big ? k : w - 1 - k;
    v = (v << 8n) | BigInt(raw[i] ?? 0);
  }
  if (style & FIELD_STYLE.bits) {
    const count = BigInt(fieldBitCount(style));
    return (v >> BigInt(fieldBitShift(style))) & ((1n << count) - 1n);
  }
  return isSignedField(type) ? BigInt.asIntN(w * 8, v) : v;
}

/** A float field's value as a binary64 */
export function fieldFloat(style: number, raw: Uint8Array): number {
  const type = fieldType(style);
  const w = fieldWidth(type);
  if (raw.length < w) return NaN;
  const v = new DataView(raw.buffer, raw.byteOffset, w);
  const little = !isBigField(type);
  return w === 4 ? v.getFloat32(0, little) : v.getFloat64(0, little);
}

/**
 * A binary64's shortest text as the engine writes it (`floats::shortest`, std::to_chars's rule):
 * the shortest digits that read back to it, fixed or scientific (`1e+300`, `1e-07`), whichever is
 * shorter, fixed on a tie; a whole number in fixed form is its exact digits. Not for NaN or the
 * infinities.
 */
export function engineShortest(x: number): string {
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const sign = x < 0 ? '-' : '';
  const a = Math.abs(x);
  // JavaScript's own shortest digits (ECMA-262 Number::toString), in scientific form
  const [mant, exp] = a.toExponential().split('e');
  const digits = mant.replace('.', '');
  const n = digits.length;
  const sciExp = Number(exp);
  const exponent = sciExp - (n - 1); // of the last digit
  const expDigits = String(Math.abs(sciExp));
  const sciLen = n + (n > 1 ? 1 : 0) + 2 + Math.max(2, expDigits.length);
  const fixedLen = exponent >= 0 ? n + exponent : n + exponent > 0 ? n + 1 : 2 - (n + exponent) + n;
  if (fixedLen > sciLen) {
    const head = n > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${head}e${sciExp < 0 ? '-' : '+'}${expDigits.padStart(2, '0')}`;
  }
  if (exponent >= 0) return sign + BigInt(a).toString();
  const point = n + exponent;
  return point > 0
    ? `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
    : `${sign}0.${'0'.repeat(-point)}${digits}`;
}

/** A number field's text as JSON writes it; null for NaN and the infinities */
export function fieldNumberText(style: number, raw: Uint8Array): string | null {
  const type = fieldType(style);
  if (isIntegerField(type)) return fieldInteger(style, raw).toString();
  if (isFloatField(type)) {
    const d = fieldFloat(style, raw);
    return Number.isFinite(d) ? engineShortest(d) : null;
  }
  return null;
}

/**
 * A float field with no JSON text in words, as the engine's Reader::nonFiniteText: YAML's `.nan`,
 * `.inf` and `-.inf`, decoded from its bytes
 */
export function fieldNonFiniteText(style: number, raw: Uint8Array): string {
  const d = fieldFloat(style, raw);
  return Number.isNaN(d) ? '.nan' : d < 0 ? '-.inf' : '.inf';
}

/** A Fields record's enum or flags table (`record/fields.h`'s FieldTableText) */
export interface FieldTable {
  flags: boolean;
  entries: { value: bigint; name: string }[];
}

const u32le = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/**
 * How many bytes from the tables' start hold `count` tables, as far as `bytes` (read from there)
 * tells: the directory first, then each table's head, then its entries. A read of that many tells
 * more, until it says no more than it has
 */
export function fieldTablesNeed(bytes: Uint8Array, count: number): number {
  let need = 4 * count;
  if (bytes.length < need) return need;
  for (let k = 0; k < count; k++) {
    const at = u32le(bytes, 4 * k);
    if (bytes.length < at + 8) need = Math.max(need, at + 8);
    else need = Math.max(need, at + 8 + 16 * u32le(bytes, at + 4));
  }
  return need;
}

/**
 * The tables from their bytes (`tables`, from the tables' start, `fieldTablesNeed` of them) and the
 * names (`names`, from the names' start): an entry whose name isn't there has an empty one
 */
export function decodeFieldTables(
  tables: Uint8Array,
  count: number,
  names: Uint8Array
): FieldTable[] {
  const out: FieldTable[] = [];
  const view = new DataView(tables.buffer, tables.byteOffset, tables.byteLength);
  for (let k = 0; k < count; k++) {
    const table: FieldTable = { flags: false, entries: [] };
    out.push(table);
    if (tables.length < 4 * (k + 1)) continue;
    const at = u32le(tables, 4 * k);
    if (tables.length < at + 8) continue;
    table.flags = tables[at] === 1;
    const n = u32le(tables, at + 4);
    for (let e = 0; e < n && at + 8 + 16 * (e + 1) <= tables.length; e++) {
      const p = at + 8 + 16 * e;
      const value = view.getBigUint64(p, true);
      const off = u32le(tables, p + 8);
      const len = u32le(tables, p + 12);
      let name = '';
      if (off + len <= names.length) {
        const quoted = new TextDecoder().decode(names.subarray(off, off + len));
        try {
          name = String(JSON.parse(quoted));
        } catch {
          name = quoted;
        }
      }
      table.entries.push({ value, name });
    }
  }
  return out;
}

const hex = (v: bigint) => '0x' + v.toString(16);

/**
 * An integer field's words in the Tree view: `6592 (0x19c0)`, the hex from 10 up; with an enum,
 * `0x8 (deflate)` or `0x1234 (unknown)`; with flags, `0x22 (a | b)`, a bit with no name in hex.
 * `width` is the field's in bytes (an enum's or flags' value is read unsigned at it); `table`
 * undefined while its table isn't read yet (the hex alone then), null when it has none
 */
export function fieldIntegerWords(
  value: bigint,
  width: number,
  table: FieldTable | null | undefined
): string {
  if (table === null) return value >= 10n ? `${value} (${hex(value)})` : value.toString();
  const u = BigInt.asUintN(Math.max(1, width) * 8, value);
  if (table === undefined) return hex(u);
  if (!table.flags) {
    const e = table.entries.find(x => x.value === u);
    return `${hex(u)} (${e ? e.name : 'unknown'})`;
  }
  if (u === 0n) {
    const zero = table.entries.find(x => x.value === 0n);
    return zero ? `0x0 (${zero.name})` : '0x0';
  }
  const parts: string[] = [];
  let rest = u;
  for (const e of table.entries) {
    if (e.value !== 0n && (u & e.value) === e.value && (rest & e.value) !== 0n) {
      parts.push(e.name);
      rest &= ~e.value;
    }
  }
  for (let bit = 1n; rest !== 0n; bit <<= 1n) {
    if (rest & bit) {
      parts.push(hex(bit));
      rest &= ~bit;
    }
  }
  return `${hex(u)} (${parts.join(' | ')})`;
}
