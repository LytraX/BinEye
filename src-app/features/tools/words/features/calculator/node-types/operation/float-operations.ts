/**
 * The float operations as pure functions, beside the integer ones in `operations.ts`
 * (FLOAT_OPERATION.md, "Where the work goes"): each reads its operands' patterns in the node's
 * resolved format and calls the core (`@utils/float/arith`), which computes the exact result and
 * rounds it once. The format resolution and the invalid rules are in `float-format.ts`.
 */
import type { OperationFlag } from '@shared/format/document';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { fabs, fadd, fdiv, ffma, fmax, fmin, fmul, fneg, fsqrt, fsub } from '@utils/float/arith';
import type { FloatFormat } from '@utils/float/formats';
import type { FloatFlags, FloatResult, RoundingMode } from '@utils/float/round';
import type { ComputedValue } from '../../hooks/use-node-values';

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

export type FloatOperation = (typeof FLOAT_ARITHMETIC_OPERATIONS)[number];

/** Whether `operation` is a float operation: it reads its operands in a float format */
export function isFloatOperation(operation: BitOperation): operation is FloatOperation {
  return (FLOAT_ARITHMETIC_OPERATIONS as readonly BitOperation[]).includes(operation);
}

/** The float operations that read A only */
const UNARY_FLOAT_OPERATIONS: readonly BitOperation[] = [
  BitOperations.FloatSqrt,
  BitOperations.FloatNegate,
  BitOperations.FloatAbsolute,
];

/** The float operations that round, and so show the rounding row ("Rounding") */
const ROUNDING_FLOAT_OPERATIONS: readonly BitOperation[] = [
  BitOperations.FloatAdd,
  BitOperations.FloatSub,
  BitOperations.FloatMul,
  BitOperations.FloatDiv,
  BitOperations.FloatSqrt,
  BitOperations.FloatFma,
];

/** Whether the operation can round, so its node shows the rounding row */
export function hasRoundingRow(operation: BitOperation): boolean {
  return ROUNDING_FLOAT_OPERATIONS.includes(operation);
}

/** A float operation's operand ports, in port order: A, then B, then ADDEND (`input-c`) */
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
};

/** The resolved format and mode a float operation computes in (`float-format.ts` resolves them) */
export interface FloatSetting {
  format: FloatFormat;
  rounding: RoundingMode;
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

/** The core's answer for one operation, from the operands' patterns */
function coreResult(
  operation: FloatOperation,
  [a, b, c]: readonly bigint[],
  { format, rounding }: FloatSetting
): FloatResult {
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
  }
}

/**
 * One float operation: the operands (in `floatOperandPorts` order) read as patterns of the
 * resolved format, the result a pattern of that format. The result is unsigned - a float's sign
 * bit is not a two's-complement sign - and carries the format tag ("The result's sign, and the
 * format tag"). No value when an operand is missing or the node has no format (an invalid input:
 * `float-format.ts`).
 */
export function floatOutcome(
  operation: FloatOperation,
  operands: readonly ComputedValue[],
  setting: FloatSetting | null
): { value: ComputedValue; flags?: Partial<Record<OperationFlag, boolean>> } {
  if (setting === null || operands.some(operand => operand === null)) return { value: null };
  const mask = (1n << BigInt(setting.format.bits)) - 1n;
  const patterns = (operands as readonly Value[]).map(operand => operand.value & mask);
  const { pattern, flags } = coreResult(operation, patterns, setting);
  const value: Value = {
    value: pattern,
    bits: setting.format.bits as Value['bits'],
    signed: false,
    float: setting.format.name,
  };
  return { value, flags: raisedFlags(flags) };
}
