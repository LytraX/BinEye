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
const WIDTHS = new Set([8, 16, 32, 64, 128, 256, 512, 1024]);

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
  return {
    kind: 'integer',
    value: v,
    width,
    signed,
    widthChosen: (b[1] & INTEGER_WIDTH_CHOSEN) !== 0,
  };
}

/** A number value as text: the integer's digits, the float as JavaScript writes it; null when it
 * can't be read (an unknown kind included) */
export function numberValueText(b: Uint8Array): string | null {
  const n = readNumber(b);
  if (!n || n.kind === 'unknownKind') return null;
  return n.kind === 'float' ? String(n.value) : n.value.toString();
}
