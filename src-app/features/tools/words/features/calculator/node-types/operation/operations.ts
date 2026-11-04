/**
 * The operations as a table of small pure functions, moved out of `computeOperation` unchanged:
 * every function reads its operands and returns a result, touching no node and no store. `model.ts`
 * keeps the ports and the dispatch. See docs/en/architecture/sheets/calculator/nodes/OPERATION.md,
 * "Where the work goes".
 */
import { OPERATION_FLAGS, type OperationFlag } from '@shared/format/document';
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
  /** The node's "Wrap at input width" switch; absent or false means Grow (F8) */
  wrap?: boolean;
}

/** The flags an operation raised with its result; only flags it can raise appear */
export type RaisedFlags = Partial<Record<OperationFlag, boolean>>;

/** What one operation function returns: the result value and the flags it raised */
export interface OperationOutcome {
  value: ComputedValue;
  flags?: RaisedFlags;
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

/** The mask of a `bits`-wide value */
function maskOf(bits: BitIntResolution): bigint {
  return (1n << BigInt(bits)) - 1n;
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
  return value.value & maskOf(value.bits);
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
  if (width <= value.bits) return pattern & maskOf(width);
  if (widening === 'sign' && value.signed && isNegativePattern(pattern, value.bits)) {
    return pattern | (maskOf(width) ^ maskOf(value.bits));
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
  return exact & maskOf(bits);
}

/** Read a `bits`-bit pattern as the integer it stands for under the given sign */
function readPattern(pattern: bigint, bits: BitIntResolution, signed: boolean): bigint {
  const masked = pattern & maskOf(bits);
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
  return widen(a, bits, 'sign') + widen(b, bits, 'sign') > maskOf(bits);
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
    signed ? signedRangeHolds(exactValue, bits) : exactValue >= 0n && exactValue <= maskOf(bits);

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
  outcome.flags.carry = widen(a, bits, 'sign') * widen(b, bits, 'sign') > maskOf(bits);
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
 * hand the chosen operand back whole: its pattern widened to the result width by its own sign,
 * with the result sign from the "any data operand is signed" rule. Equal values return A.
 */
function extreme(a: Value, b: Value, takesFirst: (va: bigint, vb: bigint) => boolean): Value {
  const chosen = takesFirst(operandValue(a), operandValue(b)) ? a : b;
  const bits = widthOf([a, b]);
  return { value: widen(chosen, bits, 'sign'), bits, signed: a.signed || b.signed };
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
// Flags (OPERATION.md, "Flags")
// ---------------------------------------------------------------------------

/** Which flags each operation can raise; the shifts' carry is T3, everything else has none */
const RAISABLE_FLAGS: Partial<Record<BitOperation, readonly OperationFlag[]>> = {
  [BitOperations.Add]: ['carry', 'overflow'],
  [BitOperations.Sub]: ['borrow', 'overflow'],
  [BitOperations.Mul]: ['carry', 'overflow'],
  [BitOperations.Div]: ['overflow'],
  [BitOperations.Negate]: ['overflow'],
  [BitOperations.Absolute]: ['overflow'],
};

/** The flags `operation` can raise, in `OPERATION_FLAGS` order */
export function raisableFlags(operation: BitOperation): readonly OperationFlag[] {
  return RAISABLE_FLAGS[operation] ?? [];
}

/**
 * The flag ports a node exposes: its stored `flags` ∩ what its operation can raise, deduped,
 * in `OPERATION_FLAGS` order. Flags belong to Wrap — a node in Grow mode (no `wrap`) exposes
 * none, since only wrapping can raise them (OPERATION.md, "Flags").
 */
export function flagsFor(node: {
  operation: BitOperation;
  flags?: readonly OperationFlag[] | undefined;
  wrap?: boolean | undefined;
}): OperationFlag[] {
  const stored = node.flags;
  if (node.wrap !== true || !stored || stored.length === 0) return [];
  const raisable = RAISABLE_FLAGS[node.operation];
  if (!raisable) return [];
  return OPERATION_FLAGS.filter(flag => stored.includes(flag) && raisable.includes(flag));
}

/** One pure function per operation, keyed by stored id */
export const operationFunctions: Record<BitOperation, OperationFunction> = {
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
  [BitOperations.ShiftLeft]: ({ a, b }) => ({
    value: shift(BitOperations.ShiftLeft, a, b, false),
  }),
  [BitOperations.ShiftRight]: ({ a, b, aSigned }) => ({
    value: shift(BitOperations.ShiftRight, a, b, aSigned),
  }),
  [BitOperations.ShiftRightUnsigned]: ({ a, b }) => ({
    value: shift(BitOperations.ShiftRightUnsigned, a, b, false),
  }),
  [BitOperations.Add]: ({ a, b, wrap }) => add(a, b, wrap),
  [BitOperations.Sub]: ({ a, b, wrap }) => sub(a, b, wrap),
  [BitOperations.Mul]: ({ a, b, wrap }) => mul(a, b, wrap),
  [BitOperations.Div]: ({ a, b, wrap }) => divide(a, b, wrap),
  [BitOperations.Mod]: ({ a, b }) => mod(a, b),
  [BitOperations.Negate]: ({ a, wrap }) => negate(a, wrap),
  [BitOperations.Absolute]: ({ a, wrap }) => absolute(a, wrap),
  [BitOperations.Min]: ({ a, b }) => min(a, b),
  [BitOperations.Max]: ({ a, b }) => max(a, b),
};
