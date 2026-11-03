/**
 * The operations as a table of small pure functions, moved out of `computeOperation` unchanged:
 * every function reads its operands and returns a result, touching no node and no store. `model.ts`
 * keeps the ports and the dispatch. See docs/en/architecture/sheets/calculator/nodes/OPERATION.md,
 * "Where the work goes".
 */
import { BitIntResolution, BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import type { ComputedValue } from '../../hooks/use-node-values';

type Value = NonNullable<ComputedValue>;

/**
 * The operands a dispatch hands to an operation function. Every field is pre-read: the function
 * never looks at a node, a port or a sheet.
 */
export interface OperationOperands {
  /** `input-a`; for a shift, the value being shifted */
  a: ComputedValue;
  /** `input-b`; for a shift, the amount */
  b: ComputedValue;
  /** AND / OR / XOR: the connected inputs in port order, gaps dropped */
  inputs: readonly Value[];
  /** Whether A arrives from a signed Number node — 2.0's rule for `>>` (T4 replaces it with `a.signed`) */
  aSigned: boolean;
}

type OperationFunction = (operands: OperationOperands) => ComputedValue;

export type ShiftOperation =
  | typeof BitOperations.ShiftLeft
  | typeof BitOperations.ShiftRight
  | typeof BitOperations.ShiftRightUnsigned;

/** Whether `operation` is one of the three shifts */
export function isShiftOperation(operation: BitOperation): operation is ShiftOperation {
  return (
    operation === BitOperations.ShiftLeft ||
    operation === BitOperations.ShiftRight ||
    operation === BitOperations.ShiftRightUnsigned
  );
}

/** The mask of a `bits`-wide value */
function maskOf(bits: BitIntResolution): bigint {
  return (1n << BigInt(bits)) - 1n;
}

/** The result width: the widest operand (amount and target-width ports never count, see the spec) */
export function widthOf(values: readonly Value[]): BitIntResolution {
  return Math.max(...values.map(value => value.bits)) as BitIntResolution;
}

/** `~` within A's own width */
export function bitwiseNot(a: Value): ComputedValue {
  // Mask to the input's width to keep its resolution
  return { value: ~a.value & maskOf(a.bits), bits: a.bits, signed: false };
}

/** AND / OR / XOR over every connected operand; fewer than two give no value */
export function logicGate(
  combine: (result: bigint, operand: bigint) => bigint,
  values: readonly Value[]
): ComputedValue {
  if (values.length < 2) return null;

  // The result takes the widest input's width
  const maxBits = widthOf(values);
  let result = values[0].value;
  for (let i = 1; i < values.length; i++) {
    result = combine(result, values[i].value);
  }
  return { value: result & maskOf(maxBits), bits: maxBits, signed: false };
}

/**
 * Shift `value` (A, `bits` wide) by `amount` (B's value). The result has A's width.
 *
 * - `<<` and `>>>` are logical shifts within A's width.
 * - `>>` is arithmetic: it fills with A's top bit when A is signed, otherwise it is `>>>`.
 *
 * Amounts >= the width shift everything out (0, or all ones for a negative A with `>>`), so no
 * BigInt wider than A is ever built.
 */
export function shiftValue(
  operation: ShiftOperation,
  value: bigint,
  bits: BitIntResolution,
  amount: bigint,
  signed: boolean
): bigint {
  const width = BigInt(bits);
  const mask = maskOf(bits);
  const a = value & mask;
  const negative =
    operation === BitOperations.ShiftRight && signed && ((a >> (width - 1n)) & 1n) === 1n;

  if (amount >= width) {
    return negative ? mask : 0n;
  }

  switch (operation) {
    case BitOperations.ShiftLeft:
      return (a << amount) & mask;
    case BitOperations.ShiftRightUnsigned:
      return a >> amount;
    case BitOperations.ShiftRight:
      // A negative A fills the vacated top `amount` bits with ones
      return negative ? (a >> amount) | (mask ^ (mask >> amount)) : a >> amount;
  }
}

/** A shift: both operands required; the result has A's width and is unsigned */
export function shift(
  operation: ShiftOperation,
  a: ComputedValue,
  amount: ComputedValue,
  signed: boolean
): ComputedValue {
  if (a === null || amount === null) return null;
  // The result has the width of the value being shifted (A); B is the shift amount
  return {
    value: shiftValue(operation, a.value, a.bits, amount.value, signed),
    bits: a.bits,
    signed: false,
  };
}

/** One pure function per operation, keyed by stored id */
export const operationFunctions: Record<BitOperation, OperationFunction> = {
  [BitOperations.BitwiseNot]: ({ a }) => (a === null ? null : bitwiseNot(a)),
  [BitOperations.BitwiseAnd]: ({ inputs }) =>
    logicGate((result, operand) => result & operand, inputs),
  [BitOperations.BitwiseOr]: ({ inputs }) =>
    logicGate((result, operand) => result | operand, inputs),
  [BitOperations.BitwiseXor]: ({ inputs }) =>
    logicGate((result, operand) => result ^ operand, inputs),
  [BitOperations.ShiftLeft]: ({ a, b }) => shift(BitOperations.ShiftLeft, a, b, false),
  [BitOperations.ShiftRight]: ({ a, b, aSigned }) => shift(BitOperations.ShiftRight, a, b, aSigned),
  [BitOperations.ShiftRightUnsigned]: ({ a, b }) =>
    shift(BitOperations.ShiftRightUnsigned, a, b, false),
};
