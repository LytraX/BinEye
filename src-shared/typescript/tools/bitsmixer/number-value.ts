/**
 * The number value (ENGINE.md, "The number value"; the engine's core/number.h), read in the page:
 * 4 bytes of head, then the value, little-endian. Byte 0 is its kind: 0 an integer (byte 1 has
 * the signed and chosen-width flags; bytes 2..3 hold its width, then its two's complement),
 * 1 a binary64 float.
 * 2 is reserved for a decimal (bitsmixer-lists.md 5.1b), which nothing makes yet: like
 * any kind it doesn't know, it's refused (`unknownKind`), never read as an integer or a float.
 */

export type NumberValue =
  | { kind: 'integer'; value: bigint; width: number; signed: boolean; widthChosen: boolean }
  | { kind: 'float'; value: number }
  /** A kind this BinEye doesn't know: 2 (a decimal, reserved) or a later one */
  | { kind: 'unknownKind'; code: number };

export const INTEGER_SIGNED = 0x01;
export const INTEGER_WIDTH_CHOSEN = 0x02;
const INTEGER_FLAGS = INTEGER_SIGNED | INTEGER_WIDTH_CHOSEN;
export const INTEGER_WIDTHS = [8, 16, 32, 64, 128, 256, 512, 1024] as const;
export type IntegerWidth = (typeof INTEGER_WIDTHS)[number];
const WIDTHS = new Set<number>(INTEGER_WIDTHS);

/** Storage for an integer read by its value. */
export function adaptedInteger(value: bigint): { bits: IntegerWidth; signed: boolean } {
  const signed = value < 0n;
  const bits =
    INTEGER_WIDTHS.find(w =>
      signed ? value >= -(1n << BigInt(w - 1)) : value < 1n << BigInt(w)
    ) ?? 1024;
  return { bits, signed };
}

/** A number value's bytes, or null when they aren't one */
export function readNumber(b: Uint8Array): NumberValue | null {
  if (b.byteLength < 4) return null;
  if (b[0] > 1) return { kind: 'unknownKind', code: b[0] };
  const width = b[2] | (b[3] << 8);
  if (b[0] === 1) {
    if (b[1] !== 1 || width !== 64 || b.byteLength < 12) return null;
    return {
      kind: 'float',
      value: new DataView(b.buffer, b.byteOffset + 4, 8).getFloat64(0, true),
    };
  }
  if (!WIDTHS.has(width) || b.byteLength < 4 + width / 8 || (b[1] & ~INTEGER_FLAGS) !== 0)
    return null;
  const body = b.subarray(4, 4 + width / 8);
  let v = 0n;
  for (let i = body.byteLength - 1; i >= 0; i--) v = (v << 8n) | BigInt(body[i]);
  const signed = (b[1] & INTEGER_SIGNED) !== 0;
  if (signed && body.byteLength && body[body.byteLength - 1] & 0x80) v -= 1n << BigInt(width);
  const widthChosen = (b[1] & INTEGER_WIDTH_CHOSEN) !== 0;
  if (!widthChosen) {
    const reading = adaptedInteger(v);
    return { kind: 'integer', value: v, width: reading.bits, signed: reading.signed, widthChosen };
  }
  return {
    kind: 'integer',
    value: v,
    width,
    signed,
    widthChosen,
  };
}

/** A float's shortest text that reads back as a float: a whole one keeps its `.0`, and -0 its sign */
function floatValueText(value: number): string {
  const text = Object.is(value, -0) ? '-0' : String(value);
  return /^-?\d+$/.test(text) ? `${text}.0` : text;
}

/** A number value as text: the integer's digits, the float's shortest; null when it can't be read
 * (an unknown kind included) */
export function numberValueText(b: Uint8Array): string | null {
  const n = readNumber(b);
  if (!n || n.kind === 'unknownKind') return null;
  return n.kind === 'float' ? floatValueText(n.value) : n.value.toString();
}
