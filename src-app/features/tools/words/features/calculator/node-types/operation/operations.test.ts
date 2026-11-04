/**
 * The operations as pure functions (`operations.ts`): the seven of 2.0 tested against what 2.0
 * computes (the shift oracle is `shiftValue` exactly as it stood on master `41d795b`, and the bit
 * logic is checked at every input count, width and gap the node allows), and the nine arithmetic
 * operations of 4.1 tested against 64-bit typed arrays and exact BigInt properties at every width.
 * Spec: docs/en/architecture/sheets/calculator/nodes/OPERATION.md, tasks T1 and T2.
 */
import { OPERATION_FLAGS, OperationFlag, Resolution } from '@shared/format/document';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue, PortValues } from '../../hooks/use-node-values';
import type { ComputeContext, NodeInputs, ValidityContext } from '../types';
import { operationCopyText, OperationNode, operationModel } from './model';
import {
  absolute as absoluteBase,
  add as addBase,
  bitwiseNot,
  divide as divideBase,
  flagPortValue,
  flagsFor,
  isShiftOperation,
  isWrappingOperation,
  logicGate,
  max,
  min,
  mod,
  mul as mulBase,
  negate as negateBase,
  operationFunctions,
  raisableFlags,
  shiftValue,
  sub as subBase,
  widthOf,
} from './operations';

// Fix round 2 (F8): Grow is the default now, and the fixed-width rules these describes assert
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
  };
  const inputs: NodeInputs = {
    value: port => values[port] ?? null,
    source: () => options.source,
  };
  return operationModel.compute(node, inputs, NO_SHEETS);
}

/** Run an operation the way the evaluator does: `values` are the receiver port values */
function compute(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  options: {
    inputCount?: number;
    flags?: OperationFlag[];
    wrap?: boolean;
    source?: CalculatorNode;
  } = {}
): ComputedValue {
  return computeEntries(operation, values, options)[0][1];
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

// ---------------------------------------------------------------------------
// Arithmetic (task T2)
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
// Grow result width (fix round 2, F8) — the default for the six wrapping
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
    expect(raisableFlags(BitOperations.ShiftLeft)).toEqual([]); // T3 adds the shifts' carry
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
  });

  it('a flag port value is a 1-bit unsigned 1 or 0', () => {
    expect(flagPortValue(true)).toEqual({ value: 1n, bits: 1, signed: false });
    expect(flagPortValue(false)).toEqual({ value: 0n, bits: 1, signed: false });
    expect(flagPortValue(undefined)).toEqual({ value: 0n, bits: 1, signed: false });
  });

  it('OPERATION_FLAGS is carry, borrow, overflow', () => {
    expect([...OPERATION_FLAGS]).toEqual(['carry', 'borrow', 'overflow']);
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

  it('the table still has one function per stored id, sixteen now', () => {
    expect(Object.keys(operationFunctions)).toHaveLength(16);
  });
});

describe('operation ports', () => {
  const portDefs = (node: Partial<OperationNode> & { operation: BitOperation }) =>
    operationModel.ports({ id: 'op', type: CalculatorNodeTypes.Operation, x: 0, y: 0, ...node });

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
