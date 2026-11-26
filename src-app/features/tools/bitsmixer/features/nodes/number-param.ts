/**
 * A `number` parameter's value (bitsmixer-nodes.md 4.2, `number`: an `int` or `number` parameter in
 * the compact number input). Pure, for the control and its tests.
 *
 * - The control holds a BigInt, so a value is exact whatever its size; the sheet and the engine
 *   get a JSON number, and every value the spec allows is one exactly: a parameter's range is at
 *   most ±(2^53 − 1), the largest integer a JSON number holds exactly (Random's largest seed).
 * - A value outside the range is never sent: the node keeps its last good value, and the control
 *   shows the typed one in red until it is in range.
 * - The base is the node's `forms[param]`: `"hex"` for base 16, absent for decimal (DOCUMENT.md,
 *   "The manifest").
 */
import type { OpParam } from '@/bitsmixer/engine/ops';
import type { NumberParamBase, ParamForm } from '@/bitsmixer/stores/types';

/** The largest integer a JSON number holds exactly: 2^53 − 1 */
export const MAX_EXACT = 2n ** 53n - 1n;

export interface NumberRange {
  min: bigint;
  max: bigint;
}

/**
 * A text parameter shown by the number control (task 149: xxHash's seed): a whole number stored as
 * its decimal digits, so its range (0 to 2^maxBits − 1) can pass 2^53
 */
export function isTextNumber(param: Partial<Pick<OpParam, 'type'>>): boolean {
  return param.type === 'text';
}

/** The parameter's range, from its spec, inside what a JSON number holds exactly (a text number: its bits) */
export function rangeOf(
  param: Partial<Pick<OpParam, 'min' | 'max' | 'type' | 'maxBits'>>
): NumberRange {
  if (isTextNumber(param)) return { min: 0n, max: (1n << BigInt(param.maxBits ?? 64)) - 1n };
  const min = param.min === undefined ? -MAX_EXACT : BigInt(Math.ceil(param.min));
  const max = param.max === undefined ? MAX_EXACT : BigInt(Math.floor(param.max));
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

/** The stored value (a JSON number, or a string from a hand-made sheet) as a BigInt; null if not an integer */
export function storedToBigInt(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

/**
 * The number to store for a value in range. Exact: the range is inside ±(2^53 − 1), so Number()
 * can't round it; a value outside throws rather than being rounded.
 */
export function toStored(value: bigint, range: NumberRange): number {
  if (!inRange(value, range))
    throw new RangeError(`${value} is outside ${range.min}..${range.max}`);
  const n = Number(value);
  if (BigInt(n) !== value) throw new RangeError(`${value} isn't exact as a number`);
  return n;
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

/** A text number (task 149) is stored as its decimal digits, exact at any size */
export function commit(value: bigint, range: NumberRange, asText = false): CommitResult {
  if (!inRange(value, range)) return { pending: value };
  return { store: asText ? value.toString() : toStored(value, range) };
}
