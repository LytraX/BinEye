/**
 * Plain `bigint` helpers for words and colours of an unsigned integer: word `(bits, index)` is
 * bits `index × bits` to `index × bits + bits − 1`, colour `index` is word `(32, index)` read as
 * RGBA (R in bits 0–7). They work at any width, 1024 bits included, and never use floating point
 * for masks. `BitInt` (`./bitint.ts`) does the same on a mutable object for the calculator.
 */
import { ColorRGBAByteIndexBE, RGB, RGBA, RGBAColor } from '@shared/domain/colors';

/** All ones in the low `bits` bits */
export function wordMask(bits: number): bigint {
  return (1n << BigInt(bits)) - 1n;
}

/** Word `(bits, index)` of `value` */
export function getWord(value: bigint, bits: number, index: number): bigint {
  return (value >> BigInt(index * bits)) & wordMask(bits);
}

/** `value` with word `(bits, index)` replaced by `word` (masked to `bits`); other bits kept */
export function putWord(value: bigint, bits: number, index: number, word: bigint): bigint {
  const shift = BigInt(index * bits);
  const mask = wordMask(bits);
  return (value & ~(mask << shift)) | ((word & mask) << shift);
}

/** Uniform random bits, 32 at a time */
export function randomBits(bits: number): bigint {
  let result = 0n;
  for (let done = 0; done < bits; done += 32) {
    const chunk = Math.min(32, bits - done);
    result = (result << BigInt(chunk)) | BigInt(Math.floor(Math.random() * 2 ** chunk));
  }
  return result;
}

/** `word << 1` in `bits`: the top bit is dropped */
export function shiftWordLeft(word: bigint, bits: number): bigint {
  return (word << 1n) & wordMask(bits);
}

/** `word >> 1` filling with the top bit (sign fill) */
export function shiftWordRightArithmetic(word: bigint, bits: number): bigint {
  const top = word & (1n << BigInt(bits - 1));
  return (word >> 1n) | top;
}

/** `word >>> 1` filling with 0 */
export function shiftWordRightLogical(word: bigint): bigint {
  return word >> 1n;
}

/** Every bit of `word` inverted, in `bits` */
export function notWord(word: bigint, bits: number): bigint {
  return word ^ wordMask(bits);
}

/** Colour `index` of `value` as a 32-bit number (R in bits 0–7, A in 24–31) */
export function getColor32(value: bigint, index: number): number {
  return Number(getWord(value, 32, index));
}

/** `value` with byte `part` (R, G, B, A) of colour `index` set to `byte` (masked to 8 bits) */
export function putColor32Part(
  value: bigint,
  index: number,
  part: ColorRGBAByteIndexBE,
  byte: number
): bigint {
  return putWord(value, 8, index * 4 + part, BigInt(byte & 0xff));
}

/** A 32-bit colour from its channels (0–255 each); without `a` the alpha byte is 0 */
export function color32Of({ r, g, b, a = 0 }: RGB & { a?: number }): number {
  return ((a & 0xff) * 0x1000000 + (b & 0xff) * 0x10000 + (g & 0xff) * 0x100 + (r & 0xff)) >>> 0;
}

/** `value` with colour `index` set to `color`; without `withAlpha` its alpha byte is kept */
export function putColor32(
  value: bigint,
  index: number,
  color: RGB | RGBA,
  withAlpha: boolean
): bigint {
  const alpha = withAlpha && 'a' in color ? color.a : Number(getWord(value, 8, index * 4 + 3));
  return putWord(
    value,
    32,
    index,
    BigInt(color32Of({ r: color.r, g: color.g, b: color.b, a: alpha }))
  );
}

/** The channels of a 32-bit colour, with `alpha` = `a / 255` */
export function rgbaOf(color: number): RGBAColor {
  const a = (color >>> 24) & 0xff;
  return {
    r: color & 0xff,
    g: (color >>> 8) & 0xff,
    b: (color >>> 16) & 0xff,
    a,
    alpha: a / 255,
  };
}
