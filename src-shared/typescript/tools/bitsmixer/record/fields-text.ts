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
} as const;

export const FIELD_STYLE_MASK =
  FIELD_STYLE.typeMask |
  FIELD_STYLE.computed |
  FIELD_STYLE.partial |
  FIELD_STYLE.at |
  FIELD_STYLE.zeroEnded;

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
];

export function fieldType(style: number): number {
  return style & FIELD_STYLE.typeMask;
}

/** A type's name as a description writes it (`u32le`, `utf16be`, `bytes`) */
export function fieldTypeName(type: number): string {
  return NAMES[type] ?? '';
}

export function isIntegerField(type: number): boolean {
  return type >= FIELD_TYPE.u8 && type <= FIELD_TYPE.i64be;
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
    type === FIELD_TYPE.i64be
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

/** An integer field's value: unsigned, or a signed one's two's complement, whole */
export function fieldInteger(style: number, raw: Uint8Array): bigint {
  const type = fieldType(style);
  const w = fieldWidth(type);
  const big = isBigField(type);
  let v = 0n;
  for (let k = 0; k < w && k < raw.length; k++) {
    const i = big ? k : w - 1 - k;
    v = (v << 8n) | BigInt(raw[i] ?? 0);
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
