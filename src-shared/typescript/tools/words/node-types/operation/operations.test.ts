/**
 * The operations as pure functions (`operations.ts`): the seven of 2.0 tested against what 2.0
 * computes (the shift oracle is `shiftValue` exactly as it stood on master `41d795b`, and the bit
 * logic is checked at every input count, width and gap the node allows), and the nine arithmetic
 * operations of 4.1 tested against 64-bit typed arrays and exact BigInt properties at every width.
 * Spec: docs/en/architecture/sheets/calculator/nodes/OPERATION.md, "Logic" and "Arithmetic".
 */
import { OPERATION_FLAGS, OperationFlag } from '@shared/format/words';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue, PortValues } from '@shared/tools/words/node-values';
import type { ComputeContext, NodeInputs, ValidityContext } from '../model-types';
import {
  carryAnchorId,
  clampedInputCount,
  detailRowMode,
  getNodeDynamicInputCountDefinitions,
  hasCarryRow,
  operationCopyText,
  OperationNode,
  operationModel,
} from './model';
import {
  absolute as absoluteBase,
  add as addBase,
  amountControlState,
  amountFamilyOf,
  amountFor,
  amountMax,
  amountSourceOf,
  bitwiseNot,
  CARRY_OUT_PORT,
  createAmount,
  divide as divideBase,
  flagPortValue,
  flagsFor,
  fullAdder,
  halfAdder,
  invertedLogicGate,
  isShiftOperation,
  isWrappingOperation,
  logicGate,
  max,
  min,
  mod,
  mul as mulBase,
  mux,
  negate as negateBase,
  operationFunctions,
  raisableFlags,
  rotateValue,
  shiftValue,
  sub as subBase,
  widthOf,
} from './operations';

// Grow is the default, and the fixed-width rules these describes assert
// are the Wrap rules — so the six wrapping functions are bound here at `wrap = true`. The Grow
// tests call the `*Base` functions, which default to Grow.
const add = (a: ComputedValue, b: ComputedValue) => addBase(a, b, true);
const sub = (a: ComputedValue, b: ComputedValue) => subBase(a, b, true);
const mul = (a: ComputedValue, b: ComputedValue) => mulBase(a, b, true);
const divide = (a: ComputedValue, b: ComputedValue) => divideBase(a, b, true);
const negate = (a: ComputedValue) => negateBase(a, true);
const absolute = (a: ComputedValue) => absoluteBase(a, true);

const NO_SHEETS: ComputeContext = { references: new Map() };

type Value = NonNullable<ComputedValue>;
const v = (value: bigint, bits: BitIntResolution = 8, signed = false): Value => ({
  value,
  bits,
  signed,
});

const mask = (bits: number) => (1n << BigInt(bits)) - 1n;

/** The value a test expects to be there; the lint forbids `!`, so it fails loudly here */
function the<T>(value: T | null | undefined): NonNullable<T> {
  if (value === null || value === undefined) throw new Error('expected a value, got none');
  return value as NonNullable<T>;
}

/** Run an operation the way the evaluator does; returns every port entry it emits */
function computeEntries(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  options: {
    inputCount?: number;
    flags?: OperationFlag[];
    wrap?: boolean;
    source?: CalculatorNode;
    /** The stored `amount` (T3): absent means the amount port decides */
    amount?: number;
    /** A source for `input-b` with no value on it: a connected, silent amount port */
    bSource?: CalculatorNode;
  } = {}
): [string, ComputedValue][] {
  const node: OperationNode = {
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
    ...(options.inputCount !== undefined && { inputCount: options.inputCount }),
    // stored flags mean Wrap mode (F8): Grow mode exposes no flag ports
    ...(options.flags !== undefined && { flags: options.flags, wrap: options.wrap ?? true }),
    ...(options.wrap !== undefined && options.flags === undefined && { wrap: options.wrap }),
    ...(options.amount !== undefined && { amount: options.amount }),
  };
  const inputs: NodeInputs = {
    value: port => values[port] ?? null,
    source: port => (port === 'input-b' ? options.bSource : options.source),
  };
  return operationModel.compute(node, inputs, NO_SHEETS);
}

/** Run an operation the way the evaluator does: `values` are the receiver port values */
function compute(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  options: Parameters<typeof computeEntries>[2] = {}
): ComputedValue {
  return computeEntries(operation, values, options)[0][1];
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

  /**
   * A: the top bit and bit 0 set, read signed when `signed`. 4.1 (T4): `>>` fills by A's own sign
   * and `<<` / `>>` carry it on, so the pattern is the frozen 2.0 shift of a signed A and the sign
   * is A's, except on `>>>` (OPERATION.md, "Where a 2.0 file changes")
   */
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
      // amounts above 8 bits ride a 64-bit port: a pattern is masked to its own width, so an
      // 8-bit SHIFT port could never carry 1023 or 2^40
      { 'input-a': v(a, w, signed), 'input-b': v(amount, 64) }
    );
    expect(value).toEqual({
      value: shiftValue20(op, a, w, amount, signed),
      bits: w,
      signed: op !== BitOperations.ShiftRightUnsigned && signed,
    });
  });

  it('fills ones for >> when A is signed, zeros for >>>, and << and >> keep A sign', () => {
    // hand-computed 4.1 pins, independent of the oracle
    const a = v(0x80n, 8, true); // -128
    expect(compute(BitOperations.ShiftRight, { 'input-a': a, 'input-b': v(1n, 8) })).toEqual({
      value: 0xc0n,
      bits: 8,
      signed: true,
    });
    expect(
      compute(BitOperations.ShiftRightUnsigned, { 'input-a': a, 'input-b': v(1n, 8) })
    ).toEqual({ value: 0x40n, bits: 8, signed: false });
    expect(compute(BitOperations.ShiftLeft, { 'input-a': a, 'input-b': v(1n, 8) })).toEqual({
      value: 0n,
      bits: 8,
      signed: true,
    });
    // a positive signed A shifts into zeros, and stays signed
    expect(
      compute(BitOperations.ShiftRight, { 'input-a': v(0x71n, 8, true), 'input-b': v(1n, 8) })
    ).toEqual({ value: 0x38n, bits: 8, signed: true });
    // an unsigned A: >> is logical and the results are unsigned
    expect(
      compute(BitOperations.ShiftRight, { 'input-a': v(0x80n, 8), 'input-b': v(1n, 8) })
    ).toEqual({ value: 0x40n, bits: 8, signed: false });
  });

  it("reads the sign from A's value, not from the node feeding it (4.1, T4)", () => {
    // A signed 0x80 that comes from another operation, not a Number: >> fills ones now. 2.0
    // looked at the source node and filled zeros here
    const fromOperation = {
      id: 'and',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation: BitOperations.ShiftLeft,
    } as CalculatorNode;
    expect(
      compute(
        BitOperations.ShiftRight,
        { 'input-a': v(0x80n, 8, true), 'input-b': v(1n, 8) },
        { source: fromOperation }
      )
    ).toEqual({ value: 0xc0n, bits: 8, signed: true });
  });

  /** One shift by 1, as the evaluator runs it */
  const by1 = (op: BitOperation, a: ComputedValue) =>
    the(compute(op, { 'input-a': a, 'input-b': v(1n, 8) }));
  const read8 = (x: Value) => (x.signed ? BigInt.asIntN(8, x.value) : x.value);

  it('the four graphs of the spec table "Where a 2.0 file changes", at 8 bits', () => {
    // signed -128 >> 1 >> 1: 0xC0 then 0xE0 (2.0: 0x60) - the number changes, 96 becomes -32
    const first = by1(BitOperations.ShiftRight, v(0x80n, 8, true));
    expect(first).toEqual({ value: 0xc0n, bits: 8, signed: true });
    const second = by1(BitOperations.ShiftRight, first);
    expect(second).toEqual({ value: 0xe0n, bits: 8, signed: true });
    expect(read8(second)).toBe(-32n);
    // signed -64 << 1 >> 1: 0x80 then 0xC0 (2.0: 0x40) - the number changes, 64 becomes -64
    const left = by1(BitOperations.ShiftLeft, v(0xc0n, 8, true));
    expect(left).toEqual({ value: 0x80n, bits: 8, signed: true });
    const back = by1(BitOperations.ShiftRight, left);
    expect(back).toEqual({ value: 0xc0n, bits: 8, signed: true });
    expect(read8(back)).toBe(-64n);
    // the two text-only rows: the bits are 2.0's, read signed
    expect(read8(left)).toBe(-128n); // 2.0 showed 128
    expect(read8(first)).toBe(-64n); // 2.0 showed 192
  });

  it('shifts everything out at amounts >= the width, and does not build huge BigInts', () => {
    const huge = 2n ** 40n;
    expect(
      compute(BitOperations.ShiftLeft, { 'input-a': v(1n, 1024), 'input-b': v(huge, 64) })
    ).toEqual({
      value: 0n,
      bits: 1024,
      signed: false,
    });
    expect(
      compute(BitOperations.ShiftRight, {
        'input-a': v(mask(1024), 1024, true),
        'input-b': v(huge, 64),
      })
    ).toEqual({ value: mask(1024), bits: 1024, signed: true });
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

// ---------------------------------------------------------------------------
// Bits: amounts, the rotates, the counting operations, and the shift CY
// ---------------------------------------------------------------------------

describe('the amount pipeline', () => {
  const source = (raw: bigint) => ({ from: 'port' as const, raw });

  it('families and their ranges (one range per operation)', () => {
    expect(amountFamilyOf(BitOperations.ShiftLeft)).toBe('shift');
    expect(amountFamilyOf(BitOperations.ShiftRightUnsigned)).toBe('shift');
    expect(amountFamilyOf(BitOperations.RotateLeft)).toBe('rotate');
    expect(amountFamilyOf(BitOperations.RotateRight)).toBe('rotate');
    expect(amountFamilyOf(BitOperations.BitTest)).toBe('bit');
    for (const op of [BitOperations.Add, BitOperations.Popcount, BitOperations.BitwiseAnd]) {
      expect(amountFamilyOf(op)).toBeNull();
    }
    expect(amountMax('shift', 8)).toBe(8); // a shift by the width is a defined answer
    expect(amountMax('rotate', 8)).toBe(7);
    expect(amountMax('bit', 8)).toBe(7);
    expect(amountMax('shift', null)).toBe(1024); // no value on A: the widest amount any width uses
  });

  it('create() amounts: 1 for shifts and rotates, 0 for bit-test, nothing for the rest', () => {
    expect(createAmount(BitOperations.ShiftLeft)).toBe(1);
    expect(createAmount(BitOperations.RotateRight)).toBe(1);
    expect(createAmount(BitOperations.BitTest)).toBe(0);
    expect(createAmount(BitOperations.Popcount)).toBeNull();
    expect(createAmount(BitOperations.Add)).toBeNull();
  });

  it('a connected port always wins over the control — even a silent one', () => {
    expect(amountSourceOf(v(3n, 8), true, 7)).toEqual(source(3n));
    // the port decides and carries nothing: no amount, exactly like 2.0; the control does not speak
    expect(amountSourceOf(null, true, 7)).toBeNull();
    // a value with no wire is not a connected port: the control decides
    expect(amountSourceOf(v(3n, 8), false, 7)).toEqual({ from: 'stored', raw: 7n });
    expect(amountSourceOf(null, false, undefined)).toBeNull(); // a 2.0 node: the reader guessed nothing
  });

  it('an amount reads non-negative, a port as the pattern at its own width', () => {
    expect(amountSourceOf(null, false, -4)).toEqual({ from: 'stored', raw: 0n });
    // 0x1FF cannot sit on an 8-bit port: the port's pattern is 0xFF, an amount of 255, never -1
    expect(amountSourceOf(v(0x1ffn, 8), true, undefined)).toEqual(source(0xffn));
  });

  it('the clamps: shifts cap at the width, rotates go mod, bit-test flags the past', () => {
    expect(amountFor('shift', 8, source(5n))).toEqual({ used: 5n, invalid: false });
    expect(amountFor('shift', 8, source(9n))).toEqual({ used: 8n, invalid: false });
    expect(amountFor('rotate', 8, source(9n))).toEqual({ used: 1n, invalid: false });
    expect(amountFor('rotate', 8, source(8n))).toEqual({ used: 0n, invalid: false });
    expect(amountFor('bit', 8, source(7n))).toEqual({ used: 7n, invalid: false });
    // past the width there is no bit to read; and clamping keeps every BigInt small
    expect(amountFor('bit', 8, source(2n ** 40n))).toEqual({ used: 2n ** 40n, invalid: true });
    expect(amountFor('shift', 1024, source(10n ** 20n))).toEqual({ used: 1024n, invalid: false });
  });

  it('the control shows the amount that was used, not the one it was given', () => {
    // the port holding 200 at 8 bits: `8`, greyed, tooltip "Clamped from 200"
    expect(amountControlState('shift', 8, v(200n, 8), true, 5)).toEqual({
      max: 8,
      disabled: true,
      shown: 8,
      clampedFrom: '200',
    });
    // a file stored 500: `8`, still editable
    expect(amountControlState('shift', 8, null, false, 500)).toEqual({
      max: 8,
      disabled: false,
      shown: 8,
      clampedFrom: '500',
    });
    expect(amountControlState('shift', 8, null, false, 3)).toEqual({
      max: 8,
      disabled: false,
      shown: 3,
      clampedFrom: null,
    });
    // unset: a 2.0 node, or a connected port with no value — the control shows nothing
    expect(amountControlState('shift', 8, null, false, undefined)).toEqual({
      max: 8,
      disabled: false,
      shown: null,
      clampedFrom: null,
    });
    expect(amountControlState('rotate', 8, null, true, 2)).toEqual({
      max: 7,
      disabled: true,
      shown: null,
      clampedFrom: null,
    });
    // no value on A yet: the range is 0 .. 1024, and even a huge port amount stays inside it
    expect(amountControlState('shift', null, v(5000n, 16), true, undefined)).toEqual({
      max: 1024,
      disabled: true,
      shown: 1024,
      clampedFrom: '5000',
    });
    // a bit-test past the width shows the limit, not the amount
    expect(amountControlState('bit', 8, null, false, 9)).toEqual({
      max: 7,
      disabled: false,
      shown: 7,
      clampedFrom: '9',
    });
  });
});

describe('rotates (T3)', () => {
  const ROTATES = [BitOperations.RotateLeft, BitOperations.RotateRight];

  it('rolls the bits round: hand-computed pins', () => {
    // 0x81 = 1000_0001
    expect(
      compute(BitOperations.RotateLeft, { 'input-a': v(0x81n, 8), 'input-b': v(1n, 8) })
    ).toEqual({ value: 0x03n, bits: 8, signed: false });
    expect(
      compute(BitOperations.RotateRight, { 'input-a': v(0x81n, 8), 'input-b': v(1n, 8) })
    ).toEqual({ value: 0xc0n, bits: 8, signed: false });
    // a rotate left by w-1 is a rotate right by 1
    expect(
      compute(BitOperations.RotateLeft, { 'input-a': v(0x81n, 8), 'input-b': v(7n, 8) })
    ).toEqual({ value: 0xc0n, bits: 8, signed: false });
    // 1-bit rotates are the identity, and so is amount 0
    expect(compute(BitOperations.RotateLeft, { 'input-a': v(1n, 1), 'input-b': v(1n, 8) })).toEqual(
      {
        value: 1n,
        bits: 1,
        signed: false,
      }
    );
    expect(
      compute(BitOperations.RotateRight, { 'input-a': v(0x5an, 8), 'input-b': v(0n, 8) })
    ).toEqual({ value: 0x5an, bits: 8, signed: false });
  });

  it('a rotate is a permutation: every value, every amount, both directions', () => {
    for (const bits of [1, 3, 8, 16] as BitIntResolution[]) {
      for (let k = 0; k < bits; k++) {
        for (let sample = 0; sample < 64; sample++) {
          const a = (BigInt(sample) * 0x9en) & mask(bits);
          const left = rotateValue(BitOperations.RotateLeft, a, bits, BigInt(k));
          const back = rotateValue(BitOperations.RotateRight, left, bits, BigInt(k));
          expect(back).toBe(a & mask(bits)); // a rotate moves bits and loses none
          expect(left & ~mask(bits)).toBe(0n); // and never leaves the width
        }
      }
    }
  });

  it('the amount comes from the control too, and the port always wins', () => {
    const a = v(0x81n, 8);
    // control holds 1, port unconnected
    expect(compute(BitOperations.RotateLeft, { 'input-a': a }, { amount: 1 })).toEqual({
      value: 0x03n,
      bits: 8,
      signed: false,
    });
    // control 5, port holds 1: the port decides
    expect(
      compute(BitOperations.RotateLeft, { 'input-a': a, 'input-b': v(1n, 8) }, { amount: 5 })
    ).toEqual({ value: 0x03n, bits: 8, signed: false });
    // control only, past the range: amount mod width (the stored number is kept as written)
    expect(compute(BitOperations.RotateLeft, { 'input-a': a }, { amount: 9 })).toEqual({
      value: 0x03n,
      bits: 8,
      signed: false,
    });
    // neither: no amount, no value (a 2.0 rotate node reads exactly this way)
    expect(compute(BitOperations.RotateLeft, { 'input-a': a })).toBeNull();
  });

  it('the carry is the bit that wrapped around; zero when nothing moved', () => {
    const carryOf = (op: BitOperation, a: bigint, amount: number) => {
      const entries = computeEntries(op, { 'input-a': v(a, 8) }, { amount, flags: ['carry'] });
      const flags = new Map(entries);
      return flags.get('carry');
    };
    // 0x81 rotated left by 1 pushes bit 7 around: 1
    expect(carryOf(BitOperations.RotateLeft, 0x81n, 1)).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    // rotated right by 1 pushes bit 0 around: 1
    expect(carryOf(BitOperations.RotateRight, 0x81n, 1)).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.RotateLeft, 0x7fn, 1)).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    // amount 0 and amount mod width 0 push nothing out
    expect(carryOf(BitOperations.RotateLeft, 0xffn, 0)).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.RotateLeft, 0xffn, 8)).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    // a 1024-bit rotate left by 1, top bit set: the carry crosses the whole width
    const wide = computeEntries(
      BitOperations.RotateLeft,
      { 'input-a': v(1n << 1023n, 1024) },
      { amount: 1, flags: ['carry'] }
    );
    expect(new Map(wide).get('carry')).toEqual({ value: 1n, bits: 1, signed: false });
  });

  it('rotates expose the carry without Wrap, and never grow', () => {
    for (const op of ROTATES) {
      const entries = new Map(computeEntries(op, { 'input-a': v(0x81n, 8) }, { amount: 1 }));
      expect([...entries.keys()]).toEqual(['output']); // no flags stored, nothing exposed
      const withFlag = computeEntries(
        op,
        { 'input-a': v(0x81n, 8) },
        { amount: 1, flags: ['carry'], wrap: false } // no Wrap mode for rotates (T3)
      );
      expect([...new Map(withFlag).keys()]).toEqual(['output', 'carry']);
    }
  });

  it('unsigned even from a signed A: a rotate reads bits, not numbers', () => {
    expect(
      compute(BitOperations.RotateRight, { 'input-a': v(0x80n, 8, true), 'input-b': v(1n, 8) })
    ).toEqual({ value: 0x40n, bits: 8, signed: false });
  });
});

describe('the shifts carry (T3)', () => {
  const carryOf = (op: BitOperation, a: ComputedValue, b: ComputedValue, options = {}) => {
    const entries = computeEntries(
      op,
      { 'input-a': a, 'input-b': b },
      { ...options, flags: ['carry'] }
    );
    return new Map(entries);
  };

  it('is the last bit pushed out — left edge for <<, right edge for >>', () => {
    // 0x81 = 1000_0001: bit 7 leaves left, bit 0 leaves right
    expect(carryOf(BitOperations.ShiftLeft, v(0x81n, 8), v(1n, 8)).get('carry')).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.ShiftLeft, v(0x7fn, 8), v(1n, 8)).get('carry')).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.ShiftRight, v(0x81n, 8), v(1n, 8)).get('carry')).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.ShiftRight, v(0x80n, 8), v(1n, 8)).get('carry')).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.ShiftRightUnsigned, v(0x81n, 8), v(1n, 8)).get('carry')).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    // by 3 out of 8: the last bit pushed out is bit 5 (width - amount); bit 4 stays inside
    expect(carryOf(BitOperations.ShiftLeft, v(0x20n, 8), v(3n, 8)).get('carry')).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    expect(carryOf(BitOperations.ShiftLeft, v(0x10n, 8), v(3n, 8)).get('carry')).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
  });

  it('zero when the amount is 0 or at least the width', () => {
    for (const op of [
      BitOperations.ShiftLeft,
      BitOperations.ShiftRight,
      BitOperations.ShiftRightUnsigned,
    ]) {
      expect(carryOf(op, v(0xffn, 8), v(0n, 8)).get('carry')).toEqual({
        value: 0n,
        bits: 1,
        signed: false,
      });
      expect(carryOf(op, v(0xffn, 8), v(8n, 8)).get('carry')).toEqual({
        value: 0n,
        bits: 1,
        signed: false,
      });
      expect(carryOf(op, v(0xffn, 8), v(9n, 8)).get('carry')).toEqual({
        value: 0n,
        bits: 1,
        signed: false,
      });
    }
  });

  it('carries from the control as well, and needs no Wrap', () => {
    const entries = computeEntries(
      BitOperations.ShiftLeft,
      { 'input-a': v(0x81n, 8) },
      { amount: 1, flags: ['carry'], wrap: false }
    );
    expect([...new Map(entries).keys()]).toEqual(['output', 'carry']);
    // no value: the exposed flag port stays a port, and carries nothing (as in T2)
    const nothing = new Map(computeEntries(BitOperations.ShiftLeft, {}, { flags: ['carry'] }));
    expect([...nothing.keys()]).toEqual(['output', 'carry']);
    expect(nothing.get('carry')).toBeNull();
  });
});

describe('the counting operations and bit-test (T3)', () => {
  it('popcount counts the set bits, at A width', () => {
    expect(compute(BitOperations.Popcount, { 'input-a': v(0n, 8) })).toEqual({
      value: 0n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.Popcount, { 'input-a': v(0x81n, 8) })).toEqual({
      value: 2n,
      bits: 8,
      signed: false,
    });
    // a 1024-bit value holds a count up to 1024: A width keeps it representable
    expect(compute(BitOperations.Popcount, { 'input-a': v(mask(1024), 1024) })).toEqual({
      value: 1024n,
      bits: 1024,
      signed: false,
    });
  });

  it('CLZ and CTZ of zero are the width — a total domain, and not an error', () => {
    expect(compute(BitOperations.LeadingZeros, { 'input-a': v(0n, 8) })).toEqual({
      value: 8n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.TrailingZeros, { 'input-a': v(0n, 8) })).toEqual({
      value: 8n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.LeadingZeros, { 'input-a': v(0x81n, 8) })).toEqual({
      value: 0n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.TrailingZeros, { 'input-a': v(0x80n, 8) })).toEqual({
      value: 7n,
      bits: 8,
      signed: false,
    });
    // MSB = width - 1 - CLZ, for every value of an 8-bit sample
    for (let x = 1; x < 256; x++) {
      const a = { 'input-a': v(BigInt(x), 8) };
      const clz = the(compute(BitOperations.LeadingZeros, a)).value;
      const msb = the(compute(BitOperations.HighestBit, a)).value;
      expect(msb).toBe(7n - clz);
    }
  });

  it('highest-bit of zero has no answer', () => {
    expect(compute(BitOperations.HighestBit, { 'input-a': v(0n, 8) })).toBeNull();
    expect(compute(BitOperations.HighestBit, { 'input-a': v(0x81n, 8) })).toEqual({
      value: 7n,
      bits: 8,
      signed: false,
    });
    expect(compute(BitOperations.HighestBit, { 'input-a': v(1n << 512n, 1024) })).toEqual({
      value: 512n,
      bits: 1024,
      signed: false,
    });
  });

  it('parity and bit-test are 1-bit unsigned readings', () => {
    expect(compute(BitOperations.Parity, { 'input-a': v(0x03n, 8) })).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    expect(compute(BitOperations.Parity, { 'input-a': v(0x07n, 8) })).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
    expect(compute(BitOperations.Parity, { 'input-a': v(0n, 8) })).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    // bit-test, bottom bit is 0: from the port and from the control alike
    const port = { 'input-a': v(0x80n, 8), 'input-b': v(7n, 8) };
    expect(compute(BitOperations.BitTest, port)).toEqual({ value: 1n, bits: 1, signed: false });
    expect(compute(BitOperations.BitTest, { ...port, 'input-b': v(6n, 8) })).toEqual({
      value: 0n,
      bits: 1,
      signed: false,
    });
    expect(compute(BitOperations.BitTest, { 'input-a': v(0x01n, 8) }, { amount: 0 })).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
  });

  it('a bit-test past the width is invalid — no result, and no huge BigInt', () => {
    // the port decides: no bit to read
    expect(
      compute(BitOperations.BitTest, { 'input-a': v(0xffn, 8), 'input-b': v(8n, 8) })
    ).toBeNull();
    expect(
      compute(BitOperations.BitTest, { 'input-a': v(0xffn, 8), 'input-b': v(255n, 8) })
    ).toBeNull();
    // the control decides: invalid too, and a stored amount of 2^50 must not shift a BigInt
    expect(
      compute(BitOperations.BitTest, { 'input-a': v(0xffn, 8) }, { amount: 2 ** 50 })
    ).toBeNull();
    // at 1024 bits the top bit is the last readable one
    expect(
      compute(BitOperations.BitTest, { 'input-a': v(1n << 1023n, 1024), 'input-b': v(1023n, 16) })
    ).toEqual({ value: 1n, bits: 1, signed: false });
  });

  it('the counting operations need their one input, nothing more', () => {
    for (const op of [
      BitOperations.Popcount,
      BitOperations.LeadingZeros,
      BitOperations.TrailingZeros,
      BitOperations.HighestBit,
      BitOperations.Parity,
    ]) {
      expect(compute(op, {})).toBeNull();
      expect(compute(op, { 'input-a': v(0x0fn, 8) })).not.toBeNull();
    }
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

// ---------------------------------------------------------------------------
// NAND / NOR / XNOR (GATES.md, "The new gates"; "Pure functions and their tests")
// ---------------------------------------------------------------------------

describe('NAND / NOR / XNOR', () => {
  const INVERTED = [
    BitOperations.BitwiseNand,
    BitOperations.BitwiseNor,
    BitOperations.BitwiseXnor,
  ] as const;
  const LABELS = ['a', 'b', 'c', 'd', 'e', 'f'];
  const WIDTHS: BitIntResolution[] = [1, 8, 16, 64, 1024];

  /** The independent reference: bit by bit, as booleans, no BigInt bitwise operator */
  function reference(op: BitOperation, operands: readonly Value[]): Value | null {
    if (operands.length < 2) return null;
    const bits = Math.max(...operands.map(o => o.bits));
    let result = 0n;
    let weight = 1n;
    for (let bit = 0; bit < bits; bit++) {
      // an operand narrower than `bit` has a 0 there (zero widening)
      const set = operands.map(o => bit < o.bits && (o.value / weight) % 2n === 1n);
      const ones = set.filter(Boolean).length;
      const out =
        op === BitOperations.BitwiseNand
          ? !set.every(Boolean)
          : op === BitOperations.BitwiseNor
            ? !set.some(Boolean)
            : ones % 2 === 0;
      if (out) result += weight;
      weight *= 2n;
    }
    return { value: result, bits: bits as BitIntResolution, signed: false };
  }

  /** A deterministic pseudo-random pattern of `bits` bits (no Math.random: reproducible) */
  function pattern(seed: number, bits: number): bigint {
    let state = BigInt(seed) * 0x9e3779b97f4a7c15n + 1n;
    let out = 0n;
    for (let i = 0; i < bits; i += 32) {
      state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
      out = out * 2n ** 32n + state / 2n ** 32n;
    }
    return out % 2n ** BigInt(bits);
  }

  const connect = (operands: readonly Value[]) =>
    Object.fromEntries(operands.map((o, i) => [`input-${LABELS[i]}`, o]));

  const cases = INVERTED.flatMap(op =>
    WIDTHS.flatMap(bits => [2, 3, 4, 5, 6].map(count => [op, bits, count] as const))
  );

  it.each(cases)(
    '%s at %i bits with %i inputs matches the per-bit reference',
    (op, bits, count) => {
      const sets: Value[][] = [
        // random patterns
        Array.from({ length: count }, (_, i) => v(pattern(bits * 7 + count * 13 + i, bits), bits)),
        // all zeros, all ones, and alternating
        Array.from({ length: count }, () => v(0n, bits)),
        Array.from({ length: count }, () => v(mask(bits), bits)),
        Array.from({ length: count }, (_, i) =>
          v((i % 2 === 0 ? 0xaaaaaaaan : 0x55555555n) & mask(bits), bits)
        ),
      ];
      for (const operands of sets) {
        expect(compute(op, connect(operands), { inputCount: count })).toEqual(
          reference(op, operands)
        );
      }
    }
  );

  it.each(INVERTED)('%s at mixed widths widens by zeros, the high bits complemented', op => {
    const operands = [v(0x0fn, 8), v(0x00ffn, 16), v(1n, 1), v(pattern(3, 64), 64)];
    for (let count = 2; count <= operands.length; count++) {
      const connected = operands.slice(0, count);
      expect(compute(op, connect(connected), { inputCount: count })).toEqual(
        reference(op, connected)
      );
    }
    // and a 1024-bit operand beside an 8-bit one
    const wide = [v(pattern(5, 1024), 1024), v(0xa5n, 8)];
    expect(compute(op, connect(wide))).toEqual(reference(op, wide));
  });

  it('NAND of an 8-bit 0x0F and a 16-bit 0x00FF is 0xFFF0 (the spec example)', () => {
    expect(
      compute(BitOperations.BitwiseNand, { 'input-a': v(0x0fn, 8), 'input-b': v(0x00ffn, 16) })
    ).toEqual({ value: 0xfff0n, bits: 16, signed: false });
  });

  it('XNOR of more than two inputs is 1 where an even number of inputs are 1', () => {
    // per bit: 3 ones, 2 ones, 1 one, 0 ones
    const value = compute(
      BitOperations.BitwiseXnor,
      { 'input-a': v(0b1110n, 8), 'input-b': v(0b1100n, 8), 'input-c': v(0b1000n, 8) },
      { inputCount: 3 }
    );
    expect(value).toEqual({ value: 0b11110101n, bits: 8, signed: false });
  });

  it.each(INVERTED)('%s is unsigned even with signed operands', op => {
    const value = compute(op, { 'input-a': v(0x80n, 8, true), 'input-b': v(0x01n, 8, true) });
    expect(value?.signed).toBe(false);
    expect(value).toEqual(reference(op, [v(0x80n, 8), v(0x01n, 8)]));
  });

  it.each(INVERTED)('%s of one or zero connected inputs gives no value', op => {
    expect(compute(op, { 'input-a': v(0xffn, 8) }, { inputCount: 2 })).toBeNull();
    expect(compute(op, {}, { inputCount: 3 })).toBeNull();
    expect(compute(op, { 'input-a': v(0xffn, 8), 'input-b': null }, { inputCount: 2 })).toBeNull();
    // gaps: only the connected ports count, as for AND
    expect(compute(op, { 'input-f': v(1n, 1) }, { inputCount: 6 })).toBeNull();
  });

  it.each(INVERTED)('%s with gaps reads only the connected ports', op => {
    const operands = [v(0b11110000n, 8), v(0b00111100n, 8)];
    expect(
      compute(op, { 'input-b': operands[0], 'input-f': operands[1] }, { inputCount: 6 })
    ).toEqual(reference(op, operands));
  });

  it('each is NOT of its partner: nand = not(and), nor = not(or), xnor = not(xor)', () => {
    const partner = {
      [BitOperations.BitwiseNand]: BitOperations.BitwiseAnd,
      [BitOperations.BitwiseNor]: BitOperations.BitwiseOr,
      [BitOperations.BitwiseXnor]: BitOperations.BitwiseXor,
    } as const;
    for (const op of INVERTED) {
      for (const bits of WIDTHS) {
        for (let count = 2; count <= 6; count++) {
          const values = connect(
            Array.from({ length: count }, (_, i) => v(pattern(bits + i * 31 + count, bits), bits))
          );
          const base = the(compute(partner[op], values, { inputCount: count }));
          expect(compute(op, values, { inputCount: count })).toEqual(bitwiseNot(base));
        }
      }
      // and both have no value together
      expect(compute(op, { 'input-a': v(1n, 8) })).toBeNull();
      expect(compute(partner[op], { 'input-a': v(1n, 8) })).toBeNull();
    }
  });

  it('invertedLogicGate is null exactly when logicGate is', () => {
    const and = (x: bigint, y: bigint) => x & y;
    expect(invertedLogicGate(and, [v(0xffn, 8)])).toBeNull();
    expect(invertedLogicGate(and, [])).toBeNull();
    expect(invertedLogicGate(and, [v(0x1ffn, 16), v(0xfn, 8)])).toEqual({
      value: 0xfff0n,
      bits: 16,
      signed: false,
    });
  });
});

// ---------------------------------------------------------------------------
// Arithmetic
// ---------------------------------------------------------------------------

/** The port entries of one compute, as a map for reading specific ports off */
function entries(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  flags?: OperationFlag[]
): Map<string, ComputedValue> {
  return new Map(computeEntries(operation, values, { flags }));
}

/** Read a value back as the integer it stands for, by its own sign */
function read(value: Value): bigint {
  const pattern = value.value & mask(value.bits);
  return value.signed && ((pattern >> BigInt(value.bits - 1)) & 1n) === 1n
    ? pattern - 2n ** BigInt(value.bits)
    : pattern;
}

/** The 64-bit machine, straight from the typed arrays; a fresh array per read */
const i64 = (x: bigint) => BigInt64Array.of(x)[0];

describe('add', () => {
  it('matches the 64-bit machine across the range, unsigned and signed', () => {
    for (let k = 1; k < 64; k++) {
      const a = 2n ** BigInt(k) - 1n;
      const b = 2n ** BigInt(k) + 5n;
      const unsigned = add(v(a, 64), v(b, 64));
      expect(the(unsigned.value).value).toBe((a + b) & mask(64));
      expect(the(unsigned.flags).carry).toBe(a + b > mask(64));
      // one rule for every sign: the exact value is not the stored one
      expect(the(unsigned.flags).overflow).toBe(a + b > mask(64));
      const signed = add(v(a, 64, true), v(b, 64, true));
      expect(the(signed.value).signed).toBe(true);
      expect(read(the(signed.value))).toBe(i64(i64(a) + i64(b)));
      expect(the(signed.flags).overflow).toBe(i64(i64(a) + i64(b)) !== i64(a) + i64(b));
    }
  });

  it('sum = stored + carry·2^w exactly, at every width', () => {
    for (const bits of [1, 8, 16, 32, 64, 128, 256, 512, 1024] as BitIntResolution[]) {
      const m = mask(bits);
      for (const [x, y] of [
        [0n, 0n],
        [m, m],
        [m, 1n],
        [1n, 1n],
        [2n ** BigInt(bits - 1), 2n ** BigInt(bits - 1)],
      ]) {
        const { value, flags } = add(v(x, bits), v(y, bits));
        expect(the(value).value).toBe((x + y) & m);
        expect(the(flags).carry).toBe(x + y > m);
        expect(x + y).toBe(the(value).value + (the(flags).carry ? 2n ** BigInt(bits) : 0n));
      }
    }
  });

  it('is signed when either operand is signed, and widens by each operand’s own sign', () => {
    expect(read(the(add(v(0xffn, 8, true), v(1n, 8, true)).value))).toBe(0n);
    expect(the(add(v(1n, 8, true), v(1n, 8)).value).signed).toBe(true);
    expect(the(add(v(1n, 8), v(1n, 8, true)).value).signed).toBe(true);
    expect(the(add(v(1n, 8), v(1n, 8)).value).signed).toBe(false);
    // mixed widths: signed -1 widened by sign to 16, plus 0, reads -1
    expect(read(the(add(v(0xffn, 8, true), v(0n, 16, true)).value))).toBe(-1n);
    // unsigned 0xFF widened by zeros to 16 is 255
    expect(read(the(add(v(0xffn, 8), v(0n, 16)).value))).toBe(255n);
  });

  it('carry reads the sign-widened patterns the result is made from, at mixed widths', () => {
    // -1 (8 signed) + 1 (16 unsigned): the adder is fed 0xFFFF + 0x0001, so it carries out
    // even though the stored result is 0 — the flag describes that same addition
    const out = add(v(0xffn, 8, true), v(1n, 16));
    expect(the(out.value).value).toBe(0n);
    expect(the(out.value).bits).toBe(16);
    expect(the(out.flags).carry).toBe(true);
    expect(the(out.flags).overflow).toBe(false);
    // a narrower unsigned operand still widens by zeros: 0x00FF + 0xFFFF carries, and the
    // stored 0x00FE shows 0xFF was not sign-extended
    const unsigned = add(v(0xffn, 8), v(0xffffn, 16));
    expect(the(unsigned.flags).carry).toBe(true);
    expect(the(unsigned.value).value).toBe(0xfen);
  });

  it('raises overflow when the exact result is not the stored result', () => {
    expect(the(add(v(127n, 8, true), v(1n, 8, true)).flags).overflow).toBe(true);
    expect(the(add(v(0x80n, 8, true), v(0xffn, 8, true)).flags).overflow).toBe(true);
    expect(the(add(v(1n, 8, true), v(2n, 8, true)).flags).overflow).toBe(false);
    // unsigned operands: 255 + 1 wraps to 0, and 256 is not 0, so overflow reads with the carry
    expect(the(add(v(0xffn, 8), v(1n, 8)).flags).overflow).toBe(true);
    expect(the(add(v(0xffn, 8), v(1n, 8)).flags).carry).toBe(true);
    // no wrap, no flags
    expect(the(add(v(0n, 8), v(1n, 8)).flags).overflow).toBe(false);
  });

  it('needs both operands', () => {
    expect(add(v(1n, 8), null).value).toBeNull();
    expect(add(null, v(1n, 8)).value).toBeNull();
  });
});

describe('sub', () => {
  it('difference = stored − borrow·2^w for unsigned operands', () => {
    for (const [x, y] of [
      [10n, 3n],
      [3n, 10n],
      [0n, 0n],
      [1n, 0xffn],
      [0n, 1n],
    ] as [bigint, bigint][]) {
      const { value, flags } = sub(v(x, 8), v(y, 8));
      const borrow = the(flags).borrow ? 256n : 0n;
      expect(x - y).toBe(read(the(value)) - borrow);
      expect(the(flags).borrow).toBe(x < y);
    }
  });

  it('5 − 8 on signed 8-bit reads −3 (the report case)', () => {
    const { value, flags } = sub(v(5n, 8, true), v(8n, 8, true));
    expect(read(the(value))).toBe(-3n);
    expect(the(value).signed).toBe(true);
    expect(the(flags).overflow).toBe(false);
    expect(the(flags).borrow).toBe(true); // unsigned 5 < 8
  });

  it('signed overflow when the exact difference does not fit', () => {
    // -128 - 1 at 8 signed
    expect(the(sub(v(0x80n, 8, true), v(1n, 8, true)).flags).overflow).toBe(true);
    // 127 - -1 = 128 does not fit
    expect(the(sub(v(127n, 8, true), v(0xffn, 8, true)).flags).overflow).toBe(true);
  });

  it('borrow reads the sign-widened patterns the result is made from, at mixed widths', () => {
    // 0 (16 unsigned) − -1 (8 signed): the subtractor is fed 0x0000 − 0xFFFF, so it borrows
    const out = sub(v(0n, 16), v(0xffn, 8, true));
    expect(the(out.value).value).toBe(1n);
    expect(the(out.flags).borrow).toBe(true);
    expect(the(out.flags).overflow).toBe(false);
  });

  it('needs both operands', () => {
    expect(sub(v(1n, 8), null).value).toBeNull();
  });
});

describe('mul', () => {
  it('low half and carry, checked against exact products at 64 bits', () => {
    for (const [x, y] of [
      [3n, 4n],
      [0xffn, 0xffn],
      [0x10000n, 0x10000n],
      [mask(64), 2n],
      [2n ** 32n, 2n ** 32n],
    ] as [bigint, bigint][]) {
      const { value, flags } = mul(v(x, 64), v(y, 64));
      expect(the(value).value).toBe((x * y) & mask(64));
      expect(the(flags).carry).toBe(x * y > mask(64));
    }
  });

  it('signed −1 × −1 = 1, and its carry is still the unsigned reading', () => {
    const out = mul(v(0xffn, 8, true), v(0xffn, 8, true));
    expect(read(the(out.value))).toBe(1n);
    expect(the(out.flags).carry).toBe(true); // 255 × 255 needs more than 8 bits
    expect(the(out.flags).overflow).toBe(false); // −1 × −1 fits
  });

  it('carry reads the sign-widened patterns the result is made from, at mixed widths', () => {
    // −8 (8 signed) × 2 (16 unsigned): the multiplier is fed 0xFFF8 × 0x0002, a product that
    // needs more than 16 bits; the stored −16 itself fits, so only carry is raised
    const out = mul(v(0xf8n, 8, true), v(2n, 16));
    expect(the(out.value).value).toBe(0xfff0n);
    expect(read(the(out.value))).toBe(-16n);
    expect(the(out.flags).carry).toBe(true);
    expect(the(out.flags).overflow).toBe(false);
  });

  it('signed overflow when the product does not fit', () => {
    // 16 × 16 at 8 signed = 256, stored 0, read 0 ≠ 256
    expect(the(mul(v(16n, 8, true), v(16n, 8, true)).flags).overflow).toBe(true);
    // -16 × 16 = -256 at 8 signed: stored 0 ≠ -256
    expect(the(mul(v(0xf0n, 8, true), v(16n, 8, true)).flags).overflow).toBe(true);
  });

  it('needs both operands', () => {
    expect(mul(v(1n, 8), null).value).toBeNull();
  });
});

describe('div / mod', () => {
  it('div truncates toward zero and mod follows the dividend', () => {
    expect(read(the(divide(v(0xf9n, 8, true), v(2n, 8, true)).value))).toBe(-3n); // -7 / 2
    expect(read(the(mod(v(0xf9n, 8, true), v(2n, 8, true)).value))).toBe(-1n); // -7 % 2
    expect(read(the(divide(v(7n, 8, true), v(2n, 8, true)).value))).toBe(3n);
    expect(read(the(mod(v(7n, 8, true), v(2n, 8, true)).value))).toBe(1n);
    expect(read(the(divide(v(0xf9n, 8, true), v(0xfen, 8, true)).value))).toBe(3n); // -7 / -2
    expect(read(the(mod(v(0xf9n, 8, true), v(0xfen, 8, true)).value))).toBe(-1n); // -7 % -2
  });

  it('q·b + r = a, at mixed widths and signs', () => {
    for (const a of [7n, -7n, 100n, -100n, 1n, -1n]) {
      for (const b of [2n, -2n, 3n, -3n]) {
        for (const w of [8, 32] as const) {
          const av = v(a & mask(w), w, true);
          const bv = v(b & mask(w), w, true);
          const q = divide(av, bv);
          const r = mod(av, bv);
          expect(read(the(q.value)) * b + read(the(r.value))).toBe(a);
          // the remainder follows the dividend (or is zero)
          expect(the(r.value).value === 0n || read(the(r.value)) > 0n === a > 0n).toBe(true);
        }
      }
    }
  });

  it('most-negative / −1 wraps and raises overflow; the same mod raises nothing', () => {
    const out = divide(v(0x80n, 8, true), v(0xffn, 8, true));
    expect(read(the(out.value))).toBe(-128n);
    expect(the(out.flags).overflow).toBe(true);
    const r = mod(v(0x80n, 8, true), v(0xffn, 8, true));
    expect(the(r.value).value).toBe(0n);
    expect(r.flags).toBeUndefined();
  });

  it('zero at B gives no value for div and mod', () => {
    expect(divide(v(1n, 8), v(0n, 8)).value).toBeNull();
    expect(mod(v(1n, 8), v(0n, 8)).value).toBeNull();
    expect(divide(v(0n, 8), v(0n, 8)).value).toBeNull();
    // a divisor whose unused high bits hold garbage is still non-zero, and zero stays zero
    expect(divide(v(1n, 8), v(0x100n, 16)).value).not.toBeNull();
  });

  it('needs both operands', () => {
    expect(divide(v(1n, 8), null).value).toBeNull();
    expect(mod(null, v(1n, 8)).value).toBeNull();
  });
});

describe('negate / absolute', () => {
  it('negate is two’s complement at A’s width', () => {
    expect(read(the(negate(v(5n, 8, true)).value))).toBe(-5n);
    expect(read(the(negate(v(0xfbn, 8, true)).value))).toBe(5n);
    expect(the(negate(v(5n, 8, true)).value).bits).toBe(8);
    expect(the(negate(v(0n, 8, true)).flags).overflow).toBe(false);
  });

  it('negate and absolute of most-negative stay put and raise overflow', () => {
    for (const negateOrAbs of [negate, absolute]) {
      const out = negateOrAbs(v(0x80n, 8, true));
      expect(read(the(out.value))).toBe(-128n);
      expect(the(out.flags).overflow).toBe(true);
    }
    // unsigned most-negative (128) negated: -128 wraps to 128, which is not the reading
    expect(the(negate(v(0x80n, 8)).flags).overflow).toBe(true);
    // absolute of an unsigned pattern is a no-op
    expect(the(absolute(v(0xffn, 8)).flags).overflow).toBe(false);
    expect(read(the(absolute(v(0xffn, 8)).value))).toBe(255n);
  });

  it('absolute is the magnitude', () => {
    expect(read(the(absolute(v(0xfbn, 8, true)).value))).toBe(5n);
    expect(read(the(absolute(v(5n, 8, true)).value))).toBe(5n);
    expect(the(absolute(v(0xfbn, 8, true)).flags).overflow).toBe(false);
  });

  it('keep A’s sign', () => {
    expect(the(negate(v(5n, 8, true)).value).signed).toBe(true);
    expect(the(negate(v(5n, 8)).value).signed).toBe(false);
    expect(the(absolute(v(5n, 8, true)).value).signed).toBe(true);
  });

  it('need A', () => {
    expect(negate(null).value).toBeNull();
    expect(absolute(null).value).toBeNull();
  });
});

describe('min / max', () => {
  it('compare by value, not by bits', () => {
    expect(read(the(min(v(2n, 8), v(3n, 8)).value))).toBe(2n);
    expect(read(the(max(v(2n, 8), v(3n, 8)).value))).toBe(3n);
    expect(read(the(min(v(0xffn, 8, true), v(0n, 8, true)).value))).toBe(-1n);
    expect(read(the(max(v(0xffn, 8, true), v(0n, 8, true)).value))).toBe(0n);
    // unsigned the same patterns: 0xFF wins
    expect(read(the(max(v(0xffn, 8), v(0n, 8)).value))).toBe(255n);
  });

  it('hand the chosen operand back whole, widened by its own sign', () => {
    // signed -1 at 8 is the min against 0 at 16: sign-widened to -1 at 16
    const out = min(v(0xffn, 8, true), v(0n, 16, true));
    expect(the(out.value).bits).toBe(16);
    expect(read(the(out.value))).toBe(-1n);
    // unsigned 0xFF against 0 at 16: max is 255 widened by zeros
    expect(read(the(max(v(0xffn, 8), v(0n, 16)).value))).toBe(255n);
    // the result sign follows the any-signed rule
    expect(the(min(v(0xffn, 8, true), v(0n, 16)).value).signed).toBe(true);
  });

  it('every pair of bytes, of any sign, gives the true value', () => {
    for (const [as, bs] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ])
      for (let i = 0; i < 256; i++)
        for (let j = 0; j < 256; j++) {
          const a = v(BigInt(i), 8, as);
          const b = v(BigInt(j), 8, bs);
          const [x, y] = [as && i > 127 ? i - 256 : i, bs && j > 127 ? j - 256 : j];
          const low = the(min(a, b).value);
          const high = the(max(a, b).value);
          if (read(low) !== BigInt(Math.min(x, y)) || read(high) !== BigInt(Math.max(x, y)))
            throw new Error(`${x} and ${y}: ${read(low)}, ${read(high)}`);
        }
  });

  it('grow when the sign of the result leaves no room for the value', () => {
    // 255 beside a signed byte: as the sum of the two, 16 bits signed
    expect(the(max(v(255n, 8), v(5n, 8, true)).value)).toEqual({
      value: 255n,
      bits: 16,
      signed: true,
    });
    // A signed 16-bit neighbour leaves it room
    expect(the(max(v(255n, 8), v(5n, 16, true)).value).bits).toBe(16);
    expect(the(max(v(127n, 8), v(5n, 8, true)).value).bits).toBe(8);
    // One bit stays one bit between unsigned values
    expect(the(max(v(1n, 1), v(0n, 1)).value)).toEqual({ value: 1n, bits: 1, signed: false });
    // Nothing is wider than 1024 bits: the value stays, unsigned
    const top = 1n << 1023n;
    expect(the(max(v(top, 1024), v(5n, 8, true)).value)).toEqual({
      value: top,
      bits: 1024,
      signed: false,
    });
  });

  it('equal values return A', () => {
    const out = min(v(5n, 8), v(5n, 16));
    expect(the(out.value).bits).toBe(16);
    expect(read(the(out.value))).toBe(5n);
    expect(read(the(max(v(5n, 8, true), v(5n, 16, true)).value))).toBe(5n);
  });

  it('raise no flags and need both operands', () => {
    expect(min(v(1n, 8), v(2n, 8)).flags).toBeUndefined();
    expect(max(v(1n, 8), v(2n, 8)).flags).toBeUndefined();
    expect(min(v(1n, 8), null).value).toBeNull();
    expect(max(null, v(2n, 8)).value).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Grow result width — the default for the six wrapping
// operations; the `*Base` functions run it, Wrap being bound above
// ---------------------------------------------------------------------------

describe('Grow (the default result width)', () => {
  it('gives the spec examples at the smallest holding width', () => {
    // 20 × 64 = 1280 at 16 bits; Wrap gives 0 with carry
    const product = mulBase(v(20n, 8), v(64n, 8));
    expect(the(product.value)).toEqual({ value: 1280n, bits: 16, signed: false });
    expect(the(product.flags).overflow).toBe(false);
    // 200 + 100 = 300 at 16 bits; Wrap gives 44
    const sum = addBase(v(200n, 8), v(100n, 8));
    expect(the(sum.value)).toEqual({ value: 300n, bits: 16, signed: false });
    // -128 / -1 = 128 at 16 bits signed; Wrap gives -128 with overflow
    const quotient = divideBase(v(0x80n, 8, true), v(0xffn, 8, true));
    expect(the(quotient.value)).toEqual({ value: 128n, bits: 16, signed: true });
    expect(the(quotient.flags).overflow).toBe(false);
  });

  it('reads 5 − 8 on two unsigned Numbers as -3, staying 8 bits', () => {
    const out = subBase(v(5n, 8), v(8n, 8));
    expect(the(out.value)).toEqual({ value: 0xfdn, bits: 8, signed: true });
    expect(the(out.flags).overflow).toBe(false);
  });

  it('keeps the widest operand’s width when the exact result already fits', () => {
    expect(the(addBase(v(1n, 8), v(2n, 8)).value)).toEqual({ value: 3n, bits: 8, signed: false });
    expect(the(addBase(v(1n, 8), v(2n, 64)).value)).toEqual({ value: 3n, bits: 64, signed: false });
    expect(the(subBase(v(0n, 16, true), v(1n, 8, true)).value)).toEqual({
      value: 0xffffn,
      bits: 16,
      signed: true,
    });
    // a 1-bit pair: the ladder starts at 8
    expect(the(addBase(v(1n, 1), v(1n, 1)).value)).toEqual({ value: 2n, bits: 8, signed: false });
  });

  it('is signed when any operand is signed, even for a positive result', () => {
    // 127 fits signed 8, and the operands are signed, so the reading is signed
    expect(the(addBase(v(100n, 8, true), v(27n, 8, true)).value)).toEqual({
      value: 127n,
      bits: 8,
      signed: true,
    });
    // 128 does not fit signed 8: 16 bits, still signed
    expect(the(addBase(v(100n, 8, true), v(28n, 8, true)).value)).toEqual({
      value: 128n,
      bits: 16,
      signed: true,
    });
  });

  it('mixed widths and signs grow from the widest operand', () => {
    // 0xFFFF (16 unsigned) + 1 (8 unsigned): 65536 passes the 16-bit unsigned range, lands at 32
    expect(the(addBase(v(0xffffn, 16), v(1n, 8)).value)).toEqual({
      value: 65536n,
      bits: 32,
      signed: false,
    });
    // -8 (8 signed) × 2 (16 unsigned): -16 at 16 signed, fits, no growth
    expect(the(mulBase(v(0xf8n, 8, true), v(2n, 16)).value)).toEqual({
      value: 0xfff0n,
      bits: 16,
      signed: true,
    });
    // -16 × 16 (both 8 signed) = -256: past signed 8, fits signed 16
    expect(the(mulBase(v(0xf0n, 8, true), v(16n, 8, true)).value)).toEqual({
      value: 0xff00n,
      bits: 16,
      signed: true,
    });
  });

  it('grows negate and absolute out of the most-negative trap', () => {
    // Wrap keeps -128 with overflow; Grow shows the exact 128 at 16 bits, no overflow
    expect(the(negateBase(v(0x80n, 8, true)).value)).toEqual({
      value: 128n,
      bits: 16,
      signed: true,
    });
    expect(the(negateBase(v(0x80n, 8, true)).flags).overflow).toBe(false);
    expect(the(absoluteBase(v(0x80n, 8, true)).value)).toEqual({
      value: 128n,
      bits: 16,
      signed: true,
    });
    // negate of unsigned 128: the exact -128 fits signed 8, so the width stays 8
    expect(the(negateBase(v(0x80n, 8)).value)).toEqual({ value: 0x80n, bits: 8, signed: true });
  });

  it('wraps at 1024 and raises overflow when nothing holds the exact result', () => {
    // (2^1024 - 1) × 2 needs 1025 bits: the cap holds it wrapped, overflow tells you
    const out = mulBase(v(mask(1024), 1024), v(2n, 1024));
    expect(the(out.value)).toEqual({ value: mask(1024) - 1n, bits: 1024, signed: false });
    expect(the(out.flags).overflow).toBe(true);
    // the same past the negative end: -2^1023 × 2
    const neg = mulBase(v(2n ** 1023n, 1024, true), v(2n, 1024, true));
    expect(the(neg.value)).toEqual({ value: 0n, bits: 1024, signed: true });
    expect(the(neg.flags).overflow).toBe(true);
    // 1024-bit operands whose exact sum is the 1025th power: wrapped to 0 with overflow
    const atCap = addBase(v(mask(1024), 1024), v(1n, 1024));
    expect(the(atCap.value)).toEqual({ value: 0n, bits: 1024, signed: false });
    expect(the(atCap.flags).overflow).toBe(true);
  });

  it('raises only overflow, and only at the cap; carry and borrow belong to Wrap', () => {
    const fitting = subBase(v(0n, 8), v(1n, 8));
    expect(the(fitting.flags).overflow).toBe(false);
    expect(the(fitting.flags).carry).toBeUndefined();
    expect(the(fitting.flags).borrow).toBeUndefined();
    const atCap = addBase(v(mask(1024), 1024), v(1n, 1024));
    expect(the(atCap.flags).carry).toBeUndefined();
  });
});

describe('the Wrap switch (F8)', () => {
  it('covers exactly the six operations whose result can exceed the widest operand', () => {
    for (const operation of ['add', 'sub', 'mul', 'div', 'negate', 'absolute'] as BitOperation[]) {
      expect(isWrappingOperation(operation)).toBe(true);
    }
    for (const operation of [
      'mod',
      'min',
      'max',
      'bitwise-and',
      'bitwise-not',
      'shift-left',
    ] as BitOperation[]) {
      expect(isWrappingOperation(operation)).toBe(false);
    }
  });

  it('compute: a node without wrap grows and exposes no flag ports', () => {
    const out = new Map(
      computeEntries(
        BitOperations.Add,
        { 'input-a': v(0xffn, 8), 'input-b': v(1n, 8) },
        { flags: ['carry', 'overflow'], wrap: false }
      )
    );
    expect([...out.keys()]).toEqual(['output']);
    expect(out.get('output')).toEqual({ value: 256n, bits: 16, signed: false });
  });

  it('compute: a node with wrap computes the fixed-width result and raises its flags', () => {
    const out = new Map(
      computeEntries(
        BitOperations.Add,
        { 'input-a': v(0xffn, 8), 'input-b': v(1n, 8) },
        { flags: ['carry', 'overflow'], wrap: true }
      )
    );
    expect([...out.keys()]).toEqual(['output', 'carry', 'overflow']);
    expect(out.get('output')).toEqual({ value: 0n, bits: 8, signed: false });
    expect(out.get('carry')).toEqual({ value: 1n, bits: 1, signed: false });
    expect(out.get('overflow')).toEqual({ value: 1n, bits: 1, signed: false });
  });
});

describe('the raisable-flag table and flagsFor', () => {
  it('lists what each operation can raise', () => {
    expect(raisableFlags(BitOperations.Add)).toEqual(['carry', 'overflow']);
    expect(raisableFlags(BitOperations.Sub)).toEqual(['borrow', 'overflow']);
    expect(raisableFlags(BitOperations.Mul)).toEqual(['carry', 'overflow']);
    expect(raisableFlags(BitOperations.Div)).toEqual(['overflow']);
    expect(raisableFlags(BitOperations.Mod)).toEqual([]);
    expect(raisableFlags(BitOperations.Negate)).toEqual(['overflow']);
    expect(raisableFlags(BitOperations.Absolute)).toEqual(['overflow']);
    expect(raisableFlags(BitOperations.Min)).toEqual([]);
    expect(raisableFlags(BitOperations.Max)).toEqual([]);
    expect(raisableFlags(BitOperations.BitwiseAnd)).toEqual([]);
    // T3: the shifts and the rotates work at A's width and raise a carry
    expect(raisableFlags(BitOperations.ShiftLeft)).toEqual(['carry']);
    expect(raisableFlags(BitOperations.ShiftRight)).toEqual(['carry']);
    expect(raisableFlags(BitOperations.ShiftRightUnsigned)).toEqual(['carry']);
    expect(raisableFlags(BitOperations.RotateLeft)).toEqual(['carry']);
    expect(raisableFlags(BitOperations.RotateRight)).toEqual(['carry']);
    expect(raisableFlags(BitOperations.Popcount)).toEqual([]);
    expect(raisableFlags(BitOperations.HighestBit)).toEqual([]);
    expect(raisableFlags(BitOperations.BitTest)).toEqual([]);
  });

  it('flagsFor is stored ∩ raisable, deduped, in canonical order — Wrap mode only', () => {
    const wrap = { wrap: true };
    expect(
      flagsFor({ operation: BitOperations.Add, flags: ['overflow', 'carry'], ...wrap })
    ).toEqual(['carry', 'overflow']);
    expect(flagsFor({ operation: BitOperations.Add, flags: ['carry', 'carry'], ...wrap })).toEqual([
      'carry',
    ]);
    expect(flagsFor({ operation: BitOperations.Add, flags: ['carry', 'borrow'], ...wrap })).toEqual(
      ['carry']
    );
    expect(flagsFor({ operation: BitOperations.Sub, flags: ['carry', 'borrow'], ...wrap })).toEqual(
      ['borrow']
    );
    expect(flagsFor({ operation: BitOperations.Mod, flags: ['carry'], ...wrap })).toEqual([]);
    expect(flagsFor({ operation: BitOperations.Add, flags: [], ...wrap })).toEqual([]);
    expect(flagsFor({ operation: BitOperations.Add, ...wrap })).toEqual([]);
    // Grow mode exposes nothing, however the flags were stored (F8)
    expect(flagsFor({ operation: BitOperations.Add, flags: ['carry', 'overflow'] })).toEqual([]);
    expect(
      flagsFor({ operation: BitOperations.Add, flags: ['carry', 'overflow'], wrap: false })
    ).toEqual([]);
    // Shifts and rotates always work at A's width: no Wrap needed (T3)
    expect(flagsFor({ operation: BitOperations.ShiftLeft, flags: ['carry'] })).toEqual(['carry']);
    expect(
      flagsFor({ operation: BitOperations.RotateRight, flags: ['carry'], wrap: false })
    ).toEqual(['carry']);
    // but `wrap` cannot give a flag to an operation that raises none
    expect(flagsFor({ operation: BitOperations.BitTest, flags: ['carry'], wrap: true })).toEqual(
      []
    );
  });

  it('a flag port value is a 1-bit unsigned 1 or 0', () => {
    expect(flagPortValue(true)).toEqual({ value: 1n, bits: 1, signed: false });
    expect(flagPortValue(false)).toEqual({ value: 0n, bits: 1, signed: false });
    expect(flagPortValue(undefined)).toEqual({ value: 0n, bits: 1, signed: false });
  });

  it('OPERATION_FLAGS is carry, borrow, overflow, then the four IEEE flags (FLOAT_OPERATION.md)', () => {
    expect([...OPERATION_FLAGS]).toEqual([
      'carry',
      'borrow',
      'overflow',
      'invalid',
      'divide-by-zero',
      'underflow',
      'inexact',
    ]);
  });
});

describe('compute emits the result and the flag ports', () => {
  it('emits output plus one entry per stored flag, in port order output first', () => {
    const out = entries(BitOperations.Add, { 'input-a': v(0xffn, 8), 'input-b': v(1n, 8) }, [
      'overflow',
      'carry',
    ]);
    expect([...out.keys()]).toEqual(['output', 'carry', 'overflow']);
    expect(out.get('output')).toEqual({ value: 0n, bits: 8, signed: false });
    // 255 + 1: the carry and the exact-rule overflow raise together
    expect(out.get('carry')).toEqual({ value: 1n, bits: 1, signed: false });
    expect(out.get('overflow')).toEqual({ value: 1n, bits: 1, signed: false });
  });

  it('emits nothing for a flag the operation cannot raise, even when stored', () => {
    const out = entries(BitOperations.Sub, { 'input-a': v(5n, 8), 'input-b': v(8n, 8) }, [
      'borrow',
      'carry',
    ]);
    expect([...out.keys()]).toEqual(['output', 'borrow']);
    expect(out.get('borrow')).toEqual({ value: 1n, bits: 1, signed: false });
  });

  it('without a result the flag ports carry nothing', () => {
    const out = entries(BitOperations.Div, { 'input-a': v(1n, 8), 'input-b': v(0n, 8) }, [
      'overflow',
    ]);
    expect(out.get('output')).toBeNull();
    expect(out.get('overflow')).toBeNull();
  });

  it('toggling a flag changes nothing about the result', () => {
    const values = { 'input-a': v(2n, 8), 'input-b': v(3n, 8) };
    const off = entries(BitOperations.Add, values, []);
    const on = entries(BitOperations.Add, values, ['carry']);
    expect(on.get('output')).toEqual(off.get('output'));
    expect([...off.keys()]).toEqual(['output']);
    expect([...on.keys()]).toEqual(['output', 'carry']);
  });

  it('the table still has one function per stored id: the thirty-four of spec 1, the three gates of GATES.md, the three composites and the seventeen float operations', () => {
    expect(Object.keys(operationFunctions)).toHaveLength(57);
  });
});

describe('operation ports', () => {
  const portDefs = (node: Partial<OperationNode> & { operation: BitOperation }) =>
    operationModel.ports({ id: 'op', type: CalculatorNodeTypes.Operation, x: 0, y: 0, ...node });

  it('NAND, NOR and XNOR have exactly AND’s ports at every input count (GATES.md)', () => {
    for (const operation of [
      BitOperations.BitwiseNand,
      BitOperations.BitwiseNor,
      BitOperations.BitwiseXnor,
    ]) {
      for (const inputCount of [2, 3, 4, 5, 6]) {
        const defs = portDefs({ operation, inputCount });
        expect(defs).toEqual(portDefs({ operation: BitOperations.BitwiseAnd, inputCount }));
        expect(defs.map(d => d.id)).toEqual([
          'output',
          ...['a', 'b', 'c', 'd', 'e', 'f'].slice(0, inputCount).map(l => `input-${l}`),
        ]);
        expect(defs.map(d => d.label ?? null)).toEqual([
          null,
          ...['A', 'B', 'C', 'D', 'E', 'F'].slice(0, inputCount),
        ]);
        expect(defs.map(d => d.description?.key)).toEqual([
          'tools.words.nodes.operationPort.result',
          ...Array<string>(inputCount).fill('tools.words.nodes.operationPort.value'),
        ]);
      }
      // a node without a count is a 2-input gate, as AND
      expect(portDefs({ operation })).toEqual(portDefs({ operation: BitOperations.BitwiseAnd }));
      // the 2.0 corner spinner, 2 to 6
      const node = { id: 'g', type: CalculatorNodeTypes.Operation, x: 0, y: 0, operation };
      expect(getNodeDynamicInputCountDefinitions(node)).toEqual({
        supportsDynamicInputs: true,
        minInputs: 2,
        maxInputs: 6,
      });
      // a new one starts with two inputs, like AND
      const created = operationModel.create({ x: 1, y: 2 }, { operation });
      expect(created).toEqual({
        id: created.id,
        type: 'operation',
        x: 1,
        y: 2,
        operation,
        inputCount: 2,
      });
    }
  });

  it('negate and absolute are unary like NOT', () => {
    expect(portDefs({ operation: BitOperations.Negate }).map(d => d.id)).toEqual([
      'output',
      'input-a',
    ]);
    expect(portDefs({ operation: BitOperations.Absolute }).map(d => d.id)).toEqual([
      'output',
      'input-a',
    ]);
    // the seven of 2.0 are where they were
    expect(portDefs({ operation: BitOperations.BitwiseNot }).map(d => d.id)).toEqual([
      'output',
      'input-a',
    ]);
    expect(portDefs({ operation: BitOperations.BitwiseAnd }).map(d => d.id)).toEqual([
      'output',
      'input-a',
      'input-b',
    ]);
  });

  it('each arithmetic pair gets its own tooltips', () => {
    const defs = portDefs({ operation: BitOperations.Sub });
    expect(
      the(defs.find(d => d.id === 'input-a')).description?.key.endsWith('operationPort.minuend')
    ).toBe(true);
    expect(
      the(defs.find(d => d.id === 'input-b')).description?.key.endsWith('operationPort.subtrahend')
    ).toBe(true);
    // min / max name their outputs
    expect(
      the(
        portDefs({ operation: BitOperations.Min }).find(d => d.id === 'output')
      ).description?.key.endsWith('theLarger')
    ).toBe(false);
    expect(
      the(
        portDefs({ operation: BitOperations.Min }).find(d => d.id === 'output')
      ).description?.key.endsWith('theSmaller')
    ).toBe(true);
    expect(
      the(
        portDefs({ operation: BitOperations.Max }).find(d => d.id === 'output')
      ).description?.key.endsWith('theLarger')
    ).toBe(true);
    // div names dividend / divisor
    const div = portDefs({ operation: BitOperations.Div });
    expect(the(div.find(d => d.id === 'input-a')).description?.key.endsWith('dividend')).toBe(true);
    expect(the(div.find(d => d.id === 'input-b')).description?.key.endsWith('divisor')).toBe(true);
  });

  it('the operations whose order matters name their roles; the others keep A / B', () => {
    const labels = (operation: BitOperation) => {
      const defs = portDefs({ operation });
      return [
        the(defs.find(d => d.id === 'input-a')).label,
        the(defs.find(d => d.id === 'input-b')).label,
      ];
    };
    expect(labels(BitOperations.Sub)).toEqual(['VALUE', 'MINUS']);
    expect(labels(BitOperations.Div)).toEqual(['DIVIDEND', 'DIVISOR']);
    expect(labels(BitOperations.Mod)).toEqual(['DIVIDEND', 'DIVISOR']);
    expect(labels(BitOperations.ShiftLeft)).toEqual(['VALUE', 'SHIFT']);
    for (const operation of [
      BitOperations.Add,
      BitOperations.Mul,
      BitOperations.Min,
      BitOperations.Max,
      BitOperations.BitwiseAnd,
    ]) {
      expect(labels(operation)).toEqual(['A', 'B']);
    }
  });

  it('flag ports ride their option rows, with the tooltip and no dot label', () => {
    const defs = portDefs({
      operation: BitOperations.Add,
      flags: ['overflow', 'carry'],
      wrap: true,
    });
    const carry = the(defs.find(d => d.id === 'carry'));
    const overflow = the(defs.find(d => d.id === 'overflow'));
    // anchored to the body row (F7): x stays on the right edge, y comes from the row
    expect(carry.positionMode).toBe('anchor');
    expect(carry.anchorId).toBe('flag-carry');
    expect(carry.anchorVerticalAlign).toBe('center');
    expect(carry.label).toBeUndefined(); // the row's text is the port's label; the dot adds no mark
    expect(carry.type).toBe('transmitter');
    expect(carry.x).toBe(1);
    expect(carry.dataType).toBe('number');
    expect(carry.description?.key.endsWith('carryOut')).toBe(true);
    expect(overflow.anchorId).toBe('flag-overflow');
    expect(the(defs.find(d => d.id === 'output')).y).toBe(0.5);
    const borrow = the(
      portDefs({ operation: BitOperations.Sub, flags: ['borrow'], wrap: true }).find(
        d => d.id === 'borrow'
      )
    );
    expect(borrow.anchorId).toBe('flag-borrow');
    expect(borrow.label).toBeUndefined();
  });

  it('Grow mode exposes no flag ports, however the flags were stored (F8)', () => {
    expect(portDefs({ operation: BitOperations.Add, flags: ['carry'] }).map(d => d.id)).toEqual([
      'output',
      'input-a',
      'input-b',
    ]);
  });

  it('a stored flag the operation cannot raise draws no dot', () => {
    const ids = portDefs({ operation: BitOperations.Mod, flags: ['carry'], wrap: true }).map(
      d => d.id
    );
    expect(ids).not.toContain('carry');
  });

  it('only div and mod carry the divide-by-zero tooltip on B', () => {
    for (const operation of [BitOperations.Div, BitOperations.Mod]) {
      const b = the(portDefs({ operation }).find(d => d.id === 'input-b'));
      expect(b.invalidDescription?.key).toBe('tools.words.nodes.operationInvalid.divideByZero');
    }
    for (const operation of [BitOperations.Sub, BitOperations.BitwiseAnd]) {
      const b = the(portDefs({ operation }).find(d => d.id === 'input-b'));
      expect(b.invalidDescription).toBeUndefined();
    }
  });
});

describe('invalidPorts: division by zero', () => {
  const ctx = (portValues: Map<string, PortValues>): ValidityContext => ({
    nodes: [],
    edges: [],
    portValues,
    nodeBitResolutions: new Map(),
    references: { has: () => false },
  });
  const node = (operation: BitOperation): OperationNode => ({
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
  });
  /** The kind's validity check, once we know the operation implements it */
  const checkValidity = (n: OperationNode, c: ValidityContext): string[] => {
    if (!operationModel.invalidPorts) throw new Error('the operation must check validity');
    return operationModel.invalidPorts(n, c);
  };

  it('marks B invalid for div and mod with a zero divisor', () => {
    const zero = new Map([['op', new Map([['input-b', v(0n, 8)]])]]);
    expect(checkValidity(node(BitOperations.Div), ctx(zero))).toEqual(['input-b']);
    expect(checkValidity(node(BitOperations.Mod), ctx(zero))).toEqual(['input-b']);
    expect(checkValidity(node(BitOperations.Sub), ctx(zero))).toEqual([]);
  });

  it('a non-zero divisor and a missing B are both fine', () => {
    const one = new Map([['op', new Map([['input-b', v(1n, 8)]])]]);
    expect(checkValidity(node(BitOperations.Div), ctx(one))).toEqual([]);
    expect(checkValidity(node(BitOperations.Div), ctx(new Map([['op', new Map()]])))).toEqual([]);
  });

  it('zero at any width is zero; garbage above the width is not a value', () => {
    const zeroWide = new Map([['op', new Map([['input-b', v(0n, 1024)]])]]);
    expect(checkValidity(node(BitOperations.Div), ctx(zeroWide))).toEqual(['input-b']);
    const garbage = new Map([['op', new Map([['input-b', v(1n << 40n, 8)]])]]);
    // bit 40 is past the 8-bit pattern: masked, B is zero
    expect(checkValidity(node(BitOperations.Div), ctx(garbage))).toEqual(['input-b']);
  });
});

describe('copy text', () => {
  const node = (operation: BitOperation, flags?: OperationFlag[]): OperationNode => ({
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
    // flag lines are Wrap mode (F8)
    ...(flags !== undefined && { flags, wrap: true }),
  });

  it('is the value the body shows, as one line', () => {
    expect(operationCopyText(node(BitOperations.Add), v(6n, 8))).toBe('Value: 6');
    expect(operationCopyText(node(BitOperations.Sub), v(0xfdn, 8, true))).toBe('Value: -3');
    expect(operationCopyText(node(BitOperations.Add), v(0xfdn, 8))).toBe('Value: 253');
  });

  it('one line per switched-on flag, with the 0 or 1 on its dot', () => {
    const ports: PortValues = new Map([
      ['carry', v(0n, 1)],
      ['overflow', v(1n, 1)],
    ]);
    expect(operationCopyText(node(BitOperations.Add, ['carry', 'overflow']), v(0n, 8), ports)).toBe(
      'Value: 0\nCarry: 0\nOverflow: 1'
    );
  });

  it('a flag that is off has no line, and no flags means one line', () => {
    expect(operationCopyText(node(BitOperations.Add), v(3n, 8))).toBe('Value: 3');
    expect(operationCopyText(node(BitOperations.Add, []), v(3n, 8))).toBe('Value: 3');
  });

  it('Grow mode adds no flag lines, however the flags were stored (F8)', () => {
    const grow: OperationNode = {
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation: BitOperations.Add,
      flags: ['carry'],
    };
    const ports: PortValues = new Map([['carry', v(1n, 1)]]);
    expect(operationCopyText(grow, v(6n, 8), ports)).toBe('Value: 6');
  });

  it('is null without a result', () => {
    expect(operationCopyText(node(BitOperations.Add), null)).toBeNull();
  });
});

describe('detail: DIV shows its remainder', () => {
  const node = (operation: BitOperation): OperationNode => ({
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
  });
  const ports = (a: ComputedValue, b: ComputedValue, output: ComputedValue): PortValues =>
    new Map([
      ['input-a', a],
      ['input-b', b],
      ['output', output],
    ]);
  const detail = (n: OperationNode, p: PortValues) => operationModel.detail?.(n, p) ?? null;

  it('2 / 84 is 0 with remainder 2; -7 / 2 is -3 with remainder -1', () => {
    expect(detail(node(BitOperations.Div), ports(v(2n, 8), v(84n, 8), v(0n, 8)))).toEqual(v(2n, 8));
    const r = the(
      detail(node(BitOperations.Div), ports(v(0xf9n, 8, true), v(2n, 8, true), v(0xfdn, 8, true)))
    );
    expect(read(r)).toBe(-1n);
  });

  it('no quotient, no remainder (div by zero, a missing input); other operations have none', () => {
    expect(detail(node(BitOperations.Div), ports(v(2n, 8), v(0n, 8), null))).toBeNull();
    expect(detail(node(BitOperations.Div), ports(v(2n, 8), null, null))).toBeNull();
    expect(detail(node(BitOperations.Mod), ports(v(2n, 8), v(84n, 8), v(2n, 8)))).toBeNull();
    expect(detail(node(BitOperations.Add), ports(v(2n, 8), v(84n, 8), v(86n, 8)))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The composites (GATES.md, "Built-in composites"): the two adders and the mux
// ---------------------------------------------------------------------------

/** A deterministic generator, so a width that fails can be reproduced */
function lcg(seed: bigint): () => bigint {
  let state = seed;
  return () => {
    state = (state * 6364136223846793005n + 1442695040888963407n) & mask(64);
    return state;
  };
}

/** The pattern `0101…` at `bits` wide */
function stripes(bits: BitIntResolution): bigint {
  let pattern = 0n;
  for (let i = 0; i < bits; i += 2) pattern |= 1n << BigInt(i);
  return pattern;
}

/** The operands an adder test walks at one width: the corners, the stripes, some random ones */
function operands(bits: BitIntResolution): bigint[] {
  const rnd = lcg(BigInt(bits) * 7919n + 13n);
  return [
    0n,
    mask(bits),
    stripes(bits),
    mask(bits) ^ stripes(bits),
    1n,
    1n << BigInt(bits - 1),
    ...Array.from({ length: 10 }, () => rnd() & mask(bits)),
  ];
}

describe('half-adder (GATES.md, "Half adder")', () => {
  const WIDTHS: BitIntResolution[] = [1, 8, 16, 64, 1024];

  it('is the one-bit truth table', () => {
    const row = (a: bigint, b: bigint) => {
      const { sum, carry } = halfAdder(v(a, 1), v(b, 1));
      return [the(sum).value, the(carry).value];
    };
    expect(row(0n, 0n)).toEqual([0n, 0n]);
    expect(row(1n, 0n)).toEqual([1n, 0n]);
    expect(row(0n, 1n)).toEqual([1n, 0n]);
    expect(row(1n, 1n)).toEqual([0n, 1n]);
  });

  it('holds A + B = S + 2C as exact integers at every width and pattern', () => {
    for (const bits of WIDTHS) {
      for (const a of operands(bits)) {
        for (const b of operands(bits)) {
          const { sum, carry } = halfAdder(v(a, bits), v(b, bits));
          expect(the(sum).value + 2n * the(carry).value).toBe(a + b);
        }
      }
    }
  });

  it('is unsigned at the widest connected operand and widens by zeros', () => {
    // a signed operand is not sign-extended: 0xff at 8 bits stays 0x00ff at 16
    expect(halfAdder(v(0xffn, 8, true), v(0x1n, 16, true))).toEqual({
      sum: v(0xfen, 16),
      carry: v(1n, 16),
    });
    expect(halfAdder(v(0xfn, 8), v(0xf0n, 16))).toEqual({ sum: v(0xffn, 16), carry: v(0n, 16) });
  });

  it('computes nothing with an input missing, on either port', () => {
    expect(halfAdder(v(1n, 8), null)).toEqual({ sum: null, carry: null });
    expect(halfAdder(null, v(1n, 8))).toEqual({ sum: null, carry: null });
    const out = new Map(computeEntries(BitOperations.HalfAdder, { 'input-a': v(1n, 8) }));
    expect(out.get('output')).toBeNull();
    expect(out.get(CARRY_OUT_PORT)).toBeNull();
  });

  it('emits the sum on output and the carry on carry-out, output first', () => {
    const out = new Map(
      computeEntries(BitOperations.HalfAdder, { 'input-a': v(1n, 8), 'input-b': v(1n, 8) })
    );
    expect([...out.keys()]).toEqual(['output', CARRY_OUT_PORT]);
    expect(out.get('output')).toEqual(v(0n, 8));
    expect(out.get(CARRY_OUT_PORT)).toEqual(v(1n, 8));
  });
});

describe('full-adder (GATES.md, "Full adder")', () => {
  const WIDTHS: BitIntResolution[] = [1, 8, 16, 64, 1024];

  it('is the three-input truth table, carry the majority of the three', () => {
    const table: [bigint, bigint, bigint, bigint, bigint][] = [
      [0n, 0n, 0n, 0n, 0n],
      [0n, 0n, 1n, 1n, 0n],
      [0n, 1n, 0n, 1n, 0n],
      [0n, 1n, 1n, 0n, 1n],
      [1n, 0n, 0n, 1n, 0n],
      [1n, 0n, 1n, 0n, 1n],
      [1n, 1n, 0n, 0n, 1n],
      [1n, 1n, 1n, 1n, 1n],
    ];
    for (const [a, b, cin, sum, carry] of table) {
      const result = fullAdder(v(a, 1), v(b, 1), v(cin, 1));
      expect([the(result.sum).value, the(result.carry).value]).toEqual([sum, carry]);
    }
  });

  it('holds A + B + CIN = S + 2C as exact integers at every width and pattern', () => {
    for (const bits of WIDTHS) {
      for (const a of operands(bits)) {
        for (const b of operands(bits)) {
          for (const cin of operands(bits)) {
            const { sum, carry } = fullAdder(v(a, bits), v(b, bits), v(cin, bits));
            expect(the(sum).value + 2n * the(carry).value).toBe(a + b + cin);
          }
        }
      }
    }
  });

  it('carries a 1-bit CIN into bit 0 only', () => {
    expect(fullAdder(v(0n, 8), v(0n, 8), v(1n, 1))).toEqual({ sum: v(1n, 8), carry: v(0n, 8) });
    expect(fullAdder(v(1n, 8), v(1n, 8), v(1n, 1))).toEqual({ sum: v(1n, 8), carry: v(1n, 8) });
    // and it is the widest operand that sets the width, CIN included
    expect(the(fullAdder(v(1n, 8), v(1n, 8), v(1n, 16)).sum).bits).toBe(16);
  });

  it('needs all three inputs; without one, neither port has a value', () => {
    const values = { 'input-a': v(1n, 8), 'input-b': v(1n, 8) };
    expect(fullAdder(v(1n, 8), v(1n, 8), null)).toEqual({ sum: null, carry: null });
    const missing = new Map(computeEntries(BitOperations.FullAdder, values));
    expect(missing.get('output')).toBeNull();
    expect(missing.get(CARRY_OUT_PORT)).toBeNull();
    // 1 + 1 + 1: sum 1, carry 1
    const wired = new Map(
      computeEntries(BitOperations.FullAdder, { ...values, 'carry-in': v(1n, 8) })
    );
    expect([...wired.keys()]).toEqual(['output', CARRY_OUT_PORT]);
    expect(wired.get('output')).toEqual(v(1n, 8));
    expect(wired.get(CARRY_OUT_PORT)).toEqual(v(1n, 8));
  });

  it('the carry row shows the carry the carry-out port carries', () => {
    const node: OperationNode = {
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation: BitOperations.FullAdder,
    };
    const ports: PortValues = new Map([
      ['output', v(3n, 8)],
      [CARRY_OUT_PORT, v(1n, 8)],
    ]);
    expect(operationModel.detail?.(node, ports)).toEqual(v(1n, 8));
    // the copy text says both, the sum and the carry
    expect(operationCopyText(node, v(3n, 8), ports)).toBe('Value: 3\nCarry: 1');
  });
});

describe('mux (GATES.md, "Multiplexer")', () => {
  const dataAt = (count: number): Value[] =>
    Array.from({ length: count }, (_, i) => v(BigInt(i + 10), 8));

  it('picks data input i at every index below the input count, at every count', () => {
    for (let count = 2; count <= 6; count++) {
      const data = dataAt(count);
      for (let i = 0; i < count; i++) {
        expect(mux(data, v(BigInt(i), 8))).toEqual(v(BigInt(i + 10), 8));
      }
    }
  });

  it('sends the picked input unchanged: its own width, its own sign', () => {
    const wide = v(0xfffn, 1024, true);
    const picked = mux([v(1n, 1), wide], v(1n, 1));
    expect(picked).toBe(wide);
    expect(mux([wide, v(2n, 8)], v(0n, 1))).toEqual({ value: 0xfffn, bits: 1024, signed: true });
  });

  it('reads SEL unsigned at its own width, so no selection is ever negative', () => {
    const data = [v(10n, 8), v(20n, 8)];
    // 0xff at 8 bits reads 255, not -1: past the data inputs, so nothing is picked
    expect(mux(data, v(0xffn, 8, true))).toBeNull();
    expect(mux(data, v(-1n, 8, true))).toBeNull();
    // a wide SEL is still masked to its own width: 3 at 1024 bits picks input 3
    expect(mux(dataAt(4), v(3n, 1024, true))).toEqual(v(13n, 8));
    expect(mux(data, v(1n, 1, true))).toEqual(v(20n, 8));
  });

  it('outputs nothing when the index is at or past the data inputs, or with no selection', () => {
    const data = [v(1n, 8), v(2n, 8), v(3n, 8)];
    expect(mux(data, v(3n, 8))).toBeNull();
    expect(mux(data, v(9n, 8))).toBeNull();
    expect(mux(data, v(0xffn, 8))).toBeNull();
    // a missing selection picks nothing, and it is no one's error (`invalidPorts` stays empty)
    expect(mux(data, null)).toBeNull();
  });

  it('outputs nothing when the picked input is unconnected; the others play no part', () => {
    expect(mux([null, v(2n, 8)], v(0n, 1))).toBeNull();
    expect(mux([v(1n, 8), null], v(1n, 1))).toBeNull();
    expect(mux([v(1n, 8), null], v(0n, 1))).toEqual(v(1n, 8));
    expect(mux([null, null, v(3n, 8)], v(2n, 8))).toEqual(v(3n, 8));
  });

  it('the model reads the data ports by position and `select` as SEL', () => {
    const out = new Map(
      computeEntries(
        BitOperations.Mux,
        { 'input-a': v(10n, 8), 'input-b': v(20n, 8), 'input-c': v(30n, 8), select: v(2n, 8) },
        { inputCount: 3 }
      )
    );
    expect([...out.keys()]).toEqual(['output']);
    expect(out.get('output')).toEqual(v(30n, 8));
    // a data input above the node's count plays no part, however it is wired
    const clamped = new Map(
      computeEntries(
        BitOperations.Mux,
        { 'input-a': v(10n, 8), 'input-b': v(20n, 8), 'input-c': v(30n, 8), select: v(2n, 8) },
        { inputCount: 2 }
      )
    );
    expect(clamped.get('output')).toBeNull();
  });
});

describe('composite ports and validity', () => {
  const portDefs = (operation: BitOperation, inputCount?: number) =>
    operationModel.ports({
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation,
      ...(inputCount !== undefined && { inputCount }),
    });
  const validity = (
    operation: BitOperation,
    values: Record<string, ComputedValue>,
    inputCount?: number
  ): string[] => {
    const node: OperationNode = {
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation,
      ...(inputCount !== undefined && { inputCount }),
    };
    if (!operationModel.invalidPorts) throw new Error('the operation must check validity');
    const portValues = new Map([['op', new Map(Object.entries(values))]]);
    return operationModel.invalidPorts(node, {
      nodes: [],
      edges: [],
      portValues,
      nodeBitResolutions: new Map(),
      references: { has: () => false },
    });
  };

  it('half-adder: output, the anchored carry-out, then A and B at the two-input positions', () => {
    const defs = portDefs(BitOperations.HalfAdder);
    expect(defs.map(d => d.id)).toEqual(['output', CARRY_OUT_PORT, 'input-a', 'input-b']);
    const carry = the(defs.find(d => d.id === CARRY_OUT_PORT));
    expect(carry.type).toBe('transmitter');
    // the carry dot rides the body's Carry row, as a flag port rides its option row
    expect(carry.positionMode).toBe('anchor');
    expect(carry.anchorId).toBe(carryAnchorId());
    expect(carry.anchorVerticalAlign).toBe('center');
    expect(carry.label ?? null).toBeNull();
    expect(carry.description?.key).toBe('tools.words.nodes.operationPort.carryOutBits');
    expect(defs.filter(d => d.type === 'receiver').map(d => d.label)).toEqual(['A', 'B']);
    const ys = defs.filter(d => d.type === 'receiver').map(d => d.y);
    [0.35, 0.65].forEach((y, i) => expect(ys[i]).toBeCloseTo(y, 10));
    // both outputs say Sum and Carry, the inputs their roles
    expect(the(defs.find(d => d.id === 'output')).description?.key).toBe(
      'tools.words.nodes.operationPort.sumBits'
    );
    expect(the(defs.find(d => d.id === 'input-a')).description?.key).toBe(
      'tools.words.nodes.operationPort.firstValue'
    );
  });

  it('full-adder: CIN last, at the three-input positions, with its own tooltip', () => {
    const defs = portDefs(BitOperations.FullAdder);
    expect(defs.map(d => d.id)).toEqual([
      'output',
      CARRY_OUT_PORT,
      'input-a',
      'input-b',
      'carry-in',
    ]);
    const receivers = defs.filter(d => d.type === 'receiver');
    expect(receivers.map(d => d.label)).toEqual(['A', 'B', 'CIN']);
    expect(receivers.map(d => d.description?.key)).toEqual([
      'tools.words.nodes.operationPort.firstValue',
      'tools.words.nodes.operationPort.secondValue',
      'tools.words.nodes.operationPort.carryInBits',
    ]);
    [0.25, 0.55, 0.85].forEach((y, i) => expect(the(receivers[i]).y).toBeCloseTo(y, 10));
    // and the carry-in dot is a plain receiver on the left edge
    const cin = the(receivers[2]);
    expect(cin.x).toBe(0);
    expect(cin.positionMode ?? 'fixed').toBe('fixed');
  });

  it('mux: data inputs labelled 0 up to the count, SEL below them, select after data', () => {
    for (let inputCount = 2; inputCount <= 6; inputCount++) {
      const defs = portDefs(BitOperations.Mux, inputCount);
      expect(defs.map(d => d.id)).toEqual([
        'output',
        ...['a', 'b', 'c', 'd', 'e', 'f'].slice(0, inputCount).map(l => `input-${l}`),
        'select',
      ]);
      const receivers = defs.filter(d => d.type === 'receiver');
      expect(receivers.map(d => d.label)).toEqual([
        ...Array.from({ length: inputCount }, (_, i) => String(i)),
        'SEL',
      ]);
      // every dot, SEL included, spreads by AND's formula for `inputCount + 1` inputs
      receivers.forEach((d, i) => expect(d.y).toBeCloseTo(0.25 + (i / inputCount) * 0.6, 10));
      expect(the(receivers[receivers.length - 1]).id).toBe('select');
      expect(the(receivers[0]).y).toBeLessThan(the(receivers[receivers.length - 1]).y);
      expect(the(receivers[0]).description?.key).toBe('tools.words.nodes.operationPort.muxInput');
      const sel = the(receivers[receivers.length - 1]);
      expect(sel.description?.key).toBe('tools.words.nodes.operationPort.muxSelect');
      expect(sel.invalidDescription?.key).toBe('tools.words.nodes.operationInvalid.noSuchInput');
      expect(the(defs.find(d => d.id === 'output')).description?.key).toBe(
        'tools.words.nodes.operationPort.selectedValue'
      );
    }
    // a new mux starts with two data inputs, like an input gate
    const created = operationModel.create({ x: 1, y: 2 }, { operation: BitOperations.Mux });
    expect(created).toEqual({
      id: created.id,
      type: 'operation',
      x: 1,
      y: 2,
      operation: BitOperations.Mux,
      inputCount: 2,
    });
  });

  it('no other operation gains a select port or a carry row', () => {
    expect(portDefs(BitOperations.BitwiseAnd).map(d => d.id)).not.toContain('select');
    expect(portDefs(BitOperations.BitwiseAnd).map(d => d.id)).not.toContain(CARRY_OUT_PORT);
    expect(portDefs(BitOperations.Add).map(d => d.id)).not.toContain(CARRY_OUT_PORT);
    expect(portDefs(BitOperations.Mux).map(d => d.id)).not.toContain(CARRY_OUT_PORT);
    expect(hasCarryRow(BitOperations.HalfAdder)).toBe(true);
    expect(hasCarryRow(BitOperations.FullAdder)).toBe(true);
    expect(hasCarryRow(BitOperations.Add)).toBe(false);
    expect(hasCarryRow(BitOperations.Mux)).toBe(false);
  });

  it('SEL out of range is the only invalid port, and only when it is out of range', () => {
    const wired = { 'input-a': v(1n, 8), 'input-b': v(2n, 8) };
    expect(validity(BitOperations.Mux, { ...wired, select: v(2n, 8) }, 2)).toEqual(['select']);
    expect(validity(BitOperations.Mux, { ...wired, select: v(1n, 8) }, 2)).toEqual([]);
    expect(validity(BitOperations.Mux, { ...wired, select: v(0n, 8) }, 2)).toEqual([]);
    // an unconnected SEL picks nothing and is no error
    expect(validity(BitOperations.Mux, wired)).toEqual([]);
    // the accepted range follows the clamped count, so a hand-edited count cannot strand a dot
    expect(
      clampedInputCount({
        id: 'op',
        type: CalculatorNodeTypes.Operation,
        x: 0,
        y: 0,
        operation: BitOperations.Mux,
      })
    ).toBe(2);
    expect(validity(BitOperations.Mux, { ...wired, select: v(5n, 8) }, 9)).toEqual([]);
    expect(validity(BitOperations.Mux, { ...wired, select: v(6n, 8) }, 9)).toEqual(['select']);
    expect(validity(BitOperations.Mux, { ...wired, select: v(2n, 8) }, 1)).toEqual(['select']);
    // the adders never flag anything: a bad value is handled as it is everywhere else
    expect(validity(BitOperations.HalfAdder, { 'input-a': v(0n, 8), 'input-b': v(0n, 8) })).toEqual(
      []
    );
    expect(validity(BitOperations.FullAdder, { 'carry-in': v(0n, 8) })).toEqual([]);
  });
});

describe('detailRowMode: what the detail row shows (fix round 1, F1)', () => {
  // GATES.md, "Half adder": the Carry row is there in every state on the
  // adders, so the anchored carry-out dot never moves; `operator-node.tsx` renders this.
  it('HA and FA always show the Carry row: the carry with a value, `?` without', () => {
    expect(detailRowMode(BitOperations.HalfAdder, v(1n, 8))).toBe('value');
    expect(detailRowMode(BitOperations.FullAdder, v(1n, 8))).toBe('value');
    expect(detailRowMode(BitOperations.HalfAdder, null)).toBe('empty');
    expect(detailRowMode(BitOperations.FullAdder, null)).toBe('empty');
  });
  it('DIV shows the REMAINDER row with a value and nothing without, as before', () => {
    expect(detailRowMode(BitOperations.Div, v(2n, 8))).toBe('value');
    expect(detailRowMode(BitOperations.Div, null)).toBe('none');
  });
  it('no other operation gets a row, with a value or without one', () => {
    for (const op of [
      BitOperations.BitwiseAnd,
      BitOperations.BitwiseNand,
      BitOperations.BitwiseNot,
      BitOperations.ShiftLeft,
      BitOperations.RotateRight,
      BitOperations.Popcount,
      BitOperations.Add,
      BitOperations.Mod,
      BitOperations.Mux,
    ]) {
      expect(detailRowMode(op, v(7n, 8))).toBe('none');
      expect(detailRowMode(op, null)).toBe('none');
    }
  });
});
