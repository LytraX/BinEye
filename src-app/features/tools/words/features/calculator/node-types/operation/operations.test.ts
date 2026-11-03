/**
 * The seven operations as pure functions (`operations.ts`), tested against what 2.0 computes:
 * the shift oracle is `shiftValue` exactly as it stood on master (`41d795b`), and the bit logic
 * is checked at every input count, width and gap the node allows. Spec:
 * docs/en/architecture/sheets/calculator/nodes/OPERATION.md, task T1.
 */
import { Resolution } from '@shared/format/document';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { ComputeContext, NodeInputs } from '../types';
import { OperationNode, operationModel } from './model';
import {
  bitwiseNot,
  isShiftOperation,
  logicGate,
  operationFunctions,
  shiftValue,
  widthOf,
} from './operations';

const NO_SHEETS: ComputeContext = { references: new Map() };

type Value = NonNullable<ComputedValue>;
const v = (value: bigint, bits: BitIntResolution = 8, signed = false): Value => ({
  value,
  bits,
  signed,
});

const mask = (bits: number) => (1n << BigInt(bits)) - 1n;

/** Run an operation the way the evaluator does: `values` are the receiver port values */
function compute(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  options: { inputCount?: number; source?: CalculatorNode } = {}
): ComputedValue {
  const node: OperationNode = {
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
    ...(options.inputCount !== undefined && { inputCount: options.inputCount }),
  };
  const inputs: NodeInputs = {
    value: port => values[port] ?? null,
    source: () => options.source,
  };
  return operationModel.compute(node, inputs, NO_SHEETS)[0][1];
}

/** A signed Number node feeding `input-a` (the only signed source in this task) */
function signedNumber(value: bigint, bits: BitIntResolution): CalculatorNode {
  return {
    id: 'src',
    type: CalculatorNodeTypes.Number,
    x: 0,
    y: 0,
    refId: null,
    int: value,
    // 1-bit widths are value-only, but the sign lookup here only reads `signMap`
    intResolution: bits as Resolution,
    signMap: { [`0:${bits}`]: true },
  };
}

/**
 * The oracle: 2.0's `shiftValue` (master `41d795b`) frozen here. The moved code and this copy
 * may only ever disagree if the move changed behaviour, which is exactly what this tests.
 */
function shiftValue20(
  operation: BitOperation,
  value: bigint,
  bits: BitIntResolution,
  amount: bigint,
  signed: boolean
): bigint {
  const width = BigInt(bits);
  const m = (1n << width) - 1n;
  const a = value & m;
  const negative =
    operation === BitOperations.ShiftRight && signed && ((a >> (width - 1n)) & 1n) === 1n;
  if (amount >= width) return negative ? m : 0n;
  switch (operation) {
    case BitOperations.ShiftLeft:
      return (a << amount) & m;
    case BitOperations.ShiftRightUnsigned:
      return a >> amount;
    case BitOperations.ShiftRight:
      return negative ? (a >> amount) | (m ^ (m >> amount)) : a >> amount;
    default:
      throw new Error('not a shift');
  }
}

describe('the operation table', () => {
  it('has one function per stored operation id', () => {
    const ids = Object.values(BitOperations);
    expect(Object.keys(operationFunctions).sort()).toEqual([...ids].sort());
    for (const id of ids) expect(operationFunctions[id]).toBeInstanceOf(Function);
  });

  it('names the shifts and only the shifts', () => {
    expect(isShiftOperation(BitOperations.ShiftLeft)).toBe(true);
    expect(isShiftOperation(BitOperations.ShiftRight)).toBe(true);
    expect(isShiftOperation(BitOperations.ShiftRightUnsigned)).toBe(true);
    expect(isShiftOperation(BitOperations.BitwiseAnd)).toBe(false);
    expect(isShiftOperation(BitOperations.BitwiseNot)).toBe(false);
  });
});

describe('AND / OR / XOR', () => {
  const GATES = [BitOperations.BitwiseAnd, BitOperations.BitwiseOr, BitOperations.BitwiseXor];
  const FOLD: Record<string, (x: bigint, y: bigint) => bigint> = {
    [BitOperations.BitwiseAnd]: (x, y) => x & y,
    [BitOperations.BitwiseOr]: (x, y) => x | y,
    [BitOperations.BitwiseXor]: (x, y) => x ^ y,
  };
  const LABELS = ['a', 'b', 'c', 'd', 'e', 'f'];
  const OPERANDS: [bigint, BitIntResolution][] = [
    [0b11001100n, 8],
    [0x0f0fn, 16],
    [0x12345678n, 32],
    [0x0ff0n, 16],
    [0b10101010101010101010101010101010n, 32],
    [mask(64), 64],
  ];

  it.each(GATES.flatMap(op => [2, 3, 4, 5, 6].map(count => [op, count] as const)))(
    '%s with %i connected inputs',
    (op, count) => {
      const values: Record<string, ComputedValue> = {};
      OPERANDS.slice(0, count).forEach(
        ([value, bits], i) => (values[`input-${LABELS[i]}`] = v(value, bits))
      );
      const expected =
        OPERANDS.slice(0, count)
          .map(([x]) => x)
          .reduce(FOLD[op]) & mask(Math.max(...OPERANDS.slice(0, count).map(([, b]) => b)));
      expect(compute(op, values, { inputCount: count })).toEqual({
        value: expected,
        bits: Math.max(...OPERANDS.slice(0, count).map(([, b]) => b)),
        signed: false,
      });
    }
  );

  it.each(GATES)('%s with gaps: only the connected ports count', op => {
    // inputCount 6, but only ports b and f carry values
    const value = compute(
      op,
      { 'input-b': v(0b11110000n, 8), 'input-f': v(0b00111100n, 8) },
      { inputCount: 6 }
    );
    const expected =
      op === BitOperations.BitwiseAnd
        ? 0b00110000n
        : op === BitOperations.BitwiseOr
          ? 0b11111100n
          : 0b11001100n;
    expect(value).toEqual({ value: expected, bits: 8, signed: false });
  });

  it.each(GATES)('%s of one or zero connected inputs gives no value', op => {
    expect(compute(op, { 'input-a': v(0xffn, 8) }, { inputCount: 2 })).toBeNull();
    expect(compute(op, {}, { inputCount: 3 })).toBeNull();
    // a connected input that carries no value counts as unconnected
    expect(compute(op, { 'input-a': v(0xffn, 8), 'input-b': null }, { inputCount: 2 })).toBeNull();
  });

  it('takes the widest input’s width', () => {
    for (const op of GATES) {
      const value = compute(
        op,
        {
          'input-a': v(0x01n, 8),
          'input-b': v(0x0100n, 16),
          'input-c': v(0n, 32),
          'input-d': v(1n, 64),
        },
        { inputCount: 4 }
      );
      expect(value?.bits).toBe(64);
    }
  });

  it('widens narrower operands by zeros: 0xFF AND 0x0100 is 0 at any width', () => {
    expect(
      compute(BitOperations.BitwiseAnd, { 'input-a': v(0xffn, 8), 'input-b': v(0x0100n, 16) })
    ).toEqual({
      value: 0n,
      bits: 16,
      signed: false,
    });
  });

  it('is unsigned even when both operands are signed (0xFF AND 0xFF reads 255, not -1)', () => {
    expect(
      compute(BitOperations.BitwiseAnd, {
        'input-a': v(0xffn, 8, true),
        'input-b': v(0xffn, 8, true),
      })
    ).toEqual({ value: 0xffn, bits: 8, signed: false });
  });
});

describe('NOT', () => {
  it.each([
    [0x0fn, 8, 0xf0n],
    [0n, 32, 0xffffffffn],
    [0x1234n, 16, 0xedcbn],
    [1n, 1024, mask(1024) ^ 1n],
  ] as const)('NOT 0x%s at %i bits', (value, bits, expected) => {
    expect(compute(BitOperations.BitwiseNot, { 'input-a': v(value, bits) })).toEqual({
      value: expected,
      bits,
      signed: false,
    });
  });

  it('keeps a 1-bit value 1 bit', () => {
    expect(bitwiseNot(v(0n, 1))).toEqual({ value: 1n, bits: 1, signed: false });
  });

  it('is unsigned, and without an input gives no value', () => {
    expect(compute(BitOperations.BitwiseNot, { 'input-a': v(0x0fn, 8, true) })).toEqual({
      value: 0xf0n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.BitwiseNot, {})).toBeNull();
  });
});

describe('shifts', () => {
  const SHIFTS = [
    BitOperations.ShiftLeft,
    BitOperations.ShiftRight,
    BitOperations.ShiftRightUnsigned,
  ];
  const WIDTHS: BitIntResolution[] = [1, 8, 16, 64, 1024];

  /** A: the top bit and bit 0 set; for >> the source is a signed Number when `signed` */
  const cases = SHIFTS.flatMap(op =>
    [false, true].flatMap(signed =>
      WIDTHS.flatMap(w =>
        [0n, 1n, BigInt(w - 1), BigInt(w), BigInt(w + 1), 2n ** 40n].map(
          amount => [op, signed, w, amount] as const
        )
      )
    )
  );

  it.each(cases)('%s signed=%s, %i-bit A, amount %s', (op, signed, w, amount) => {
    const a = (1n << BigInt(w - 1)) | 1n;
    const value = compute(
      op,
      { 'input-a': v(a, w), 'input-b': v(amount, 8) },
      signed ? { source: signedNumber(a, w) } : {}
    );
    expect(value).toEqual({
      value: shiftValue20(op, a, w, amount, signed),
      bits: w,
      signed: false,
    });
  });

  it('fills ones only for >> from a signed Number, and zeros for >>>', () => {
    // hand-computed 2.0 pins, independent of the oracle
    const from = signedNumber(0x80n, 8);
    expect(
      compute(
        BitOperations.ShiftRight,
        { 'input-a': v(0x80n, 8), 'input-b': v(1n, 8) },
        { source: from }
      )
    ).toEqual({ value: 0xc0n, bits: 8, signed: false });
    expect(
      compute(
        BitOperations.ShiftRightUnsigned,
        { 'input-a': v(0x80n, 8), 'input-b': v(1n, 8) },
        { source: from }
      )
    ).toEqual({ value: 0x40n, bits: 8, signed: false });
    expect(
      compute(
        BitOperations.ShiftLeft,
        { 'input-a': v(0x80n, 8), 'input-b': v(1n, 8) },
        { source: from }
      )
    ).toEqual({
      value: 0n,
      bits: 8,
      signed: false,
    });
    // a positive signed A shifts into zeros
    expect(
      compute(
        BitOperations.ShiftRight,
        { 'input-a': v(0x71n, 8), 'input-b': v(1n, 8) },
        { source: signedNumber(0x71n, 8) }
      )
    ).toEqual({ value: 0x38n, bits: 8, signed: false });
  });

  it('only reads the sign from a Number source: an operation feeding A is unsigned', () => {
    // A = 0x80 from an AND, not from a Number node: >> fills zeros
    expect(
      compute(BitOperations.ShiftRight, { 'input-a': v(0x80n, 8), 'input-b': v(1n, 8) })
    ).toEqual({
      value: 0x40n,
      bits: 8,
      signed: false,
    });
  });

  it('shifts everything out at amounts >= the width, and does not build huge BigInts', () => {
    const huge = 2n ** 40n;
    expect(
      compute(BitOperations.ShiftLeft, { 'input-a': v(1n, 1024), 'input-b': v(huge, 8) })
    ).toEqual({
      value: 0n,
      bits: 1024,
      signed: false,
    });
    expect(
      compute(
        BitOperations.ShiftRight,
        { 'input-a': v(mask(1024), 1024), 'input-b': v(huge, 8) },
        { source: signedNumber(mask(1024), 1024) }
      )
    ).toEqual({ value: mask(1024), bits: 1024, signed: false });
  });

  it('needs both operands', () => {
    expect(compute(BitOperations.ShiftLeft, { 'input-a': v(1n, 8) })).toBeNull();
    expect(compute(BitOperations.ShiftRight, { 'input-b': v(1n, 8) })).toBeNull();
  });

  it('the moved shiftValue matches the frozen 2.0 copy', () => {
    for (const op of SHIFTS) {
      expect(shiftValue(op as never, 0x81n, 8, 1n, true)).toBe(
        shiftValue20(op, 0x81n, 8, 1n, true)
      );
      expect(shiftValue(op as never, 0xfcn, 8, 2n, false)).toBe(
        shiftValue20(op, 0xfcn, 8, 2n, false)
      );
    }
  });
});

describe('widthOf', () => {
  it('is the widest operand, in any order', () => {
    expect(widthOf([v(0n, 64), v(0n, 8), v(0n, 32)])).toBe(64);
    expect(widthOf([v(1n, 1), v(0n, 8)])).toBe(8);
    expect(widthOf([v(1n, 1), v(0n, 1)])).toBe(1);
  });
});

describe('logicGate', () => {
  it('needs two operands and masks to the widest', () => {
    const and = (x: bigint, y: bigint) => x & y;
    expect(logicGate(and, [v(0xffn, 8)])).toBeNull();
    expect(logicGate(and, [])).toBeNull();
    expect(logicGate(and, [v(0x1ffn, 16), v(0xfn, 8)])).toEqual({
      value: 0xfn,
      bits: 16,
      signed: false,
    });
  });
});
