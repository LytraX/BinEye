/**
 * The float operations as pure functions, beside the integer ones in `operations.ts`
 * (FLOAT_OPERATION.md, "Where the work goes"): each reads its operands' patterns in the node's
 * resolved format and calls the core (`@shared/utils/float/arith`), which computes the exact result and
 * rounds it once. The format resolution and the invalid rules are in `float-format.ts`.
 */
import type { OperationFlag, Resolution } from '@shared/format/words';
import { BitOperation, BitOperations } from '@shared/domain/blocks';
import {
  fabs,
  fadd,
  fcompare,
  fcvt,
  fdiv,
  ffma,
  FloatPredicate,
  fmax,
  fmin,
  fmul,
  fneg,
  fsqrt,
  fsub,
  ftoi,
  itof,
} from '@shared/utils/float/arith';
import type { FloatFormat } from '@shared/utils/float/formats';
import type { FloatFlags, FloatResult, RoundingMode } from '@shared/utils/float/round';
import type { ComputedValue } from '@shared/tools/words/node-values';

type Value = NonNullable<ComputedValue>;

/** The ten arithmetic float operations (FLOAT_OPERATION.md, "Arithmetic") */
export const FLOAT_ARITHMETIC_OPERATIONS = [
  BitOperations.FloatAdd,
  BitOperations.FloatSub,
  BitOperations.FloatMul,
  BitOperations.FloatDiv,
  BitOperations.FloatSqrt,
  BitOperations.FloatFma,
  BitOperations.FloatNegate,
  BitOperations.FloatAbsolute,
  BitOperations.FloatMin,
  BitOperations.FloatMax,
] as const;

/** The four compares: a 1-bit unsigned result (FLOAT_OPERATION.md, "Compare") */
export const FLOAT_COMPARE_OPERATIONS = [
  BitOperations.FloatEquals,
  BitOperations.FloatLessThan,
  BitOperations.FloatLessOrEqual,
  BitOperations.FloatUnordered,
] as const;

/** The three conversions (FLOAT_OPERATION.md, "Conversions") */
export const FLOAT_CONVERSION_OPERATIONS = [
  BitOperations.IntToFloat,
  BitOperations.FloatToInt,
  BitOperations.FloatConvert,
] as const;

/** The 17 float operations, in the Float group's order */
export const FLOAT_OPERATIONS = [
  ...FLOAT_ARITHMETIC_OPERATIONS,
  ...FLOAT_COMPARE_OPERATIONS,
  ...FLOAT_CONVERSION_OPERATIONS,
] as const;

export type FloatOperation = (typeof FLOAT_OPERATIONS)[number];

type FloatCompareOperation = (typeof FLOAT_COMPARE_OPERATIONS)[number];

/**
 * Whether `operation` is a float operation: it has a float format (the format control), and every
 * operand but `ITOF`'s integer is read in it
 */
export function isFloatOperation(operation: BitOperation): operation is FloatOperation {
  return (FLOAT_OPERATIONS as readonly BitOperation[]).includes(operation);
}

/** The float operations that read A only */
const UNARY_FLOAT_OPERATIONS: readonly BitOperation[] = [
  BitOperations.FloatSqrt,
  BitOperations.FloatNegate,
  BitOperations.FloatAbsolute,
  BitOperations.IntToFloat,
  BitOperations.FloatToInt,
  BitOperations.FloatConvert,
];

/** The float operations that round, and so show the rounding row ("Rounding") */
const ROUNDING_FLOAT_OPERATIONS: readonly BitOperation[] = [
  BitOperations.FloatAdd,
  BitOperations.FloatSub,
  BitOperations.FloatMul,
  BitOperations.FloatDiv,
  BitOperations.FloatSqrt,
  BitOperations.FloatFma,
  BitOperations.IntToFloat,
  BitOperations.FloatConvert,
];

/** Whether the operation can round, so its node shows the rounding row */
export function hasRoundingRow(operation: BitOperation): boolean {
  return ROUNDING_FLOAT_OPERATIONS.includes(operation);
}

/**
 * A float operation's receivers, in port order: A, then B, then ADDEND (`input-c`). Each is read
 * in the node's format, but `ITOF`'s A, which is an integer of any width
 */
export function floatOperandPorts(operation: FloatOperation): readonly string[] {
  if (UNARY_FLOAT_OPERATIONS.includes(operation)) return ['input-a'];
  if (operation === BitOperations.FloatFma) return ['input-a', 'input-b', 'input-c'];
  return ['input-a', 'input-b'];
}

/**
 * The flags each float operation can raise, in the order its rows show them: IEEE's and RISC-V's
 * `NV DZ OF UF NX` (FLOAT_OPERATION.md, "Flags"). `FNEG` and `FABS` raise none
 */
export const FLOAT_RAISABLE_FLAGS: Readonly<Record<FloatOperation, readonly OperationFlag[]>> = {
  [BitOperations.FloatAdd]: ['invalid', 'overflow', 'underflow', 'inexact'],
  [BitOperations.FloatSub]: ['invalid', 'overflow', 'underflow', 'inexact'],
  [BitOperations.FloatMul]: ['invalid', 'overflow', 'underflow', 'inexact'],
  [BitOperations.FloatDiv]: ['invalid', 'divide-by-zero', 'overflow', 'underflow', 'inexact'],
  // the root can't overflow or underflow in any of the eight formats ("Flags", notes)
  [BitOperations.FloatSqrt]: ['invalid', 'inexact'],
  [BitOperations.FloatFma]: ['invalid', 'overflow', 'underflow', 'inexact'],
  [BitOperations.FloatNegate]: [],
  [BitOperations.FloatAbsolute]: [],
  [BitOperations.FloatMin]: ['invalid'],
  [BitOperations.FloatMax]: ['invalid'],
  // the compares: a signaling NaN (FEQ, FUNORD), any NaN (FLT, FLE)
  [BitOperations.FloatEquals]: ['invalid'],
  [BitOperations.FloatLessThan]: ['invalid'],
  [BitOperations.FloatLessOrEqual]: ['invalid'],
  [BitOperations.FloatUnordered]: ['invalid'],
  // the smallest nonzero integer is 1, so ITOF can't underflow
  [BitOperations.IntToFloat]: ['overflow', 'inexact'],
  // NaN, ±∞ or out of range; a dropped fraction
  [BitOperations.FloatToInt]: ['invalid', 'inexact'],
  [BitOperations.FloatConvert]: ['invalid', 'overflow', 'underflow', 'inexact'],
};

/** Each compare's IEEE predicate (FLOAT_OPERATION.md, "Compare") */
const PREDICATES: Record<FloatCompareOperation, FloatPredicate> = {
  [BitOperations.FloatEquals]: 'equal',
  [BitOperations.FloatLessThan]: 'less',
  [BitOperations.FloatLessOrEqual]: 'less-or-equal',
  [BitOperations.FloatUnordered]: 'unordered',
};

/** The resolved format and mode a float operation computes in (`float-format.ts` resolves them) */
export interface FloatSetting {
  format: FloatFormat;
  rounding: RoundingMode;
}

/**
 * What a conversion writes, from its stored fields: `FTOI`'s integer width and sign, `FCVT`'s
 * format. Either one unset means no value; nothing is guessed ("Invalid and empty")
 */
export interface FloatTarget {
  /** `FTOI`'s `targetBits`, `null` when missing or not a stored width */
  bits: Resolution | null;
  /** `FTOI`'s "Unsigned result" */
  unsigned: boolean;
  /** `FCVT`'s `targetFormat`, `null` when missing */
  format: FloatFormat | null;
}

/** The core's five flags as the node's flag ports */
function raisedFlags(flags: FloatFlags): Partial<Record<OperationFlag, boolean>> {
  return {
    invalid: flags.invalid,
    'divide-by-zero': flags.divideByZero,
    overflow: flags.overflow,
    underflow: flags.underflow,
    inexact: flags.inexact,
  };
}

/** The core's answer for one arithmetic operation, from the operands' patterns */
function arithmeticResult(
  operation: FloatOperation,
  [a, b, c]: readonly bigint[],
  { format, rounding }: FloatSetting
): FloatResult | null {
  switch (operation) {
    case BitOperations.FloatAdd:
      return fadd(a, b, format, rounding);
    case BitOperations.FloatSub:
      return fsub(a, b, format, rounding);
    case BitOperations.FloatMul:
      return fmul(a, b, format, rounding);
    case BitOperations.FloatDiv:
      return fdiv(a, b, format, rounding);
    case BitOperations.FloatSqrt:
      return fsqrt(a, format, rounding);
    case BitOperations.FloatFma:
      return ffma(a, b, c, format, rounding);
    case BitOperations.FloatNegate:
      return fneg(a, format);
    case BitOperations.FloatAbsolute:
      return fabs(a, format);
    case BitOperations.FloatMin:
      return fmin(a, b, format);
    case BitOperations.FloatMax:
      return fmax(a, b, format);
    default:
      return null;
  }
}

/** The exact integer an operand stands for, read by its own sign (`operandValue`'s rule) */
function integerOf(value: Value): bigint {
  const pattern = value.value & ((1n << BigInt(value.bits)) - 1n);
  const negative = value.signed && (pattern >> BigInt(value.bits - 1)) & 1n;
  return negative ? pattern - (1n << BigInt(value.bits)) : pattern;
}

/** A float pattern as a result: its format's width, unsigned, tagged ("The format tag") */
function floatValue(pattern: bigint, format: FloatFormat): Value {
  return { value: pattern, bits: format.bits as Value['bits'], signed: false, float: format.name };
}

interface FloatOutcome {
  value: ComputedValue;
  flags?: Partial<Record<OperationFlag, boolean>>;
}

/**
 * One float operation: the operands (in `floatOperandPorts` order) read as patterns of the
 * resolved format, but `ITOF`'s integer, read by its own sign. Results ("The result's sign, and
 * the format tag"):
 * - the arithmetic, `ITOF` and `FCVT`: a pattern of the node's format (`FCVT`: its target),
 *   unsigned - a float's sign bit is not a two's-complement sign - and tagged with the format;
 * - the compares: 1 or 0, one bit, unsigned, untagged;
 * - `FTOI`: an integer of `targetBits` bits, signed unless "Unsigned result", untagged.
 * No value when an operand is missing, the node has no format (an invalid input:
 * `float-format.ts`), or a conversion's target is unset.
 */
export function floatOutcome(
  operation: FloatOperation,
  operands: readonly ComputedValue[],
  setting: FloatSetting | null,
  target: FloatTarget = { bits: null, unsigned: false, format: null }
): FloatOutcome {
  if (setting === null || operands.some(operand => operand === null)) return { value: null };
  const { format, rounding } = setting;
  const values = operands as readonly Value[];
  const mask = (1n << BigInt(format.bits)) - 1n;
  const patterns = values.map(operand => operand.value & mask);

  switch (operation) {
    case BitOperations.FloatEquals:
    case BitOperations.FloatLessThan:
    case BitOperations.FloatLessOrEqual:
    case BitOperations.FloatUnordered: {
      const [a, b] = patterns;
      const { pattern, flags } = fcompare(a, b, format, PREDICATES[operation]);
      return { value: { value: pattern, bits: 1, signed: false }, flags: raisedFlags(flags) };
    }
    case BitOperations.IntToFloat: {
      const { pattern, flags } = itof(integerOf(values[0]), format, rounding);
      return { value: floatValue(pattern, format), flags: raisedFlags(flags) };
    }
    case BitOperations.FloatToInt: {
      if (target.bits === null) return { value: null };
      const signed = !target.unsigned;
      const { pattern, flags } = ftoi(patterns[0], format, target.bits, signed);
      return { value: { value: pattern, bits: target.bits, signed }, flags: raisedFlags(flags) };
    }
    case BitOperations.FloatConvert: {
      if (target.format === null) return { value: null };
      const { pattern, flags } = fcvt(patterns[0], format, target.format, rounding);
      return { value: floatValue(pattern, target.format), flags: raisedFlags(flags) };
    }
    default: {
      const result = arithmeticResult(operation, patterns, setting);
      if (result === null) return { value: null };
      return { value: floatValue(result.pattern, format), flags: raisedFlags(result.flags) };
    }
  }
}
