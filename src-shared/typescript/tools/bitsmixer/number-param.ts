/**
 * A `number` parameter's value (bitsmixer-nodes.md 4.2, `number`: an `int` or `number` parameter in
 * the compact number input). Pure, for the control and its tests.
 *
 * - The control holds a BigInt, so a value is exact whatever its size. Words' way
 *   (DOCUMENT_V2.md, "Integers", by its own int-value.ts): the sheet and the engine get a JSON
 *   number up to ±(2^53 − 1), the largest integer a JSON number holds exactly, and past it
 *   `intToHex`'s `"0x…"` of the 64-bit value (a negative one as its two's complement), read back
 *   with `readInt` (a JSON number, decimal, 0x, 0b, 0o) and, for a parameter that takes
 *   negatives, `maskInt` to 64 bits read signed. An `int`'s range is the spec's, exact
 *   (`"0xFFFFFFFFFFFFFFFF"`: xxHash's and Random's seeds), int64's when it has none.
 * - A value outside the range is never sent: the node keeps its last good value, and the control
 *   shows the typed one in red until it is in range.
 * - The base is the node's `forms[param]`: `"hex"` for base 16, absent for decimal (DOCUMENT.md,
 *   "The manifest").
 */
import { intToHex, maskInt, readInt } from '@shared/format/common/int-value';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import type { NumberParamBase, ParamForm } from '@shared/tools/bitsmixer/projection/sheet';

/** The largest integer a JSON number holds exactly: 2^53 − 1 */
export const MAX_EXACT = 2n ** 53n - 1n;

export interface NumberRange {
  min: bigint;
  max: bigint;
}

/** An int64's range: an `int` parameter's when its spec gives none */
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/**
 * The parameter's range, from its spec, exact: an `int`'s bounds as the spec writes
 * them (a number, or past 2^53 an integer string), int64's where absent; a `number`'s inside what a
 * JSON number holds exactly
 */
export function rangeOf(param: Partial<Pick<OpParam, 'min' | 'max' | 'type'>>): NumberRange {
  if (param.type !== 'number') {
    return {
      min: (param.min === undefined ? null : readInt(param.min)) ?? INT64_MIN,
      max: (param.max === undefined ? null : readInt(param.max)) ?? INT64_MAX,
    };
  }
  const lo = typeof param.min === 'number' ? param.min : undefined;
  const hi = typeof param.max === 'number' ? param.max : undefined;
  const min = lo === undefined ? -MAX_EXACT : BigInt(Math.ceil(lo));
  const max = hi === undefined ? MAX_EXACT : BigInt(Math.floor(hi));
  return {
    min: min < -MAX_EXACT ? -MAX_EXACT : min,
    max: max > MAX_EXACT ? MAX_EXACT : max,
  };
}

export function inRange(value: bigint, range: NumberRange): boolean {
  return value >= range.min && value <= range.max;
}

/** A parameter takes negative values: its sign chip shows, and typing a minus is allowed */
export function isSigned(range: NumberRange): boolean {
  return range.min < 0n;
}

/**
 * The stored value as a BigInt, by Words' `readInt`: a safe JSON number, or a string of
 * decimal digits, 0x, 0b or 0o (a value past 2^53; a hand-made sheet's); null if not an integer.
 * For a parameter that takes negatives (`range`), a 64-bit pattern reads signed, as `toStored`
 * writes a negative one (`0x8000000000000000` is −2^63)
 */
export function storedToBigInt(value: unknown, range?: NumberRange): bigint | null {
  const n = readInt(value);
  if (n === null || !range || !isSigned(range)) return n;
  return BigInt.asIntN(64, maskInt(n, 64));
}

/**
 * A value handed over to be stored, as the number it says, whatever its size: the range then
 * refuses what it can't hold, where `storedToBigInt` would cut it to 64 bits. Only a `"0x…"` of at
 * most 64 bits reads as a stored value does, so one read from a sheet can be given back
 */
export function givenToBigInt(value: unknown, range: NumberRange): bigint | null {
  const n = readInt(value);
  const stored =
    n !== null && typeof value === 'string' && /^0x/i.test(value) && n === maskInt(n, 64);
  return stored ? storedToBigInt(value, range) : n;
}

/**
 * What to store for a value in range (Words' way): a JSON number up to ±(2^53 − 1),
 * exact; past it `intToHex`'s `"0x…"` of its 64 bits (a negative as its two's complement, read
 * back signed by `storedToBigInt`). A value outside the range throws rather than being stored
 */
export function toStored(value: bigint, range: NumberRange): number | string {
  if (!inRange(value, range))
    throw new RangeError(`${value} is outside ${range.min}..${range.max}`);
  if (value >= -MAX_EXACT && value <= MAX_EXACT) return Number(value);
  return intToHex(value, 64);
}

/**
 * The value the compact number input commits: its unsigned bit pattern, the sign and the width it
 * was typed at. A signed value with its top bit set is negative (two's complement).
 */
export function fromCommitted(pattern: bigint, meta?: { signed: boolean; bits: number }): bigint {
  if (!meta || !meta.signed) return pattern;
  const width = BigInt(meta.bits);
  const top = 1n << (width - 1n);
  return pattern & top ? pattern - (1n << width) : pattern;
}

/** The base a parameter is shown in, from the node's forms (decimal for one it doesn't know) */
export function baseOf(form: ParamForm | undefined): NumberParamBase {
  return form === 'hex' ? 16 : form === 'bin' ? 2 : form === 'oct' ? 8 : 10;
}

/** What a commit does: store the value, or keep it pending (out of range) */
export type CommitResult = { store: number | string } | { pending: bigint };

/** A value in range is stored (past 2^53 as a string, `toStored`); one outside stays pending */
export function commit(value: bigint, range: NumberRange): CommitResult {
  if (!inRange(value, range)) return { pending: value };
  return { store: toStored(value, range) };
}
