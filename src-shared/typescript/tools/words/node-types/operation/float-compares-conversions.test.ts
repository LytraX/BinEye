/**
 * The float compares and conversions (FLOAT_OPERATION.md, "The test plan", T3): `compute` for
 * `FEQ`, `FLT`, `FLE`, `FUNORD`, `ITOF`, `FTOI` and `FCVT` through the node, against T1's core
 * (`@shared/utils/float/arith`) as the oracle, with JavaScript's own compares for binary64; the plan's
 * rows for each; the trichotomy; the results' signs and tags; `ITOF`'s Auto by width, `FTOI`'s
 * target width and "Unsigned result", `FCVT`'s target format and its unset state; ports, rows,
 * `create()` and copy text. No output goldens.
 */
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { fcompare, fcvt, FloatPredicate, ftoi, itof } from '@shared/utils/float/arith';
import { randomBits } from '@shared/utils/float/arith-test-utils';
import {
  FLOAT_FORMATS,
  FloatFormatName,
  maxFiniteMagnitude,
  signBit,
} from '@shared/utils/float/formats';
import type { FloatResult } from '@shared/utils/float/round';
import { ROUNDING_MODES } from '@shared/utils/float/round';
import { floatText } from '@shared/utils/float/text';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { ComputeContext, NodeInputs } from '../model-types';
import {
  floatFormatControlFor,
  floatInvalidDescriptions,
  operationCopyText,
  operationFlagMark,
  OperationNode,
  operationModel,
  targetWidthControlFor,
} from './model';
import {
  FLOAT_COMPARE_OPERATIONS,
  FLOAT_CONVERSION_OPERATIONS,
  FLOAT_OPERATIONS,
  hasRoundingRow,
  isFloatOperation,
} from './float-operations';
import { createTargetBits, flagsFor, hasTargetWidthPicker, raisableFlags } from './operations';

type Value = NonNullable<ComputedValue>;

const NO_SHEETS: ComputeContext = { references: new Map() };

/** A value at a width: untagged (a Number's) or tagged with a float format (a float result's) */
const v = (value: bigint, bits: number, float?: FloatFormatName, signed = false): Value => ({
  value,
  bits: bits as BitIntResolution,
  signed,
  ...(float !== undefined && { float }),
});

/** A signed integer as a Number sends it: its two's-complement pattern, labelled signed */
const int = (value: bigint, bits: number): Value =>
  v(value & ((1n << BigInt(bits)) - 1n), bits, undefined, true);

type Fields = Partial<
  Pick<OperationNode, 'format' | 'rounding' | 'flags' | 'targetBits' | 'targetFormat' | 'unsigned'>
>;

function node(operation: BitOperation, fields: Fields = {}): OperationNode {
  return { id: 'op', type: CalculatorNodeTypes.Operation, x: 0, y: 0, operation, ...fields };
}

/** Run the node the way the evaluator does; every port entry it emits */
function computeEntries(
  n: OperationNode,
  values: Record<string, ComputedValue>
): Map<string, ComputedValue> {
  const inputs: NodeInputs = { value: port => values[port] ?? null, source: () => undefined };
  return new Map(operationModel.compute(n, inputs, NO_SHEETS));
}

const output = (n: OperationNode, values: Record<string, ComputedValue>) =>
  computeEntries(n, values).get('output') ?? null;

function invalidPorts(n: OperationNode, values: Record<string, ComputedValue>): string[] {
  if (!operationModel.invalidPorts) throw new Error('the operation model checks its ports');
  return operationModel.invalidPorts(n, {
    nodes: [],
    edges: [],
    portValues: new Map([['op', new Map(Object.entries(values))]]),
    nodeBitResolutions: new Map(),
    references: { has: () => false },
  });
}

/** The node's flag ports as marks, `NV NX`, with every raisable flag ticked */
function raisedMarks(n: OperationNode, values: Record<string, ComputedValue>): string {
  const ticked = node(n.operation, { ...n, flags: [...raisableFlags(n.operation)] });
  const entries = computeEntries(ticked, values);
  return raisableFlags(n.operation)
    .filter(flag => entries.get(flag)?.value === 1n)
    .map(flag => operationFlagMark(flag, n.operation))
    .join(' ');
}

/** The core's flags as marks, in NV DZ OF UF NX order */
function coreMarks({ flags }: FloatResult): string {
  return [
    flags.invalid && 'NV',
    flags.divideByZero && 'DZ',
    flags.overflow && 'OF',
    flags.underflow && 'UF',
    flags.inexact && 'NX',
  ]
    .filter(Boolean)
    .join(' ');
}

const { binary64, binary256 } = FLOAT_FORMATS;
const FORMAT_NAMES = Object.keys(FLOAT_FORMATS) as FloatFormatName[];

// binary32 patterns
const ONE = 0x3f800000n;
const MINUS_ONE = 0xbf800000n;
const MINUS_HALF = 0xbf000000n;
const MINUS_3_7 = 0xc06ccccdn;
const POINT_1 = 0x3dcccccdn;
const ZERO = 0n;
const MINUS_ZERO = 0x80000000n;
const POSITIVE_INFINITY = 0x7f800000n;
const NEGATIVE_INFINITY = 0xff800000n;
const QUIET_NAN = 0x7fc00000n;
const SIGNALING_NAN = 0x7fa00001n;
const TWO_TO_31 = 0x4f000000n;

const COMPARE_PREDICATES: [BitOperation, FloatPredicate][] = [
  [BitOperations.FloatEquals, 'equal'],
  [BitOperations.FloatLessThan, 'less'],
  [BitOperations.FloatLessOrEqual, 'less-or-equal'],
  [BitOperations.FloatUnordered, 'unordered'],
];

// ---------------------------------------------------------------------------
// The compares
// ---------------------------------------------------------------------------

describe('the four compares through the node (FLOAT_OPERATION.md, "Compare")', () => {
  // seed written here (FLOAT_OPERATION.md, "Samples")
  const random = randomBits(0x95c0e9an);

  it.each(COMPARE_PREDICATES)('%s: the core’s answer, one bit, unsigned, untagged', (op, p) => {
    for (const name of FORMAT_NAMES) {
      const format = FLOAT_FORMATS[name];
      for (let i = 0; i < 60; i++) {
        const a = random(format.bits);
        const b = i % 4 === 0 ? a : random(format.bits);
        const expected = fcompare(a, b, format, p);
        const values = { 'input-a': v(a, format.bits), 'input-b': v(b, format.bits) };
        expect(output(node(op, { format: name }), values)).toEqual({
          value: expected.pattern,
          bits: 1,
          signed: false,
        });
        expect(raisedMarks(node(op, { format: name }), values)).toBe(coreMarks(expected));
      }
    }
  });

  it('binary64 against JavaScript’s ===, <, <= and isNaN, ±0 and ±∞ included', () => {
    const view = new DataView(new ArrayBuffer(8));
    const bits64 = (x: number) => (view.setFloat64(0, x), view.getBigUint64(0));
    const numbers = [0, -0, 1, -1, 0.1, 1e308, -1e308, 5e-324, -5e-324, Infinity, -Infinity, NaN];
    for (let i = 0; i < 40; i++) numbers.push((Number(random(32)) - 2 ** 31) / 977);
    const oracle: Record<FloatPredicate, (x: number, y: number) => boolean> = {
      equal: (x, y) => x === y,
      less: (x, y) => x < y,
      'less-or-equal': (x, y) => x <= y,
      unordered: (x, y) => Number.isNaN(x) || Number.isNaN(y),
    };
    for (const x of numbers) {
      for (const y of numbers) {
        const values = { 'input-a': v(bits64(x), 64), 'input-b': v(bits64(y), 64) };
        for (const [op, p] of COMPARE_PREDICATES) {
          expect([x, y, p, output(node(op), values)?.value]).toEqual([
            x,
            y,
            p,
            oracle[p](x, y) ? 1n : 0n,
          ]);
        }
      }
    }
  });

  it('a NaN in each port, quiet and signaling: FLT and FLE raise NV for any NaN, FEQ and FUNORD for a signaling one', () => {
    for (const nan of [QUIET_NAN, SIGNALING_NAN]) {
      for (const [a, b] of [
        [nan, ONE],
        [ONE, nan],
      ]) {
        const values = { 'input-a': v(a, 32), 'input-b': v(b, 32) };
        const signaling = nan === SIGNALING_NAN;
        expect(output(node(BitOperations.FloatEquals), values)?.value).toBe(0n);
        expect(output(node(BitOperations.FloatLessThan), values)?.value).toBe(0n);
        expect(output(node(BitOperations.FloatLessOrEqual), values)?.value).toBe(0n);
        expect(output(node(BitOperations.FloatUnordered), values)?.value).toBe(1n);
        expect(raisedMarks(node(BitOperations.FloatEquals), values)).toBe(signaling ? 'NV' : '');
        expect(raisedMarks(node(BitOperations.FloatUnordered), values)).toBe(signaling ? 'NV' : '');
        expect(raisedMarks(node(BitOperations.FloatLessThan), values)).toBe('NV');
        expect(raisedMarks(node(BitOperations.FloatLessOrEqual), values)).toBe('NV');
      }
    }
  });

  it('−0 equals +0, and ±∞ order as the extremes', () => {
    const pair = (a: bigint, b: bigint) => ({ 'input-a': v(a, 32), 'input-b': v(b, 32) });
    expect(output(node(BitOperations.FloatEquals), pair(MINUS_ZERO, ZERO))?.value).toBe(1n);
    expect(output(node(BitOperations.FloatLessThan), pair(MINUS_ZERO, ZERO))?.value).toBe(0n);
    expect(output(node(BitOperations.FloatLessOrEqual), pair(ZERO, MINUS_ZERO))?.value).toBe(1n);
    expect(raisedMarks(node(BitOperations.FloatEquals), pair(MINUS_ZERO, ZERO))).toBe('');
    expect(
      output(node(BitOperations.FloatLessThan), pair(NEGATIVE_INFINITY, MINUS_ONE))?.value
    ).toBe(1n);
    expect(output(node(BitOperations.FloatLessThan), pair(ONE, POSITIVE_INFINITY))?.value).toBe(1n);
    expect(
      output(node(BitOperations.FloatEquals), pair(POSITIVE_INFINITY, POSITIVE_INFINITY))?.value
    ).toBe(1n);
  });

  it('the trichotomy: exactly one of FLT(A,B), FEQ(A,B), FLT(B,A), FUNORD(A,B) is 1, and FLE is FLT or FEQ', () => {
    const check = (name: FloatFormatName, a: bigint, b: bigint) => {
      const bits = FLOAT_FORMATS[name].bits;
      const ab = { 'input-a': v(a, bits), 'input-b': v(b, bits) };
      const ba = { 'input-a': v(b, bits), 'input-b': v(a, bits) };
      const at = (op: BitOperation, values: typeof ab) =>
        output(node(op, { format: name }), values)?.value;
      const lt = at(BitOperations.FloatLessThan, ab);
      const eq = at(BitOperations.FloatEquals, ab);
      const gt = at(BitOperations.FloatLessThan, ba);
      const un = at(BitOperations.FloatUnordered, ab);
      const le = at(BitOperations.FloatLessOrEqual, ab);
      const ones = [lt, eq, gt, un].filter(bit => bit === 1n).length;
      if (ones !== 1 || le !== (lt === 1n || eq === 1n ? 1n : 0n)) {
        const bits = [lt, eq, gt, un, le].map(String).join(' ');
        throw new Error(`${name} ${a.toString(16)} ${b.toString(16)}: LT EQ GT UN LE ${bits}`);
      }
    };
    // every pair of E4M3 patterns, and seeded random pairs in the other seven formats
    for (let a = 0n; a < 256n; a++) for (let b = 0n; b < 256n; b++) check('e4m3', a, b);
    for (const name of FORMAT_NAMES.filter(name => name !== 'e4m3')) {
      const bits = FLOAT_FORMATS[name].bits;
      for (let i = 0; i < 400; i++) {
        const a = random(bits);
        check(name, a, i % 8 === 0 ? a ^ signBit(FLOAT_FORMATS[name]) : random(bits));
      }
    }
  });

  it('on Auto the compares read A’s format and B must match it, as the arithmetic does', () => {
    const values = { 'input-a': v(ONE, 32), 'input-b': v(0x3ff0000000000000n, 64) };
    expect(output(node(BitOperations.FloatLessThan), values)).toBeNull();
    expect(invalidPorts(node(BitOperations.FloatLessThan), values)).toEqual(['input-b']);
    // a bfloat16 result at an FEQ that reads binary16 (question 2)
    const tagged = { 'input-a': v(0x3c00n, 16), 'input-b': v(0x3f80n, 16, 'bfloat16') };
    expect(invalidPorts(node(BitOperations.FloatEquals), tagged)).toEqual(['input-b']);
  });
});

// ---------------------------------------------------------------------------
// ITOF
// ---------------------------------------------------------------------------

describe('ITOF (FLOAT_OPERATION.md, "Conversions")', () => {
  const random = randomBits(0x95170fn);
  const itofNode = (fields: Fields = {}) => node(BitOperations.IntToFloat, fields);

  it('the core’s answer for integers of every width and sign, in every format and mode', () => {
    for (const bits of [1, 8, 16, 32, 64, 128, 256, 512, 1024]) {
      for (const name of FORMAT_NAMES) {
        const format = FLOAT_FORMATS[name];
        for (const rounding of ROUNDING_MODES) {
          for (let i = 0; i < 6; i++) {
            const signed = i % 2 === 1;
            const a = v(random(bits), bits, undefined, signed);
            const exact =
              signed && a.value >> BigInt(bits - 1) === 1n
                ? a.value - (1n << BigInt(bits))
                : a.value;
            const expected = itof(exact, format, rounding);
            const n = itofNode({ format: name, rounding });
            expect(output(n, { 'input-a': a })).toEqual(v(expected.pattern, format.bits, name));
            expect(raisedMarks(n, { 'input-a': a })).toBe(coreMarks(expected));
          }
        }
      }
    }
  });

  it('the plan’s rows: 2^24 + 1 is a tie, int8 −128 into E4M3, int16 1000 overflows E4M3, 0 is +0', () => {
    expect(output(itofNode({ format: 'binary32' }), { 'input-a': v(2n ** 24n + 1n, 32) })).toEqual(
      v(0x4b800000n, 32, 'binary32')
    );
    expect(
      raisedMarks(itofNode({ format: 'binary32' }), { 'input-a': v(2n ** 24n + 1n, 32) })
    ).toBe('NX');
    // −128 is −1.0 × 2^7 in E4M3: 1.1110.000
    expect(output(itofNode({ format: 'e4m3' }), { 'input-a': int(-128n, 8) })).toEqual(
      v(0xf0n, 8, 'e4m3')
    );
    // 1000 is beyond 464, the halfway point above E4M3's 448: its NaN, with OF (and NX)
    const thousand = { 'input-a': int(1000n, 16) };
    expect(output(itofNode({ format: 'e4m3' }), thousand)).toEqual(v(0x7fn, 8, 'e4m3'));
    expect(raisedMarks(itofNode({ format: 'e4m3' }), thousand)).toBe('OF NX');
    expect(output(itofNode(), { 'input-a': v(0n, 32) })).toEqual(v(0n, 32, 'binary32'));
    expect(output(itofNode(), { 'input-a': int(0n, 32) })).toEqual(v(0n, 32, 'binary32'));
  });

  it('the overflow thresholds under nearest: the halfway point above the largest value overflows, one below it does not', () => {
    const cases: [bigint, number, FloatFormatName, bigint][] = [
      [2n ** 1024n - 2n ** 970n, 1024, 'binary64', 0x7ff0000000000000n],
      [2n ** 128n - 2n ** 119n, 128, 'bfloat16', 0x7f80n],
      [2n ** 128n - 2n ** 103n, 128, 'binary32', 0x7f800000n],
      [65520n, 32, 'binary16', 0x7c00n],
      [61440n, 32, 'e5m2', 0x7cn],
    ];
    for (const [value, bits, name, infinity] of cases) {
      const n = itofNode({ format: name });
      expect(output(n, { 'input-a': v(value, bits) })).toEqual(
        v(infinity, FLOAT_FORMATS[name].bits, name)
      );
      expect(raisedMarks(n, { 'input-a': v(value, bits) })).toBe('OF NX');
      // one below the threshold rounds down to the largest finite value, with NX only
      expect(raisedMarks(n, { 'input-a': v(value - 1n, bits) })).toBe('NX');
    }
    // the plan's two rows: 2^1024 − 1 into binary64 and 2^128 − 2^119 into bfloat16 are ∞
    const binary64Node = itofNode({ format: 'binary64' });
    expect(output(binary64Node, { 'input-a': v(2n ** 1024n - 1n, 1024) })).toEqual(
      v(0x7ff0000000000000n, 64, 'binary64')
    );
    expect(raisedMarks(binary64Node, { 'input-a': v(2n ** 1024n - 1n, 1024) })).toBe('OF NX');
  });

  it('reads A by its own sign: a signed −1 is −1.0, the same bits unsigned are 2^32 − 1', () => {
    expect(output(itofNode(), { 'input-a': int(-1n, 32) })).toEqual(v(MINUS_ONE, 32, 'binary32'));
    // 2^32 − 1 rounds to 2^32 in binary32
    expect(output(itofNode(), { 'input-a': v(0xffffffffn, 32) })).toEqual(
      v(0x4f800000n, 32, 'binary32')
    );
  });

  it('Auto by A’s width: int32 gives binary32, int64 binary64, int8 E4M3; a tag is not read', () => {
    expect(output(itofNode(), { 'input-a': int(3n, 64) })?.float).toBe('binary64');
    expect(output(itofNode(), { 'input-a': int(3n, 8) })?.float).toBe('e4m3');
    expect(output(itofNode(), { 'input-a': int(3n, 16) })?.float).toBe('binary16');
    // a bfloat16 result reaching ITOF is read as the 16-bit integer it is, into binary16
    expect(output(itofNode(), { 'input-a': v(0x3f80n, 16, 'bfloat16') })).toEqual(
      v(0x73f0n, 16, 'binary16')
    );
  });

  it('Auto with a 1, 512 or 1024-bit integer: no result, nothing red, the control says why', () => {
    for (const bits of [1, 512, 1024]) {
      const values = { 'input-a': v(1n, bits) };
      expect(output(itofNode(), values)).toBeNull();
      expect(invalidPorts(itofNode(), values)).toEqual([]);
      expect(floatInvalidDescriptions(itofNode(), new Map(Object.entries(values))).size).toBe(0);
      expect(floatFormatControlFor(itofNode(), new Map(Object.entries(values)))).toEqual({
        stored: null,
        auto: null,
        autoNoneBits: bits,
        aBits: null,
      });
    }
    // a stored format takes an integer of any width
    expect(output(itofNode({ format: 'binary32' }), { 'input-a': v(1n, 1024) })).toEqual(
      v(ONE, 32, 'binary32')
    );
    expect(invalidPorts(itofNode({ format: 'e4m3' }), { 'input-a': v(1n, 1024) })).toEqual([]);
  });

  it('the format control on ITOF mutes no format: any integer fits', () => {
    expect(floatFormatControlFor(itofNode(), new Map([['input-a', int(1n, 32)]]))).toEqual({
      stored: null,
      auto: 'binary32',
      autoNoneBits: null,
      aBits: null,
    });
  });
});

// ---------------------------------------------------------------------------
// FTOI
// ---------------------------------------------------------------------------

describe('FTOI (FLOAT_OPERATION.md, "Conversions", decision 7)', () => {
  const random = randomBits(0x95f701n);
  const ftoiNode = (fields: Fields = {}) =>
    node(BitOperations.FloatToInt, { targetBits: 32, ...fields });
  const at = (pattern: bigint, bits = 32) => ({ 'input-a': v(pattern, bits) });
  const signed = (value: bigint, bits = 32) => int(value, bits);
  const unsigned = (value: bigint, bits = 32) => v(value, bits);

  it('the core’s answer in every format and target width, signed and unsigned', () => {
    for (const name of FORMAT_NAMES) {
      const format = FLOAT_FORMATS[name];
      for (const targetBits of [8, 16, 32, 64, 128, 256, 512, 1024] as const) {
        for (let i = 0; i < 8; i++) {
          const isSigned = i % 2 === 0;
          const a = random(format.bits);
          const expected = ftoi(a, format, targetBits, isSigned);
          const n = ftoiNode({ format: name, targetBits, unsigned: !isSigned || undefined });
          expect(output(n, at(a, format.bits))).toEqual(
            v(expected.pattern, targetBits, undefined, isSigned)
          );
          expect(raisedMarks(n, at(a, format.bits))).toBe(coreMarks(expected));
        }
      }
    }
  });

  it('the plan’s rows: NaN, ±∞, 2^31, −0.5, −1.0 unsigned, ±0, −3.7', () => {
    expect(output(ftoiNode(), at(QUIET_NAN))).toEqual(signed(0n));
    expect(raisedMarks(ftoiNode(), at(QUIET_NAN))).toBe('NV');
    expect(output(ftoiNode(), at(POSITIVE_INFINITY))).toEqual(signed(2n ** 31n - 1n));
    expect(raisedMarks(ftoiNode(), at(POSITIVE_INFINITY))).toBe('NV');
    expect(output(ftoiNode(), at(NEGATIVE_INFINITY))).toEqual(signed(-(2n ** 31n)));
    expect(output(ftoiNode({ unsigned: true }), at(POSITIVE_INFINITY))).toEqual(
      unsigned(2n ** 32n - 1n)
    );
    expect(output(ftoiNode({ unsigned: true }), at(NEGATIVE_INFINITY))).toEqual(unsigned(0n));
    expect(output(ftoiNode(), at(TWO_TO_31))).toEqual(signed(2n ** 31n - 1n));
    expect(raisedMarks(ftoiNode(), at(TWO_TO_31))).toBe('NV');
    // −0.5 truncates to 0, in range for both: NX
    expect(output(ftoiNode(), at(MINUS_HALF))).toEqual(signed(0n));
    expect(raisedMarks(ftoiNode(), at(MINUS_HALF))).toBe('NX');
    expect(output(ftoiNode({ unsigned: true }), at(MINUS_HALF))).toEqual(unsigned(0n));
    expect(raisedMarks(ftoiNode({ unsigned: true }), at(MINUS_HALF))).toBe('NX');
    // −1.0 is out of an unsigned range: 0 with NV
    expect(output(ftoiNode({ unsigned: true }), at(MINUS_ONE))).toEqual(unsigned(0n));
    expect(raisedMarks(ftoiNode({ unsigned: true }), at(MINUS_ONE))).toBe('NV');
    expect(output(ftoiNode(), at(MINUS_ZERO))).toEqual(signed(0n));
    expect(raisedMarks(ftoiNode(), at(MINUS_ZERO))).toBe('');
    expect(output(ftoiNode(), at(MINUS_3_7))).toEqual(signed(-3n));
    expect(raisedMarks(ftoiNode(), at(MINUS_3_7))).toBe('NX');
  });

  it('the result is an integer of targetBits: signed unless "Unsigned result", never tagged', () => {
    for (const targetBits of [8, 64, 1024] as const) {
      const result = output(ftoiNode({ targetBits }), at(ONE));
      expect(result).toEqual({ value: 1n, bits: targetBits, signed: true });
      expect(output(ftoiNode({ targetBits, unsigned: true }), at(ONE))).toEqual({
        value: 1n,
        bits: targetBits,
        signed: false,
      });
    }
  });

  it('a binary256 near 2^262143 into 1024 bits: clamped from its exponent, under a generous bound', () => {
    const big = maxFiniteMagnitude(binary256);
    const values = { 'input-a': v(big, 256) };
    const n = ftoiNode({ targetBits: 1024 });
    expect(output(n, values)).toEqual(signed(2n ** 1023n - 1n, 1024));
    expect(raisedMarks(n, values)).toBe('NV');
    expect(output(n, { 'input-a': v(big | signBit(binary256), 256) })).toEqual(
      signed(-(2n ** 1023n), 1024)
    );
    // 500 conversions through the node: a shift by the exponent would cost a few microseconds and
    // 32 KiB each; deciding from the exponent costs well under that
    const start = performance.now();
    for (let i = 0; i < 500; i++) output(n, values);
    expect(performance.now() - start).toBeLessThan(250);
  });

  it('no targetBits, or one that is not a stored width: no value, nothing red', () => {
    for (const targetBits of [undefined, 12 as never]) {
      const n = node(BitOperations.FloatToInt, { targetBits });
      expect(output(n, at(ONE))).toBeNull();
      expect(invalidPorts(n, at(ONE))).toEqual([]);
      expect(targetWidthControlFor(n, new Map())).toEqual({ target: null, aBits: null });
    }
  });

  it('A is a float operand: on Auto its width picks the format, and a wrong width is red', () => {
    expect(output(ftoiNode(), { 'input-a': v(0x3ff8000000000000n, 64) })).toEqual(signed(1n));
    expect(output(ftoiNode({ format: 'binary32' }), { 'input-a': v(ONE, 64) })).toBeNull();
    expect(invalidPorts(ftoiNode({ format: 'binary32' }), { 'input-a': v(ONE, 64) })).toEqual([
      'input-a',
    ]);
  });

  it('the target-width picker is TRUNC’s, marking A’s width', () => {
    expect(hasTargetWidthPicker(BitOperations.FloatToInt)).toBe(true);
    expect(
      targetWidthControlFor(ftoiNode({ targetBits: 64 }), new Map([['input-a', v(ONE, 32)]]))
    ).toEqual({ target: 64, aBits: 32 });
  });
});

// ---------------------------------------------------------------------------
// FCVT
// ---------------------------------------------------------------------------

describe('FCVT (FLOAT_OPERATION.md, "Conversions")', () => {
  const random = randomBits(0x95fc7n);
  const fcvtNode = (fields: Fields = {}) =>
    node(BitOperations.FloatConvert, { targetFormat: 'binary64', ...fields });

  it('the core’s answer for every pair of formats and every mode, tagged with the target', () => {
    for (const from of FORMAT_NAMES) {
      for (const to of FORMAT_NAMES) {
        for (const rounding of ROUNDING_MODES) {
          for (let i = 0; i < 4; i++) {
            const a = random(FLOAT_FORMATS[from].bits);
            const expected = fcvt(a, FLOAT_FORMATS[from], FLOAT_FORMATS[to], rounding);
            const n = fcvtNode({ format: from, targetFormat: to, rounding });
            const values = { 'input-a': v(a, FLOAT_FORMATS[from].bits) };
            expect(output(n, values)).toEqual(v(expected.pattern, FLOAT_FORMATS[to].bits, to));
            expect(raisedMarks(n, values)).toBe(coreMarks(expected));
          }
        }
      }
    }
  });

  it('binary32 0.1 widens to binary64 exactly, and the body reads 0.10000000149011612 ≈', () => {
    const result = output(fcvtNode(), { 'input-a': v(POINT_1, 32) });
    expect(result).toEqual(v(0x3fb99999a0000000n, 64, 'binary64'));
    expect(raisedMarks(fcvtNode(), { 'input-a': v(POINT_1, 32) })).toBe('');
    expect(floatText(0x3fb99999a0000000n, binary64)).toMatchObject({
      text: '0.10000000149011612',
      exact: false,
    });
  });

  it('the plan’s narrowing rows: 0.1 into binary32, 70000 and 1e-8 into binary16', () => {
    const point1 = { 'input-a': v(0x3fb999999999999an, 64) };
    expect(output(fcvtNode({ targetFormat: 'binary32' }), point1)).toEqual(
      v(POINT_1, 32, 'binary32')
    );
    expect(raisedMarks(fcvtNode({ targetFormat: 'binary32' }), point1)).toBe('NX');
    const big = { 'input-a': v(0x4788b800n, 32) }; // 70000
    expect(output(fcvtNode({ targetFormat: 'binary16' }), big)).toEqual(v(0x7c00n, 16, 'binary16'));
    expect(raisedMarks(fcvtNode({ targetFormat: 'binary16' }), big)).toBe('OF NX');
    const tiny = { 'input-a': v(0x322bcc77n, 32) }; // 1e-8
    expect(raisedMarks(fcvtNode({ targetFormat: 'binary16' }), tiny)).toBe('UF NX');
  });

  it('NaNs: a signaling one quiets with NV and keeps its payload’s top bits; to E4M3 the sign is kept', () => {
    // binary64 sNaN with payload bits at the top of the fraction: 0x7ff4000000000001
    const snan = { 'input-a': v(0x7ff4000000000001n, 64) };
    expect(output(fcvtNode({ targetFormat: 'binary32' }), snan)).toEqual(
      v(0x7fe00000n, 32, 'binary32')
    );
    expect(raisedMarks(fcvtNode({ targetFormat: 'binary32' }), snan)).toBe('NV');
    expect(output(fcvtNode({ targetFormat: 'e4m3' }), { 'input-a': v(0xffc00000n, 32) })).toEqual(
      v(0xffn, 8, 'e4m3')
    );
  });

  it('±∞ into E4M3 is its NaN of that sign in every mode, with no flag', () => {
    for (const rounding of ROUNDING_MODES) {
      for (const [infinity, nan] of [
        [POSITIVE_INFINITY, 0x7fn],
        [NEGATIVE_INFINITY, 0xffn],
      ]) {
        const n = fcvtNode({ targetFormat: 'e4m3', rounding });
        expect(output(n, { 'input-a': v(infinity, 32) })).toEqual(v(nan, 8, 'e4m3'));
        expect(raisedMarks(n, { 'input-a': v(infinity, 32) })).toBe('');
      }
    }
  });

  it('format equal to the target passes the value through, quieting a signaling NaN', () => {
    expect(output(fcvtNode({ targetFormat: 'binary32' }), { 'input-a': v(ONE, 32) })).toEqual(
      v(ONE, 32, 'binary32')
    );
    expect(
      output(fcvtNode({ targetFormat: 'binary32' }), { 'input-a': v(SIGNALING_NAN, 32) })
    ).toEqual(v(SIGNALING_NAN | 0x00400000n, 32, 'binary32'));
  });

  it('the result’s tag is the target, so bfloat16 → binary16 needs no reinterpretation downstream', () => {
    const bf = output(fcvtNode({ targetFormat: 'bfloat16' }), { 'input-a': v(ONE, 32) });
    expect(bf).toEqual(v(0x3f80n, 16, 'bfloat16'));
    expect(output(fcvtNode({ targetFormat: 'binary16' }), { 'input-a': bf })).toEqual(
      v(0x3c00n, 16, 'binary16')
    );
  });

  it('no targetFormat: no value, nothing red, nothing guessed', () => {
    const n = node(BitOperations.FloatConvert);
    expect(output(n, { 'input-a': v(ONE, 32) })).toBeNull();
    expect(invalidPorts(n, { 'input-a': v(ONE, 32) })).toEqual([]);
    expect(
      computeEntries(node(BitOperations.FloatConvert, { flags: ['inexact'] }), {
        'input-a': v(ONE, 32),
      }).get('inexact')
    ).toBeNull();
  });

  it('A must match the source format: a wrong width or tag is red', () => {
    const n = fcvtNode({ format: 'binary16' });
    expect(invalidPorts(n, { 'input-a': v(ONE, 32) })).toEqual(['input-a']);
    expect(invalidPorts(n, { 'input-a': v(0x3f80n, 16, 'bfloat16') })).toEqual(['input-a']);
    expect(output(n, { 'input-a': v(0x3f80n, 16, 'bfloat16') })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Ports, rows, create() and copy text
// ---------------------------------------------------------------------------

describe('ports and rows of the seven (FLOAT_OPERATION.md, "Ports", "Flags", "The node body")', () => {
  const T3 = [...FLOAT_COMPARE_OPERATIONS, ...FLOAT_CONVERSION_OPERATIONS];
  const ports = (operation: BitOperation) => operationModel.ports(node(operation));

  it('the compares keep letters, the conversions read A', () => {
    for (const operation of FLOAT_COMPARE_OPERATIONS) {
      expect(
        ports(operation)
          .filter(port => port.type === 'receiver')
          .map(port => [port.id, port.label, port.y])
      ).toEqual([
        ['input-a', 'A', 0.35],
        ['input-b', 'B', 0.65],
      ]);
    }
    for (const operation of FLOAT_CONVERSION_OPERATIONS) {
      expect(
        ports(operation)
          .filter(port => port.type === 'receiver')
          .map(port => [port.id, port.label, port.y])
      ).toEqual([['input-a', 'A', 0.5]]);
    }
  });

  it('the tooltips of "Tooltips, per operation"', () => {
    const tooltips = (operation: BitOperation) =>
      Object.fromEntries(ports(operation).map(port => [port.id, port.description?.key]));
    for (const operation of FLOAT_COMPARE_OPERATIONS) {
      expect(tooltips(operation)).toEqual({
        'input-a': 'tools.words.nodes.operationPort.leftValue',
        'input-b': 'tools.words.nodes.operationPort.rightValue',
        output: 'tools.words.nodes.operationPort.oneOrZero',
      });
    }
    expect(tooltips(BitOperations.IntToFloat)).toEqual({
      'input-a': 'tools.words.nodes.operationPort.integerToConvert',
      output: 'tools.words.nodes.operationPort.floatOfInteger',
    });
    expect(tooltips(BitOperations.FloatToInt)).toEqual({
      'input-a': 'tools.words.nodes.operationPort.valueToConvert',
      output: 'tools.words.nodes.operationPort.truncatedInteger',
    });
    expect(tooltips(BitOperations.FloatConvert)).toEqual({
      'input-a': 'tools.words.nodes.operationPort.valueToConvert',
      output: 'tools.words.nodes.operationPort.inTargetFormat',
    });
  });

  it('the flag rows each one shows, in NV DZ OF UF NX order, and the rounding row on ITOF and FCVT only', () => {
    const rows = (operation: BitOperation) =>
      raisableFlags(operation).map(flag => operationFlagMark(flag, operation));
    for (const operation of FLOAT_COMPARE_OPERATIONS) {
      expect(rows(operation)).toEqual(['NV']);
      expect(hasRoundingRow(operation)).toBe(false);
    }
    expect(rows(BitOperations.IntToFloat)).toEqual(['OF', 'NX']);
    expect(rows(BitOperations.FloatToInt)).toEqual(['NV', 'NX']);
    expect(rows(BitOperations.FloatConvert)).toEqual(['NV', 'OF', 'UF', 'NX']);
    expect(hasRoundingRow(BitOperations.IntToFloat)).toBe(true);
    expect(hasRoundingRow(BitOperations.FloatToInt)).toBe(false);
    expect(hasRoundingRow(BitOperations.FloatConvert)).toBe(true);
  });

  it('a ticked flag is an anchored port with no Wrap switch; one it can’t raise is not', () => {
    const n = node(BitOperations.FloatToInt, {
      targetBits: 32,
      flags: ['invalid', 'overflow', 'inexact'],
    });
    expect(flagsFor(n)).toEqual(['invalid', 'inexact']);
    const flagPorts = operationModel.ports(n).filter(port => port.positionMode === 'anchor');
    expect(flagPorts.map(port => [port.id, port.anchorId])).toEqual([
      ['invalid', 'flag-invalid'],
      ['inexact', 'flag-inexact'],
    ]);
  });

  it('every float result’s sign: compares and flags 1-bit unsigned, FTOI signed by default', () => {
    const one = { 'input-a': v(ONE, 32), 'input-b': v(ONE, 32) };
    for (const operation of FLOAT_COMPARE_OPERATIONS) {
      const entries = computeEntries(node(operation, { flags: ['invalid'] }), one);
      expect(entries.get('output')).toMatchObject({ bits: 1, signed: false });
      expect(entries.get('output')?.float).toBeUndefined();
      expect(entries.get('invalid')).toEqual({ value: 0n, bits: 1, signed: false });
    }
    expect(output(node(BitOperations.IntToFloat), one)).toMatchObject({ signed: false });
    expect(
      output(node(BitOperations.FloatConvert, { targetFormat: 'binary16' }), one)
    ).toMatchObject({ signed: false, float: 'binary16' });
    expect(output(node(BitOperations.FloatToInt, { targetBits: 32 }), one)).toEqual(int(1n, 32));
  });

  it('all seventeen are float operations with the format control', () => {
    expect(FLOAT_OPERATIONS).toHaveLength(17);
    for (const operation of T3) {
      expect(isFloatOperation(operation)).toBe(true);
      expect(floatFormatControlFor(node(operation), undefined)).not.toBeNull();
    }
  });
});

describe('create() and copy text of the seven', () => {
  it('FTOI starts at 32 bits, FCVT at binary64; the others store nothing but the operation', () => {
    for (const operation of [...FLOAT_COMPARE_OPERATIONS, ...FLOAT_CONVERSION_OPERATIONS]) {
      const created = operationModel.create({ x: 1, y: 2 }, { operation });
      const { id: _id, ...rest } = created;
      const extra =
        operation === BitOperations.FloatToInt
          ? { targetBits: 32 }
          : operation === BitOperations.FloatConvert
            ? { targetFormat: 'binary64' }
            : {};
      expect(rest).toEqual({ type: 'operation', x: 1, y: 2, operation, ...extra });
    }
    expect(createTargetBits(BitOperations.FloatToInt)).toBe(32);
  });

  it('FTOI copies its integer, with its sign; the compares copy 1 or 0; each ticked flag a line', () => {
    const ftoiNode = node(BitOperations.FloatToInt, { targetBits: 32, flags: ['inexact'] });
    const values = { 'input-a': v(MINUS_3_7, 32) };
    const entries = computeEntries(ftoiNode, values);
    expect(operationCopyText(ftoiNode, entries.get('output') ?? null, entries)).toBe(
      'Value: -3\nInexact: 1'
    );
    const unsignedNode = node(BitOperations.FloatToInt, { targetBits: 8, unsigned: true });
    const max = computeEntries(unsignedNode, { 'input-a': v(POSITIVE_INFINITY, 32) });
    expect(operationCopyText(unsignedNode, max.get('output') ?? null, max)).toBe('Value: 255');

    const flt = node(BitOperations.FloatLessThan, { flags: ['invalid'] });
    const nan = computeEntries(flt, { 'input-a': v(QUIET_NAN, 32), 'input-b': v(ONE, 32) });
    expect(operationCopyText(flt, nan.get('output') ?? null, nan)).toBe('Value: 0\nInvalid: 1');
    const funord = node(BitOperations.FloatUnordered);
    const un = computeEntries(funord, { 'input-a': v(QUIET_NAN, 32), 'input-b': v(ONE, 32) });
    expect(operationCopyText(funord, un.get('output') ?? null, un)).toBe('Value: 1');
  });

  it('ITOF and FCVT copy the float text, without the ≈', () => {
    const fcvtNode = node(BitOperations.FloatConvert, { targetFormat: 'binary64' });
    const entries = computeEntries(fcvtNode, { 'input-a': v(POINT_1, 32) });
    expect(operationCopyText(fcvtNode, entries.get('output') ?? null, entries)).toBe(
      'Value: 0.10000000149011612'
    );
    const itofNode = node(BitOperations.IntToFloat, { format: 'e4m3', flags: ['overflow'] });
    const big = computeEntries(itofNode, { 'input-a': int(1000n, 16) });
    expect(operationCopyText(itofNode, big.get('output') ?? null, big)).toBe(
      'Value: NaN\nOverflow: 1'
    );
  });
});
