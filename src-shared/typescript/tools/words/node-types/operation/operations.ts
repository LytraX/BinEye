/**
 * The operations as a table of small pure functions, moved out of `computeOperation` unchanged:
 * every function reads its operands and returns a result, touching no node and no store. `model.ts`
 * keeps the ports and the dispatch. See docs/en/architecture/sheets/calculator/nodes/OPERATION.md,
 * "Where the work goes".
 */
import {
  OPERATION_FLAGS,
  type OperationFlag,
  type Resolution,
  type StoredFloatFormat,
} from '@shared/format/words';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import { maxUnsigned } from '@shared/utils/integer/convert';
import type { ComputedValue } from '@shared/tools/words/node-values';
import {
  FLOAT_OPERATIONS,
  FLOAT_RAISABLE_FLAGS,
  FloatOperation,
  floatOperandPorts,
  floatOutcome,
  FloatSetting,
  isFloatOperation,
} from './float-operations';

type Value = NonNullable<ComputedValue>;

/**
 * The operands a dispatch hands to an operation function. Every field is pre-read: the function
 * never looks at a node, a port or a sheet.
 */
export interface OperationOperands {
  /** `input-a`; for a shift or rotate, the value being shifted */
  a: ComputedValue;
  /** `input-b`; for a shift or rotate, the amount from the amount port */
  b: ComputedValue;
  /** The input gates (AND .. XNOR): the connected inputs in port order, gaps dropped */
  inputs: readonly Value[];
  /** The node's "Wrap at input width" switch; absent or false means Grow (F8) */
  wrap?: boolean;
  /** The node's stored `amount`; absent means the amount port decides (OPERATION.md, "Amounts") */
  amount?: number | undefined;
  /** Whether `input-b` has a wire: a connected port always wins over the control ("Amounts") */
  bConnected: boolean;
  /** The node's stored `targetBits`; absent or not a stored width means no value ("Width and sign") */
  targetBits?: number | undefined;
  /** `carry-in` of a full adder (GATES.md, "Built-in composites"); `null` for every other operation */
  cin: ComputedValue;
  /** `select` of a multiplexer (SEL); `null` for every other operation */
  select: ComputedValue;
  /** A multiplexer's data inputs in port order, gaps kept: slot `i` is data input `i` ("Multiplexer") */
  data: readonly ComputedValue[];
  /** `input-c`: `FMA`'s ADDEND (FLOAT_OPERATION.md, "Ports"); `null` for every other operation */
  c?: ComputedValue;
  /**
   * A float operation's resolved format and rounding (`float-format.ts`); `null` when it has none
   * - Auto unresolved, or an operand of the wrong width or format - and for integer operations
   */
  float?: FloatSetting | null;
  /** `FCVT`'s stored `targetFormat`; absent means no value (FLOAT_OPERATION.md, "Conversions") */
  targetFormat?: StoredFloatFormat | undefined;
  /** `FTOI`'s "Unsigned result"; absent or false means a signed integer ("Conversions") */
  unsigned?: boolean | undefined;
}

/** The flags an operation raised with its result; only flags it can raise appear */
export type RaisedFlags = Partial<Record<OperationFlag, boolean>>;

/** What one operation function returns: the result value and the flags it raised */
export interface OperationOutcome {
  value: ComputedValue;
  flags?: RaisedFlags;
  /**
   * Values of the operation's further transmitter ports beside `output` and the flags, by port
   * id: the composites' `carry-out` (GATES.md, "What a composite is in the model")
   */
  extra?: Readonly<Record<string, ComputedValue>>;
}

type OperationFunction = (operands: OperationOperands) => OperationOutcome;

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

/** The result width: the widest operand (amount and target-width ports never count, see the spec) */
export function widthOf(values: readonly Value[]): BitIntResolution {
  return Math.max(...values.map(value => value.bits)) as BitIntResolution;
}

// ---------------------------------------------------------------------------
// Arithmetic helpers (OPERATION.md, "Width", "Signedness", "Flags")
// ---------------------------------------------------------------------------

/** How a narrower operand is widened to the result width (OPERATION.md, "Width") */
export type Widening =
  /** by the operand's own sign: arithmetic, `min`, `max` */
  | 'sign'
  /** by zeros, as 2.0's logic does today */
  | 'zeros';

/** The operand's pattern, at its own width */
function patternOf(value: Value): bigint {
  return value.value & maxUnsigned(value.bits);
}

/** Whether the operand's sign bit (its top bit) is set */
function isNegativePattern(pattern: bigint, bits: BitIntResolution): boolean {
  return ((pattern >> (BigInt(bits) - 1n)) & 1n) === 1n;
}

/**
 * Widen `value` to `width`: by its own sign (a signed operand by copies of its sign bit) or by
 * zeros. Never builds a number wider than `width`.
 */
export function widen(value: Value, width: BitIntResolution, widening: Widening): bigint {
  const pattern = patternOf(value);
  if (width <= value.bits) return pattern & maxUnsigned(width);
  if (widening === 'sign' && value.signed && isNegativePattern(pattern, value.bits)) {
    return pattern | (maxUnsigned(width) ^ maxUnsigned(value.bits));
  }
  return pattern;
}

/** The exact integer an operand stands for: its pattern, read by its own sign */
export function operandValue(value: Value): bigint {
  const pattern = patternOf(value);
  return value.signed && isNegativePattern(pattern, value.bits)
    ? pattern - (1n << BigInt(value.bits))
    : pattern;
}

/** The exact integer wrapped to a `bits`-bit pattern (BigInt's `&` is two's complement) */
function wrap(exact: bigint, bits: BitIntResolution): bigint {
  return exact & maxUnsigned(bits);
}

/** Read a `bits`-bit pattern as the integer it stands for under the given sign */
function readPattern(pattern: bigint, bits: BitIntResolution, signed: boolean): bigint {
  const masked = pattern & maxUnsigned(bits);
  return signed && isNegativePattern(masked, bits) ? masked - (1n << BigInt(bits)) : masked;
}

/**
 * The Wrap result of a binary arithmetic operation: the exact value wrapped to the widest
 * operand's width, labelled signed when any data operand is signed (OPERATION.md, "Signedness"),
 * with `overflow` set when the exact result is not the stored result ("Flags"). Grow results go
 * through `growOutcome` instead.
 */
function arithmeticOutcome(
  a: Value,
  b: Value,
  exact: (va: bigint, vb: bigint) => bigint
): { value: Value; flags: RaisedFlags } {
  const bits = widthOf([a, b]);
  const signed = a.signed || b.signed;
  const exactValue = exact(operandValue(a), operandValue(b));
  const value = wrap(exactValue, bits);
  return {
    value: { value, bits, signed },
    flags: { overflow: exactValue !== readPattern(value, bits, signed) },
  };
}

/**
 * `carry` (add): the sum of the patterns the result is made from needed one bit more than
 * the width holds. Both operands widen by their own sign, exactly as the result computation
 * widens them — the flag describes the addition whose result the node shows (OPERATION.md, "Width").
 */
function sumCarries(a: Value, b: Value, bits: BitIntResolution): boolean {
  return widen(a, bits, 'sign') + widen(b, bits, 'sign') > maxUnsigned(bits);
}

/** `borrow` (sub): that same sign-widened subtraction needed to borrow */
function differenceBorrows(a: Value, b: Value, bits: BitIntResolution): boolean {
  return widen(a, bits, 'sign') < widen(b, bits, 'sign');
}

/** Whether the operand's value is zero (at any width) */
function isZero(value: Value): boolean {
  return patternOf(value) === 0n;
}

/** The value a flag port sends: a 1-bit unsigned 1 or 0 */
export function flagPortValue(on: boolean | undefined): Value {
  return { value: on ? 1n : 0n, bits: 1, signed: false };
}

// ---------------------------------------------------------------------------
// The operations
// ---------------------------------------------------------------------------

/** `~` within A's own width */
export function bitwiseNot(a: Value): ComputedValue {
  // Mask to the input's width to keep its resolution
  return { value: ~a.value & maxUnsigned(a.bits), bits: a.bits, signed: false };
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
  return { value: result & maxUnsigned(maxBits), bits: maxBits, signed: false };
}

/**
 * NAND / NOR / XNOR: the complement of the AND / OR / XOR, masked to the widest input's width
 * (GATES.md, "The new gates"); `null` when the gate has no value. A multi-input XNOR is 1 where an
 * even number of the inputs are 1
 */
export function invertedLogicGate(
  combine: (result: bigint, operand: bigint) => bigint,
  values: readonly Value[]
): ComputedValue {
  const gate = logicGate(combine, values);
  return gate === null ? null : bitwiseNot(gate);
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
  const mask = maxUnsigned(bits);
  const a = value & mask;
  const negative = operation === BitOperations.ShiftRight && signed && isNegativePattern(a, bits);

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

/**
 * The last bit pushed out of the value — the shift and rotate `carry` (OPERATION.md, "Flags").
 * Zero when the amount is 0 or past the width. For a rotate it is the bit that wrapped around
 * to the other end: the same index, because a rotate pushes out and re-enters the same bit.
 */
export function outCarry(
  towards: 'left' | 'right',
  value: bigint,
  bits: BitIntResolution,
  amount: bigint
): boolean {
  if (amount === 0n || amount >= BigInt(bits)) return false;
  const index = towards === 'left' ? BigInt(bits) - amount : amount - 1n;
  return (((value & maxUnsigned(bits)) >> index) & 1n) === 1n;
}

// ---------------------------------------------------------------------------
// Amounts (OPERATION.md, "Amounts") — the six amount operations
// ---------------------------------------------------------------------------

/** The three amount families: they clamp differently ("One range per operation") */
export type AmountFamily = 'shift' | 'rotate' | 'bit';

/** The amount family of the six amount operations, `null` for every other operation */
export function amountFamilyOf(operation: BitOperation): AmountFamily | null {
  if (isShiftOperation(operation)) return 'shift';
  if (operation === BitOperations.RotateLeft || operation === BitOperations.RotateRight) {
    return 'rotate';
  }
  return operation === BitOperations.BitTest ? 'bit' : null;
}

/** The amount the control offers and the operation clamps to: shifts `0 .. width`, rotates and
 * `bit-test` `0 .. width - 1`. With no value on `VALUE` there is no width to count to, and the
 * control offers `0 .. 1024`, the widest amount any width could use.
 */
export function amountMax(family: AmountFamily, width: BitIntResolution | null): number {
  if (width === null) return 1024;
  return family === 'shift' ? width : width - 1;
}

/**
 * The `amount` a newly created node gets: 1 for the shifts and the rotates (a new shift is a
 * shift, not a no-op) and 0 for `bit-test` (it reads the lowest bit); `null` means the field
 * is not written (OPERATION.md, "Amounts").
 */
export function createAmount(operation: BitOperation): number | null {
  const family = amountFamilyOf(operation);
  if (family === null) return null;
  return family === 'bit' ? 0 : 1;
}

/** Where an amount came from, already read as a non-negative integer */
export type AmountSource = { from: 'port'; raw: bigint } | { from: 'stored'; raw: bigint };

/**
 * The amount source: a connected amount port always wins over the control — even when it
 * carries no value, where the node has no amount (2.0's behaviour). The reader never
 * defaults a missing `amount`; a stored one reads non-negative, a port's as the unsigned
 * value of its pattern at its own width.
 */
export function amountSourceOf(
  b: ComputedValue,
  bConnected: boolean,
  stored: number | null | undefined
): AmountSource | null {
  if (bConnected) return b === null ? null : { from: 'port', raw: b.value & maxUnsigned(b.bits) };
  if (stored === undefined || stored === null) return null;
  return { from: 'stored', raw: BigInt(Math.max(stored, 0)) };
}

export interface AmountUsed {
  /** The amount the operation shifts, rotates or reads by — clamped, and small */
  used: bigint;
  /** A `bit-test` amount at or above the width: no bit to read, the node is invalid */
  invalid: boolean;
}

/**
 * The family's clamp. Every path goes through here before any BigInt shift: an unguarded
 * `1n << (2n ** 40n)` throws `RangeError: Maximum BigInt size exceeded` and would kill the
 * value pass for the whole sheet. The stored `amount` is never rewritten by a clamp.
 */
export function amountFor(
  family: AmountFamily,
  width: BitIntResolution,
  source: AmountSource
): AmountUsed {
  const w = BigInt(width);
  switch (family) {
    case 'shift':
      return { used: source.raw > w ? w : source.raw, invalid: false };
    case 'rotate':
      // A rotate by the width would be a rotate by 0
      return { used: source.raw % w, invalid: false };
    case 'bit':
      return { used: source.raw, invalid: source.raw >= w };
  }
}

/** What the body's amount control shows (OPERATION.md, "The node body", "Amounts") */
export interface AmountControlState {
  /** The range's top: the control offers `0 .. max` */
  max: number;
  /** The amount port is connected: the control stays visible and is disabled */
  disabled: boolean;
  /** The amount actually used; `null` is the unset state (2.0 node, or a port with no value) */
  shown: number | null;
  /** The amount a clamp or the width limit reduced to `shown`; the tooltip's `{{amount}}` */
  clampedFrom: string | null;
}

/** The amount control's state for one amount operation, read from the node's ports */
export function amountControlState(
  family: AmountFamily,
  width: BitIntResolution | null,
  b: ComputedValue,
  bConnected: boolean,
  stored: number | null | undefined
): AmountControlState {
  const max = amountMax(family, width);
  const source = amountSourceOf(b, bConnected, stored);
  if (source === null) return { max, disabled: bConnected, shown: null, clampedFrom: null };
  // Without A there is no real clamp yet; the control still keeps its shown number inside 0 .. 1024
  const { used, invalid } =
    width === null
      ? { used: source.raw > 1024n ? 1024n : source.raw, invalid: false }
      : amountFor(family, width, source);
  // A past-the-width `bit-test` is invalid: the control shows the limit, not the amount
  const shown = invalid ? max : Number(used);
  const clamped = invalid || used !== source.raw;
  return { max, disabled: bConnected, shown, clampedFrom: clamped ? source.raw.toString() : null };
}

/**
 * A shift: the result has A's width; both operands are needed for one. `>>` fills with A's sign
 * bit when A's value is signed, wherever it comes from, and `<<` and `>>` carry A's sign on;
 * `>>>` is unsigned (OPERATION.md, "Where a 2.0 file changes")
 */
export function shiftOutcome(
  operation: ShiftOperation,
  a: ComputedValue,
  b: ComputedValue,
  options: { bConnected: boolean; amount?: number | undefined }
): OperationOutcome {
  if (a === null) return { value: null };
  const source = amountSourceOf(b, options.bConnected, options.amount);
  if (source === null) return { value: null };
  const { used } = amountFor('shift', a.bits, source);
  return {
    value: {
      value: shiftValue(operation, a.value, a.bits, used, a.signed),
      bits: a.bits,
      signed: operation !== BitOperations.ShiftRightUnsigned && a.signed,
    },
    flags: {
      carry: outCarry(
        operation === BitOperations.ShiftLeft ? 'left' : 'right',
        a.value,
        a.bits,
        used
      ),
    },
  };
}

// ---------------------------------------------------------------------------
// Bits (OPERATION.md "Bits"): the rotates and the counting operations
// ---------------------------------------------------------------------------

export type RotateOperation = typeof BitOperations.RotateLeft | typeof BitOperations.RotateRight;

/**
 * Rotate `value` (A, `bits` wide) by `amount` (already modded to the width). A rotate is a
 * permutation of bits: A's width, unsigned, no sign carried across it.
 */
export function rotateValue(
  operation: RotateOperation,
  value: bigint,
  bits: BitIntResolution,
  amount: bigint
): bigint {
  const width = BigInt(bits);
  const mask = maxUnsigned(bits);
  const a = value & mask;
  const k = amount % width;
  if (k === 0n) return a;
  return operation === BitOperations.RotateLeft
    ? ((a << k) | (a >> (width - k))) & mask
    : ((a >> k) | (a << (width - k))) & mask;
}

/** A rotate: amount from the amount path, carry from the bit that wrapped around */
export function rotateOutcome(
  operation: RotateOperation,
  a: ComputedValue,
  b: ComputedValue,
  options: { bConnected: boolean; amount?: number | undefined }
): OperationOutcome {
  if (a === null) return { value: null };
  const source = amountSourceOf(b, options.bConnected, options.amount);
  if (source === null) return { value: null };
  const { used } = amountFor('rotate', a.bits, source);
  return {
    value: {
      value: rotateValue(operation, a.value, a.bits, used),
      bits: a.bits,
      signed: false,
    },
    flags: {
      carry: outCarry(
        operation === BitOperations.RotateLeft ? 'left' : 'right',
        a.value,
        a.bits,
        used
      ),
    },
  };
}

/** The number of set bits of a pattern, by plain loop — at most 1024 steps */
function countSetBits(pattern: bigint): bigint {
  let rest = pattern;
  let count = 0n;
  while (rest > 0n) {
    count += rest & 1n;
    rest >>= 1n;
  }
  return count;
}

/** The number of bits below the top set bit (0 for the zero pattern) */
function bitLength(pattern: bigint): bigint {
  let rest = pattern;
  let length = 0n;
  while (rest > 0n) {
    length += 1n;
    rest >>= 1n;
  }
  return length;
}

/** `popcount`: the number of set bits, at A's width, unsigned */
export function popcount(a: ComputedValue): ComputedValue {
  if (a === null) return null;
  return { value: countSetBits(a.value & maxUnsigned(a.bits)), bits: a.bits, signed: false };
}

/** `leading-zeros`: zeros above the top set bit; of zero the width, not an error and not zero */
export function leadingZeros(a: ComputedValue): ComputedValue {
  if (a === null) return null;
  return {
    value: BigInt(a.bits) - bitLength(a.value & maxUnsigned(a.bits)),
    bits: a.bits,
    signed: false,
  };
}

/** `trailing-zeros`: zeros below the bottom set bit; of zero the width ("Bits") */
export function trailingZeros(a: ComputedValue): ComputedValue {
  if (a === null) return null;
  const pattern = a.value & maxUnsigned(a.bits);
  if (pattern === 0n) return { value: BigInt(a.bits), bits: a.bits, signed: false };
  let rest = pattern;
  let zeros = 0n;
  while ((rest & 1n) === 0n) {
    zeros += 1n;
    rest >>= 1n;
  }
  return { value: zeros, bits: a.bits, signed: false };
}

/**
 * `highest-bit`: the index of the top set bit, bottom bit is 0. Zero has **no answer** —
 * the node is invalid (A's dot red, "No bit is set", `invalidPorts` in `model.ts`).
 */
export function highestBit(a: ComputedValue): ComputedValue {
  if (a === null) return null;
  const pattern = a.value & maxUnsigned(a.bits);
  if (pattern === 0n) return null;
  return { value: bitLength(pattern) - 1n, bits: a.bits, signed: false };
}

/** `parity`: popcount mod 2, 1 bit unsigned; of zero it is 0 */
export function parity(a: ComputedValue): ComputedValue {
  if (a === null) return null;
  return { value: countSetBits(a.value & maxUnsigned(a.bits)) & 1n, bits: 1, signed: false };
}

/**
 * `bit-test`: the bit at the amount, bottom bit is 0, 1 bit unsigned. An amount at or above
 * the width has no bit to read: invalid, no result ("Invalid and empty"). The amount is
 * clamped checked before the shift, so no huge BigInt is ever built.
 */
export function bitTest(
  a: ComputedValue,
  b: ComputedValue,
  options: { bConnected: boolean; amount?: number | undefined }
): OperationOutcome {
  if (a === null) return { value: null };
  const source = amountSourceOf(b, options.bConnected, options.amount);
  if (source === null) return { value: null };
  const { used, invalid } = amountFor('bit', a.bits, source);
  if (invalid) return { value: null };
  return {
    value: { value: ((a.value & maxUnsigned(a.bits)) >> used) & 1n, bits: 1, signed: false },
  };
}

// ---------------------------------------------------------------------------
// Compare (OPERATION.md "Compare")
// ---------------------------------------------------------------------------

export type CompareOperation =
  | typeof BitOperations.Equals
  | typeof BitOperations.NotEquals
  | typeof BitOperations.LessThan
  | typeof BitOperations.LessOrEqual;

/** Each comparison as a test on the two integers the operands stand for */
const COMPARISONS: Record<CompareOperation, (va: bigint, vb: bigint) => boolean> = {
  [BitOperations.Equals]: (va, vb) => va === vb,
  [BitOperations.NotEquals]: (va, vb) => va !== vb,
  [BitOperations.LessThan]: (va, vb) => va < vb,
  [BitOperations.LessOrEqual]: (va, vb) => va <= vb,
};

/**
 * A comparison by value: each operand stands for one integer by its own sign, the two integers
 * are compared, and the answer is a 1-bit unsigned 1 or 0. Nothing is widened, so a signed `0xFF`
 * (-1) is below an unsigned `1` and not equal to it.
 */
export function compare(
  operation: CompareOperation,
  a: ComputedValue,
  b: ComputedValue
): ComputedValue {
  if (a === null || b === null) return null;
  const holds = COMPARISONS[operation](operandValue(a), operandValue(b));
  return { value: holds ? 1n : 0n, bits: 1, signed: false };
}

// ---------------------------------------------------------------------------
// Width and sign (OPERATION.md "Width and sign")
// ---------------------------------------------------------------------------

export type TargetWidthOperation =
  | typeof BitOperations.SignExtend
  | typeof BitOperations.ZeroExtend
  | typeof BitOperations.Truncate
  | typeof BitOperations.Resize;

/** The four operations that write to a stored `targetBits` */
export const TARGET_WIDTH_OPERATIONS: readonly BitOperation[] = [
  BitOperations.SignExtend,
  BitOperations.ZeroExtend,
  BitOperations.Truncate,
  BitOperations.Resize,
];

/** Whether `operation` takes a target width (the body's target-width control) */
export function isTargetWidthOperation(operation: BitOperation): operation is TargetWidthOperation {
  return TARGET_WIDTH_OPERATIONS.includes(operation);
}

/** The widths a target can be: the stored widths, 8 to 1024. There is no 1-bit target */
export const TARGET_WIDTHS: readonly Resolution[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** The stored target as a width, or `null` when it is missing or not a stored width */
export function targetWidthOf(targetBits: number | null | undefined): Resolution | null {
  return TARGET_WIDTHS.find(width => width === targetBits) ?? null;
}

/**
 * Whether the node shows the target-width picker ("To") and stores `targetBits`: the four width
 * operations, and `FTOI`, whose integer width it sets (FLOAT_OPERATION.md, "Conversions")
 */
export function hasTargetWidthPicker(operation: BitOperation): boolean {
  return isTargetWidthOperation(operation) || operation === BitOperations.FloatToInt;
}

/**
 * The `targetBits` a newly created node gets: 16 for `sign-extend`, `zero-extend` and `resize`,
 * the first width above a byte, 8 for `truncate`, and 32 for `FTOI` (C's `int`); `null` means the
 * field is not written. A reader never defaults it.
 */
export function createTargetBits(operation: BitOperation): Resolution | null {
  if (operation === BitOperations.FloatToInt) return 32;
  if (!isTargetWidthOperation(operation)) return null;
  return operation === BitOperations.Truncate ? 8 : 16;
}

/**
 * `sign-extend`, `zero-extend`, `truncate`, `resize`: A at the target width. Growing extends by
 * copies of the top bit (`sign-extend`), by zeros (`zero-extend`, `truncate`) or by A's own sign
 * (`resize`); shrinking keeps the low bits, where all four agree bit for bit. A missing or invalid
 * target gives no value, never a default.
 */
export function changeWidth(
  operation: TargetWidthOperation,
  a: ComputedValue,
  targetBits: number | null | undefined
): ComputedValue {
  const target = targetWidthOf(targetBits);
  if (a === null || target === null) return null;
  switch (operation) {
    case BitOperations.SignExtend:
      // The top bit is the sign whatever A's own reading, so read A signed for the widening
      return { value: widen({ ...a, signed: true }, target, 'sign'), bits: target, signed: true };
    case BitOperations.ZeroExtend:
      return { value: widen(a, target, 'zeros'), bits: target, signed: false };
    case BitOperations.Truncate:
      return { value: widen(a, target, 'zeros'), bits: target, signed: a.signed };
    case BitOperations.Resize:
      return { value: widen(a, target, 'sign'), bits: target, signed: a.signed };
  }
}

/** `as-signed` / `as-unsigned`: the same bits at A's width, read the other way */
export function reinterpret(a: ComputedValue, signed: boolean): ComputedValue {
  if (a === null) return null;
  return { value: patternOf(a), bits: a.bits, signed };
}

/** The widths Grow may land on, smallest first (OPERATION.md, "Width") */
const GROW_WIDTHS: readonly BitIntResolution[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** Whether `bits` signed holds `exact` */
function signedRangeHolds(exact: bigint, bits: BitIntResolution): boolean {
  const limit = 1n << (BigInt(bits) - 1n);
  return exact >= -limit && exact <= limit - 1n;
}

/**
 * The result a wrapping operation produces when the node does **not** wrap (Grow, the default):
 * the exact value at the smallest width in `8 .. 1024` that is at least the widest operand's width
 * and holds it, labelled signed when any operand is signed or the exact result is negative. Past
 * 1024 bits it wraps at 1024 and `overflow` is what tells you (OPERATION.md, "Width"). Only
 * `overflow` can fire here, and only at the cap; carry and borrow belong to Wrap.
 */
function growOutcome(
  operands: readonly Value[],
  exactValue: bigint
): { value: Value; flags: RaisedFlags } {
  const base = widthOf(operands);
  const signed = operands.some(operand => operand.signed) || exactValue < 0n;
  const holds = (bits: BitIntResolution) =>
    signed
      ? signedRangeHolds(exactValue, bits)
      : exactValue >= 0n && exactValue <= maxUnsigned(bits);

  for (const bits of GROW_WIDTHS) {
    if (bits < base) continue;
    if (holds(bits))
      return { value: { value: wrap(exactValue, bits), bits, signed }, flags: { overflow: false } };
  }

  const value = wrap(exactValue, 1024);
  return {
    value: { value, bits: 1024, signed },
    flags: { overflow: exactValue !== readPattern(value, 1024, signed) },
  };
}

/** The six operations the "Wrap at input width" switch applies to (OPERATION.md, "Width") */
export const WRAPPING_OPERATIONS: readonly BitOperation[] = [
  BitOperations.Add,
  BitOperations.Sub,
  BitOperations.Mul,
  BitOperations.Div,
  BitOperations.Negate,
  BitOperations.Absolute,
];

/** Whether this operation offers the Wrap switch (F8) */
export function isWrappingOperation(operation: BitOperation): boolean {
  return WRAPPING_OPERATIONS.includes(operation);
}

/** `add`: A + B. Grow (default) gives the exact sum at its smallest holding width; Wrap adds at
 * the widest operand's width and raises `carry` */
export function add(a: ComputedValue, b: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null || b === null) return { value: null };
  if (!wrapping) return growOutcome([a, b], operandValue(a) + operandValue(b));
  const outcome = arithmeticOutcome(a, b, (va, vb) => va + vb);
  outcome.flags.carry = sumCarries(a, b, outcome.value.bits);
  return outcome;
}

/** `sub`: A - B; Wrap's `borrow` is the unsigned subtraction needing to borrow */
export function sub(a: ComputedValue, b: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null || b === null) return { value: null };
  if (!wrapping) return growOutcome([a, b], operandValue(a) - operandValue(b));
  const outcome = arithmeticOutcome(a, b, (va, vb) => va - vb);
  outcome.flags.borrow = differenceBorrows(a, b, outcome.value.bits);
  return outcome;
}

/** `mul`: A × B; Wrap keeps the low half and raises `carry` for a non-zero high half */
export function mul(a: ComputedValue, b: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null || b === null) return { value: null };
  if (!wrapping) return growOutcome([a, b], operandValue(a) * operandValue(b));
  const outcome = arithmeticOutcome(a, b, (va, vb) => va * vb);
  const bits = outcome.value.bits;
  outcome.flags.carry = widen(a, bits, 'sign') * widen(b, bits, 'sign') > maxUnsigned(bits);
  return outcome;
}

/**
 * `div`: A ÷ B truncated toward zero (`-7 / 2` is `-3`). Zero at B gives no value — the node
 * marks B invalid (`model.ts`). Wrap: most-negative / -1 wraps and raises `overflow`. Grow: the
 * exact quotient (`-128 / -1` is `128` at 16 bits).
 */
export function divide(a: ComputedValue, b: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null || b === null) return { value: null };
  if (isZero(b)) return { value: null };
  const exact = operandValue(a) / operandValue(b);
  return wrapping ? arithmeticOutcome(a, b, () => exact) : growOutcome([a, b], exact);
}

/**
 * `mod`: the remainder of A ÷ B, following the dividend (`-7 % 2` is `-1`), from
 * `q = trunc(A / B); r = A - q * B` — the same `q` `div` takes. Zero at B is invalid, as in `div`;
 * `mod` raises no flags.
 */
export function mod(a: ComputedValue, b: ComputedValue): OperationOutcome {
  if (a === null || b === null) return { value: null };
  if (isZero(b)) return { value: null };
  const bits = widthOf([a, b]);
  const value = wrap(operandValue(a) % operandValue(b), bits);
  return { value: { value, bits, signed: a.signed || b.signed } };
}

/**
 * `negate`: -A. Grow gives the exact negation (`-128` at 8 signed becomes `128` at 16); Wrap
 * keeps A's width, so most-negative stays most-negative and raises `overflow`.
 */
export function negate(a: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null) return { value: null };
  const exact = -operandValue(a);
  if (!wrapping) return growOutcome([a], exact);
  const value = wrap(exact, a.bits);
  return {
    value: { value, bits: a.bits, signed: a.signed },
    flags: { overflow: exact !== readPattern(value, a.bits, a.signed) },
  };
}

/** `absolute`: |A|; Grow grows when needed, Wrap keeps most-negative most-negative with `overflow` */
export function absolute(a: ComputedValue, wrapping = false): OperationOutcome {
  if (a === null) return { value: null };
  const v = operandValue(a);
  const exact = v < 0n ? -v : v;
  if (!wrapping) return growOutcome([a], exact);
  const value = wrap(exact, a.bits);
  return {
    value: { value, bits: a.bits, signed: a.signed },
    flags: { overflow: exact !== readPattern(value, a.bits, a.signed) },
  };
}

/**
 * `min` / `max` compare by value — each operand stands for exactly one integer (Compare) — and
 * give the chosen one's value, signed when any data operand is. The width is the widest operand's,
 * unless the value doesn't fit there with that sign (an unsigned 255 chosen over a signed byte):
 * then it grows as a sum does. A 1024-bit value that a signed result can't hold stays unsigned.
 */
function extreme(a: Value, b: Value, takesFirst: (va: bigint, vb: bigint) => boolean): Value {
  const chosen = takesFirst(operandValue(a), operandValue(b)) ? a : b;
  const value = operandValue(chosen);
  const widest = widthOf([a, b]);
  if (!a.signed && !b.signed) return { value, bits: widest, signed: false };
  const bits = [widest, ...GROW_WIDTHS].find(w => w >= widest && signedRangeHolds(value, w));
  return bits === undefined
    ? { value, bits: widest, signed: false }
    : { value: wrap(value, bits), bits, signed: true };
}

export function min(a: ComputedValue, b: ComputedValue): OperationOutcome {
  if (a === null || b === null) return { value: null };
  return { value: extreme(a, b, (va, vb) => va <= vb) };
}

export function max(a: ComputedValue, b: ComputedValue): OperationOutcome {
  if (a === null || b === null) return { value: null };
  return { value: extreme(a, b, (va, vb) => va >= vb) };
}

// ---------------------------------------------------------------------------
// Composites (GATES.md, "Built-in composites"): the half adder, the full adder,
// the multiplexer
// ---------------------------------------------------------------------------

/** The id of the composites' second output, anchored to the body's Carry row */
export const CARRY_OUT_PORT = 'carry-out';

/** What an adder emits: the sum on `output` and the per-bit carry on `carry-out` */
export interface AdderOutcome {
  sum: ComputedValue;
  carry: ComputedValue;
}

/**
 * `half-adder`: `S = A ^ B`, `C = A & B` per bit, masked to the width (GATES.md, "Half adder").
 * Unsigned at the widest connected operand's width with zero widening, like the gates; with
 * either input unconnected neither output has a value. `C` holds each bit's carry into the bit
 * above, so `A + B = S + 2C` as exact integers at every width.
 */
export function halfAdder(a: ComputedValue, b: ComputedValue): AdderOutcome {
  if (a === null || b === null) return { sum: null, carry: null };
  const bits = widthOf([a, b]);
  const va = widen(a, bits, 'zeros');
  const vb = widen(b, bits, 'zeros');
  return {
    sum: { value: (va ^ vb) & maxUnsigned(bits), bits, signed: false },
    carry: { value: va & vb & maxUnsigned(bits), bits, signed: false },
  };
}

/**
 * `full-adder`: `S = A ^ B ^ CIN`, `C = (A & B) | (A & CIN) | (B & CIN)` per bit (the majority
 * carry), same width and sign rules as `halfAdder`; a 1-bit `CIN` on wider operands carries into
 * bit 0 only. With any of the three unconnected there is no value, and
 * then `A + B + CIN = S + 2C` holds as exact integers.
 */
export function fullAdder(a: ComputedValue, b: ComputedValue, cin: ComputedValue): AdderOutcome {
  if (a === null || b === null || cin === null) return { sum: null, carry: null };
  const bits = widthOf([a, b, cin]);
  const va = widen(a, bits, 'zeros');
  const vb = widen(b, bits, 'zeros');
  const vc = widen(cin, bits, 'zeros');
  return {
    sum: { value: (va ^ vb ^ vc) & maxUnsigned(bits), bits, signed: false },
    carry: { value: ((va & vb) | (va & vc) | (vb & vc)) & maxUnsigned(bits), bits, signed: false },
  };
}

/**
 * `mux`: SEL read as an unsigned integer at its own width picks data input `i`, sent unchanged —
 * its own width and sign, because a multiplexer routes a value rather than computing one. `null`
 * with no SEL, with an index at or past the number of data inputs (SEL's dot is red,
 * `invalidPorts`), and when the picked input is unconnected; inputs SEL does not pick may be
 * unconnected (GATES.md, "Multiplexer")
 */
export function mux(data: readonly ComputedValue[], select: ComputedValue): ComputedValue {
  if (select === null) return null;
  const index = patternOf(select);
  if (index >= BigInt(data.length)) return null;
  const picked = data[Number(index)] ?? null;
  if (picked === null || picked.float === undefined) return picked;
  // An integer operation's result carries no float format tag (FLOAT_OPERATION.md, "The format
  // tag"): the MUX routes the bits and their sign, and a float reads as plain bits after it
  const { float: _tag, ...bits } = picked;
  return bits;
}

// ---------------------------------------------------------------------------
// Flags (OPERATION.md, "Flags")
// ---------------------------------------------------------------------------

/** Which flags each operation can raise (OPERATION.md, "Flags") */
const RAISABLE_FLAGS: Partial<Record<BitOperation, readonly OperationFlag[]>> = {
  [BitOperations.Add]: ['carry', 'overflow'],
  [BitOperations.Sub]: ['borrow', 'overflow'],
  [BitOperations.Mul]: ['carry', 'overflow'],
  [BitOperations.Div]: ['overflow'],
  [BitOperations.Negate]: ['overflow'],
  [BitOperations.Absolute]: ['overflow'],
  // Shifts and rotates always work at A's width, so their carry is always offered (T3)
  [BitOperations.ShiftLeft]: ['carry'],
  [BitOperations.ShiftRight]: ['carry'],
  [BitOperations.ShiftRightUnsigned]: ['carry'],
  [BitOperations.RotateLeft]: ['carry'],
  [BitOperations.RotateRight]: ['carry'],
  // The float operations (FLOAT_OPERATION.md, "Flags"), in the order their rows show them
  ...FLOAT_RAISABLE_FLAGS,
};

/** The flags `operation` can raise, in `OPERATION_FLAGS` order */
export function raisableFlags(operation: BitOperation): readonly OperationFlag[] {
  return RAISABLE_FLAGS[operation] ?? [];
}

/**
 * The flag ports a node exposes: its stored `flags` ∩ what its operation can raise, deduped,
 * in `OPERATION_FLAGS` order. For the six wrapping operations flags belong to Wrap — a node
 * in Grow mode (no `wrap`) exposes none, since only wrapping can raise them. Shifts and
 * rotates always work at A's width and always expose their stored carry (OPERATION.md,
 * "Flags", T3).
 */
export function flagsFor(node: {
  operation: BitOperation;
  flags?: readonly string[] | undefined;
  wrap?: boolean | undefined;
}): OperationFlag[] {
  const stored = node.flags;
  if (!stored || stored.length === 0) return [];
  const raisable = RAISABLE_FLAGS[node.operation];
  if (!raisable) return [];
  // Float operations have no Wrap switch: their flag rows are always offered, as a shift's Carry
  if (
    node.wrap !== true &&
    amountFamilyOf(node.operation) === null &&
    !isFloatOperation(node.operation)
  ) {
    return [];
  }
  return OPERATION_FLAGS.filter(flag => stored.includes(flag) && raisable.includes(flag));
}

/**
 * A float operation's function: its operands in port order, read in the resolved format, and a
 * conversion's stored target (`FTOI`'s width and sign, `FCVT`'s format)
 */
function floatFunction(operation: FloatOperation): OperationFunction {
  const count = floatOperandPorts(operation).length;
  return ({ a, b, c, float, targetBits, targetFormat, unsigned }) =>
    floatOutcome(operation, [a, b, c ?? null].slice(0, count), float ?? null, {
      bits: targetWidthOf(targetBits),
      unsigned: unsigned === true,
      format: targetFormat === undefined ? null : FLOAT_FORMATS[targetFormat],
    });
}

/** The float operations' entries of the table below */
const FLOAT_FUNCTIONS = Object.fromEntries(
  FLOAT_OPERATIONS.map(operation => [operation, floatFunction(operation)])
) as Record<FloatOperation, OperationFunction>;

/** One pure function per operation, keyed by stored id */
export const operationFunctions: Record<BitOperation, OperationFunction> = {
  ...FLOAT_FUNCTIONS,
  [BitOperations.BitwiseNot]: ({ a }) => ({ value: a === null ? null : bitwiseNot(a) }),
  [BitOperations.BitwiseAnd]: ({ inputs }) => ({
    value: logicGate((result, operand) => result & operand, inputs),
  }),
  [BitOperations.BitwiseOr]: ({ inputs }) => ({
    value: logicGate((result, operand) => result | operand, inputs),
  }),
  [BitOperations.BitwiseXor]: ({ inputs }) => ({
    value: logicGate((result, operand) => result ^ operand, inputs),
  }),
  [BitOperations.BitwiseNand]: ({ inputs }) => ({
    value: invertedLogicGate((result, operand) => result & operand, inputs),
  }),
  [BitOperations.BitwiseNor]: ({ inputs }) => ({
    value: invertedLogicGate((result, operand) => result | operand, inputs),
  }),
  [BitOperations.BitwiseXnor]: ({ inputs }) => ({
    value: invertedLogicGate((result, operand) => result ^ operand, inputs),
  }),
  [BitOperations.HalfAdder]: ({ a, b }) => {
    const { sum, carry } = halfAdder(a, b);
    return { value: sum, extra: { [CARRY_OUT_PORT]: carry } };
  },
  [BitOperations.FullAdder]: ({ a, b, cin }) => {
    const { sum, carry } = fullAdder(a, b, cin);
    return { value: sum, extra: { [CARRY_OUT_PORT]: carry } };
  },
  [BitOperations.Mux]: ({ data, select }) => ({ value: mux(data, select) }),
  [BitOperations.ShiftLeft]: ({ a, b, bConnected, amount }) =>
    shiftOutcome(BitOperations.ShiftLeft, a, b, { bConnected, amount }),
  [BitOperations.ShiftRight]: ({ a, b, bConnected, amount }) =>
    shiftOutcome(BitOperations.ShiftRight, a, b, { bConnected, amount }),
  [BitOperations.ShiftRightUnsigned]: ({ a, b, bConnected, amount }) =>
    shiftOutcome(BitOperations.ShiftRightUnsigned, a, b, { bConnected, amount }),
  [BitOperations.Add]: ({ a, b, wrap }) => add(a, b, wrap),
  [BitOperations.Sub]: ({ a, b, wrap }) => sub(a, b, wrap),
  [BitOperations.Mul]: ({ a, b, wrap }) => mul(a, b, wrap),
  [BitOperations.Div]: ({ a, b, wrap }) => divide(a, b, wrap),
  [BitOperations.Mod]: ({ a, b }) => mod(a, b),
  [BitOperations.Negate]: ({ a, wrap }) => negate(a, wrap),
  [BitOperations.Absolute]: ({ a, wrap }) => absolute(a, wrap),
  [BitOperations.Min]: ({ a, b }) => min(a, b),
  [BitOperations.Max]: ({ a, b }) => max(a, b),
  [BitOperations.RotateLeft]: ({ a, b, bConnected, amount }) =>
    rotateOutcome(BitOperations.RotateLeft, a, b, { bConnected, amount }),
  [BitOperations.RotateRight]: ({ a, b, bConnected, amount }) =>
    rotateOutcome(BitOperations.RotateRight, a, b, { bConnected, amount }),
  [BitOperations.Popcount]: ({ a }) => ({ value: popcount(a) }),
  [BitOperations.LeadingZeros]: ({ a }) => ({ value: leadingZeros(a) }),
  [BitOperations.TrailingZeros]: ({ a }) => ({ value: trailingZeros(a) }),
  [BitOperations.HighestBit]: ({ a }) => ({ value: highestBit(a) }),
  [BitOperations.Parity]: ({ a }) => ({ value: parity(a) }),
  [BitOperations.BitTest]: ({ a, b, bConnected, amount }) => bitTest(a, b, { bConnected, amount }),
  [BitOperations.Equals]: ({ a, b }) => ({ value: compare(BitOperations.Equals, a, b) }),
  [BitOperations.NotEquals]: ({ a, b }) => ({ value: compare(BitOperations.NotEquals, a, b) }),
  [BitOperations.LessThan]: ({ a, b }) => ({ value: compare(BitOperations.LessThan, a, b) }),
  [BitOperations.LessOrEqual]: ({ a, b }) => ({ value: compare(BitOperations.LessOrEqual, a, b) }),
  [BitOperations.SignExtend]: ({ a, targetBits }) => ({
    value: changeWidth(BitOperations.SignExtend, a, targetBits),
  }),
  [BitOperations.ZeroExtend]: ({ a, targetBits }) => ({
    value: changeWidth(BitOperations.ZeroExtend, a, targetBits),
  }),
  [BitOperations.Truncate]: ({ a, targetBits }) => ({
    value: changeWidth(BitOperations.Truncate, a, targetBits),
  }),
  [BitOperations.Resize]: ({ a, targetBits }) => ({
    value: changeWidth(BitOperations.Resize, a, targetBits),
  }),
  [BitOperations.AsSigned]: ({ a }) => ({ value: reinterpret(a, true) }),
  [BitOperations.AsUnsigned]: ({ a }) => ({ value: reinterpret(a, false) }),
};
