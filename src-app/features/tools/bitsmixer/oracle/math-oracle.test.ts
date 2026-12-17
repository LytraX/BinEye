/**
 * @jest-environment node
 */
/**
 * The Math ops' oracle (bitsmixer-lists.md 5.2: "the calculator is the oracle"). The vectors use
 * Words' calculation code for shared operations. BitsMixer's integer MIN and MAX select the
 * operand by exact value and keep its reading.
 *
 *   npx jest src-app/features/tools/bitsmixer/oracle              # checks the vectors files
 *   BM_WRITE_VECTORS=1 npx jest src-app/features/tools/bitsmixer/oracle   # writes them
 *
 * BitsMixer's number value maps to Words' ComputedValue one to one: an integer's pattern, width
 * and reading (byte 1, `signed`); a float is a binary64 pattern tagged binary64. The calculator's
 * settings BitsMixer's ops use: Wrap at the input width (the integers), binary64 and rounding to
 * nearest, ties to even (the floats). An integer meeting a float goes through Words' ITOF first,
 * then the float operation (bitsmixer-lists.md 8.5).
 *
 * What Words has no operation for is made by rule in scripts/bitsmixer/math-rules-oracle.py
 * (Python's fractions): an integer and a float compared exactly, a float into MOD or a bit
 * operation refused, a float given to ITOF and an integer to FTOI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BitOperations } from '@shared/domain/blocks';
import type { BitIntResolution } from '@shared/domain/blocks';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import type { ComputedValue } from '@/words/features/calculator/hooks/use-node-values';
import {
  absolute,
  add,
  bitTest,
  bitwiseNot,
  changeWidth,
  compare,
  divide,
  highestBit,
  leadingZeros,
  logicGate,
  mod,
  mul,
  negate,
  parity,
  popcount,
  reinterpret,
  rotateOutcome,
  shiftOutcome,
  sub,
  trailingZeros,
} from '@/words/features/calculator/node-types/operation/operations';
import { floatOutcome } from '@/words/features/calculator/node-types/operation/float-operations';

type Value = NonNullable<ComputedValue>;
interface Case {
  name: string;
  params: Record<string, string | number | boolean>;
  in: Record<string, { hex: string } | { list: { type: string; items: { hex: string }[] } }>;
  out?: Record<string, { hex: string } | { list: { type: string; items: { hex: string }[] } }>;
  error?: string;
}

const REPO = path.resolve(__dirname, '../../../../..');
const OPS = path.join(REPO, 'src-shared/ops/math');
const LIST_OPS = path.join(REPO, 'src-shared/ops/list');
const WRITE = process.env.BM_WRITE_VECTORS === '1';
const SETTING = { format: FLOAT_FORMATS.binary64, rounding: 'nearest-even' as const };
const WIDTHS = [8, 16, 32, 64, 128, 256, 512, 1024] as const;
const SMALL = new Set([8, 16, 32, 64]);

// ---- number values ------------------------------------------------------------------------------

function hexBytes(bytes: number[]): string {
  return bytes.map(b => b.toString(16).padStart(2, '0')).join('');
}

function le(pattern: bigint, n: number): number[] {
  const out: number[] = [];
  let p = pattern;
  for (let i = 0; i < n; i++) {
    out.push(Number(p & 0xffn));
    p >>= 8n;
  }
  return out;
}

/** A BitsMixer number value of a Words value: an integer, or a binary64 pattern */
function valueHex(v: Value, chosen = true): string {
  if (v.float === 'binary64') return hexBytes([1, 1, 64, 0, ...le(v.value, 8)]);
  if (v.float) throw new Error('only binary64');
  return hexBytes([
    0,
    Number(v.signed) | (chosen ? 2 : 0),
    v.bits & 0xff,
    v.bits >> 8,
    ...le(v.value, v.bits / 8),
  ]);
}

function int(exact: bigint, bits: number, signed: boolean): Value {
  return { value: BigInt.asUintN(bits, exact), bits: bits as BitIntResolution, signed };
}

const exact = (a: Value) => (a.signed ? BigInt.asIntN(a.bits, a.value) : a.value);

function selectInteger<T extends Value>(op: 'min' | 'max', a: T, b: T): T {
  const x = exact(a),
    y = exact(b);
  return (op === 'min' ? x <= y : x >= y) ? a : b;
}

function flt(bits: bigint): Value {
  return { value: bits, bits: 64, signed: false, float: 'binary64' };
}

function f64(d: number): Value {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, d, true);
  return flt(b.getBigUint64(0, true));
}

function boolHex(b: boolean): string {
  return b ? '01' : '00';
}

function describe_(v: Value): string {
  if (v.float) return `f64 0x${v.value.toString(16)}`;
  const n = v.signed && v.value >> BigInt(v.bits - 1) ? v.value - (1n << BigInt(v.bits)) : v.value;
  return `${v.signed ? 's' : 'u'}${v.bits} ${n}`;
}

// ---- the operands ---------------------------------------------------------------------------------

/** A deterministic spread of a width's values, unsigned or signed */
function ints(bits: number, signed: boolean): Value[] {
  const w = BigInt(bits);
  const max = signed ? (1n << (w - 1n)) - 1n : (1n << w) - 1n;
  const min = signed ? -(1n << (w - 1n)) : 0n;
  // An odd pattern across the width: 0x5A repeated, then cut
  let mid = 0n;
  for (let k = 0n; k < w; k += 8n) mid |= 0x5an << k;
  mid = BigInt.asUintN(bits - 1, mid);
  const vals = SMALL.has(bits)
    ? signed
      ? [0n, 1n, -1n, min, max, -mid]
      : [0n, 1n, mid, 1n << (w - 1n), max - 1n, max]
    : signed
      ? [1n, -1n, min, max]
      : [0n, 1n, 1n << (w - 1n), max];
  return vals.map(v => int(v, bits, signed));
}

const ALL_INTS: Value[] = WIDTHS.flatMap(w => [...ints(w, false), ...ints(w, true)]);

const FLOATS: Value[] = [
  0,
  -0,
  1,
  -1,
  0.1,
  1.5,
  -2.5,
  3,
  1 / 3,
  1.0000000000000002,
  1.1102230246251565e-16,
  1e308,
  -1e308,
  5e-324,
  2.2250738585072014e-308,
  9007199254740992,
  Infinity,
  -Infinity,
]
  .map(f64)
  .concat([
    flt(0x7ff8000000000000n), // the canonical quiet NaN
    flt(0xfff8000000000123n), // a negative quiet NaN with a payload
    flt(0x7ff0000000000001n), // a signaling NaN
  ]);

const FEW_FLOATS = [0.5, -0, Infinity, 1e308, 9007199254740992]
  .map(f64)
  .concat([flt(0x7ff8000000000000n)]);
const MIXED_INTS = [
  int(5n, 8, false),
  int(-3n, 8, true),
  int((1n << 53n) + 1n, 64, false),
  int((1n << 64n) - 1n, 64, false),
  int((1n << 1024n) - 1n, 1024, false),
];

/** The pairs of a binary integer op: same width, every reading; and a few mixed widths */
function intPairs(): [Value, Value][] {
  const out: [Value, Value][] = [];
  for (const w of WIDTHS) {
    for (const sa of [false, true]) {
      for (const sb of [false, true]) {
        // The wide widths: the same reading on both sides, three values each
        if (!SMALL.has(w) && sa !== sb) continue;
        const take = (v: Value[]) => (SMALL.has(w) ? v : v.slice(1));
        for (const a of take(ints(w, sa))) for (const b of take(ints(w, sb))) out.push([a, b]);
      }
    }
  }
  const mixed: [number, number][] = [
    [8, 16],
    [16, 8],
    [32, 64],
    [8, 1024],
    [1024, 64],
  ];
  for (const [wa, wb] of mixed) {
    for (const a of ints(wa, true).slice(0, 4)) {
      for (const b of ints(wb, false).slice(0, 4)) {
        out.push([a, b]);
        out.push([b, a]);
      }
    }
  }
  return out;
}

// ---- Words' operations as BitsMixer's --------------------------------------------------------------

const itof = (v: Value): Value =>
  v.float ? v : (floatOutcome(BitOperations.IntToFloat, [v], SETTING).value as Value);

function floatBinary(op: (typeof BitOperations)[keyof typeof BitOperations], a: Value, b: Value) {
  return floatOutcome(op as never, [itof(a), itof(b)], SETTING).value as Value;
}

function arithmetic(op: string, a: Value, b: Value): Value | null {
  if (!a.float && !b.float) {
    if (op === 'min' || op === 'max') return selectInteger(op, a, b);
    const r =
      op === 'add'
        ? add(a, b, true)
        : op === 'sub'
          ? sub(a, b, true)
          : op === 'mul'
            ? mul(a, b, true)
            : op === 'div'
              ? divide(a, b, true)
              : mod(a, b);
    return r.value;
  }
  const fop = {
    add: BitOperations.FloatAdd,
    sub: BitOperations.FloatSub,
    mul: BitOperations.FloatMul,
    div: BitOperations.FloatDiv,
    min: BitOperations.FloatMin,
    max: BitOperations.FloatMax,
  }[op as 'add'];
  return floatBinary(fop, a, b);
}

function floatCompare(op: string, a: Value, b: Value): boolean {
  const pred = (o: string, x: Value, y: Value) =>
    (
      floatOutcome(
        (o === 'eq'
          ? BitOperations.FloatEquals
          : o === 'lt'
            ? BitOperations.FloatLessThan
            : BitOperations.FloatLessOrEqual) as never,
        [x, y],
        SETTING
      ).value as Value
    ).value === 1n;
  switch (op) {
    case 'eq':
      return pred('eq', a, b);
    case 'ne':
      return !pred('eq', a, b);
    case 'lt':
      return pred('lt', a, b);
    case 'le':
      return pred('le', a, b);
    case 'gt':
      return pred('lt', b, a);
    default:
      return pred('le', b, a);
  }
}

function intCompare(op: string, a: Value, b: Value): boolean {
  const c = (o: Parameters<typeof compare>[0], x: Value, y: Value) =>
    (compare(o, x, y) as Value).value === 1n;
  switch (op) {
    case 'eq':
      return c(BitOperations.Equals, a, b);
    case 'ne':
      return c(BitOperations.NotEquals, a, b);
    case 'lt':
      return c(BitOperations.LessThan, a, b);
    case 'le':
      return c(BitOperations.LessOrEqual, a, b);
    case 'gt':
      return c(BitOperations.LessThan, b, a);
    default:
      return c(BitOperations.LessOrEqual, b, a);
  }
}

// ---- the vectors, op by op ---------------------------------------------------------------------------

const files: Record<string, Case[]> = {};
const counts: Record<string, Record<string, number>> = {};

function push(folder: string, id: string, c: Case, width: string) {
  (files[folder] ??= []).push(c);
  const per = (counts[id] ??= {});
  per[width] = (per[width] ?? 0) + 1;
}

function widthKey(...vs: Value[]): string {
  return vs.map(v => (v.float ? 'f64' : `${v.bits}`)).join('×');
}

function arithmeticCases() {
  const ID = 'math.arithmetic.two';
  const ops = ['add', 'sub', 'mul', 'div', 'mod', 'min', 'max'];
  const pairs = intPairs();
  for (const op of ops) {
    for (const [a, b] of pairs) {
      const r = arithmetic(op, a, b);
      const c: Case = {
        name: `${op} ${describe_(a)}, ${describe_(b)}`,
        params: { operation: op },
        in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
      };
      if (r === null) c.error = `${ID}.errors.divideByZero`;
      else c.out = { out: { hex: valueHex(r) } };
      push('arithmetic', ID, c, widthKey(a, b));
    }
    if (op === 'mod') continue;
    for (const a of FLOATS) {
      for (const b of FLOATS) {
        const r = arithmetic(op, a, b) as Value;
        push(
          'arithmetic',
          ID,
          {
            name: `${op} ${describe_(a)}, ${describe_(b)}`,
            params: { operation: op },
            in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
            out: { out: { hex: valueHex(r) } },
          },
          'f64×f64'
        );
      }
    }
    // An integer meeting a float: Words' ITOF, then the float operation
    for (const i of MIXED_INTS) {
      for (const f of FEW_FLOATS) {
        for (const [a, b] of [
          [i, f],
          [f, i],
        ] as [Value, Value][]) {
          const r = arithmetic(op, a, b) as Value;
          push(
            'arithmetic',
            ID,
            {
              name: `${op} ${describe_(a)}, ${describe_(b)}`,
              params: { operation: op },
              in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
              out: { out: { hex: valueHex(r) } },
            },
            'int×f64'
          );
        }
      }
    }
  }
}

function arithmeticOneCases() {
  const ID = 'math.arithmetic.one';
  for (const op of ['negate', 'absolute', 'sqrt']) {
    for (const a of [...ALL_INTS, ...FLOATS]) {
      let r: Value;
      if (op === 'sqrt')
        r = floatOutcome(BitOperations.FloatSqrt, [itof(a)], SETTING).value as Value;
      else if (a.float)
        r = floatOutcome(
          op === 'negate' ? BitOperations.FloatNegate : BitOperations.FloatAbsolute,
          [a],
          SETTING
        ).value as Value;
      else r = (op === 'negate' ? negate(a, true) : absolute(a, true)).value as Value;
      push(
        'arithmetic-one',
        ID,
        {
          name: `${op} ${describe_(a)}`,
          params: { operation: op },
          in: { a: { hex: valueHex(a) } },
          out: { out: { hex: valueHex(r) } },
        },
        widthKey(a)
      );
    }
  }
}

function fmaCases() {
  const ID = 'math.arithmetic.fma';
  const vs = [0, -0, 1, -1, 0.1, 3, 1 / 3, 1e308, Infinity]
    .map(f64)
    .concat([flt(0xfff8000000000123n), flt(0x7ff0000000000001n), int(7n, 8, false)]);
  for (const a of vs) {
    for (const b of vs) {
      for (const c of vs) {
        const r = floatOutcome(BitOperations.FloatFma, [itof(a), itof(b), itof(c)], SETTING)
          .value as Value;
        push(
          'fma',
          ID,
          {
            name: `fma ${describe_(a)}, ${describe_(b)}, ${describe_(c)}`,
            params: {},
            in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) }, c: { hex: valueHex(c) } },
            out: { out: { hex: valueHex(r) } },
          },
          widthKey(a, b, c)
        );
      }
    }
  }
}

function bitwiseCases() {
  const ID = 'math.bits.bitwise';
  const gates = {
    and: (x: bigint, y: bigint) => x & y,
    or: (x: bigint, y: bigint) => x | y,
    xor: (x: bigint, y: bigint) => x ^ y,
  };
  for (const [op, fn] of Object.entries(gates)) {
    for (const [a, b] of intPairs()) {
      const r = logicGate(fn, [a, b]) as Value;
      push(
        'bitwise',
        ID,
        {
          name: `${op} ${describe_(a)}, ${describe_(b)}`,
          params: { operation: op },
          in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
          out: { out: { hex: valueHex(r) } },
        },
        widthKey(a, b)
      );
    }
  }
}

function bitsOneCases() {
  const ID = 'math.bits.one';
  const fns: Record<string, (a: Value) => ComputedValue> = {
    not: bitwiseNot,
    popcount,
    leadingZeros,
    trailingZeros,
    highestBit,
  };
  for (const [op, fn] of Object.entries(fns)) {
    for (const a of ALL_INTS) {
      const r = fn(a);
      const c: Case = {
        name: `${op} ${describe_(a)}`,
        params: { operation: op },
        in: { a: { hex: valueHex(a) } },
      };
      if (r === null) c.error = `${ID}.errors.noBitSet`;
      else c.out = { out: { hex: valueHex(r) } };
      push('bits-one', ID, c, widthKey(a));
    }
  }
}

function shiftCases() {
  const ID = 'math.bits.shift';
  const ops = {
    shiftLeft: BitOperations.ShiftLeft,
    shiftRight: BitOperations.ShiftRight,
    shiftRightUnsigned: BitOperations.ShiftRightUnsigned,
    rotateLeft: BitOperations.RotateLeft,
    rotateRight: BitOperations.RotateRight,
  } as const;
  for (const [op, words] of Object.entries(ops)) {
    for (const a of ALL_INTS) {
      for (const amount of [...new Set([0, 1, 3, a.bits - 1, a.bits, a.bits + 1, 1024])].filter(
        n => n <= 1024
      )) {
        const options = { bConnected: false, amount };
        const r = (
          op.startsWith('rotate')
            ? rotateOutcome(words as typeof BitOperations.RotateLeft, a, null, options)
            : shiftOutcome(words as typeof BitOperations.ShiftLeft, a, null, options)
        ).value as Value;
        push(
          'shift',
          ID,
          {
            name: `${op} ${describe_(a)} by ${amount}`,
            params: { operation: op, amount },
            in: { a: { hex: valueHex(a) } },
            out: { out: { hex: valueHex(r) } },
          },
          widthKey(a)
        );
      }
    }
  }
}

function bitTestCases() {
  const ID = 'math.bits.test';
  for (const a of ALL_INTS) {
    for (const bit of [...new Set([0, 1, 7, a.bits - 1, a.bits])].filter(n => n <= 1023)) {
      const r = bitTest(a, null, { bConnected: false, amount: bit }).value;
      const c: Case = {
        name: `bit ${bit} of ${describe_(a)}`,
        params: { operation: 'bit', bit },
        in: { a: { hex: valueHex(a) } },
      };
      if (r === null) c.error = `${ID}.errors.bitPastWidth`;
      else c.out = { out: { hex: boolHex(r.value === 1n) } };
      push('bit-test', ID, c, widthKey(a));
    }
    const p = parity(a) as Value;
    push(
      'bit-test',
      ID,
      {
        name: `parity of ${describe_(a)}`,
        params: { operation: 'parity' },
        in: { a: { hex: valueHex(a) } },
        out: { out: { hex: boolHex(p.value === 1n) } },
      },
      widthKey(a)
    );
  }
}

function compareCases() {
  const ID = 'math.compare.compare';
  for (const op of ['eq', 'ne', 'lt', 'le', 'gt', 'ge']) {
    for (const [a, b] of intPairs()) {
      push(
        'compare',
        ID,
        {
          name: `${op} ${describe_(a)}, ${describe_(b)}`,
          params: { operation: op },
          in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
          out: { out: { hex: boolHex(intCompare(op, a, b)) } },
        },
        widthKey(a, b)
      );
    }
    for (const a of FLOATS) {
      for (const b of FLOATS) {
        push(
          'compare',
          ID,
          {
            name: `${op} ${describe_(a)}, ${describe_(b)}`,
            params: { operation: op },
            in: { a: { hex: valueHex(a) }, b: { hex: valueHex(b) } },
            out: { out: { hex: boolHex(floatCompare(op, a, b)) } },
          },
          'f64×f64'
        );
      }
    }
  }
}

function widthCases() {
  const ID = 'math.width.change';
  const ops = {
    signExtend: BitOperations.SignExtend,
    zeroExtend: BitOperations.ZeroExtend,
    truncate: BitOperations.Truncate,
    resize: BitOperations.Resize,
  } as const;
  for (const a of ALL_INTS) {
    for (const [op, words] of Object.entries(ops)) {
      for (const target of [8, 16, 64, 128, 1024]) {
        const r = changeWidth(words, a, target) as Value;
        push(
          'width',
          ID,
          {
            name: `${op} ${describe_(a)} to ${target}`,
            params: { operation: op, target: `w${target}` },
            in: { a: { hex: valueHex(a) } },
            out: { out: { hex: valueHex(r) } },
          },
          widthKey(a)
        );
      }
    }
    for (const op of ['asSigned', 'asUnsigned']) {
      const r = reinterpret(a, op === 'asSigned') as Value;
      push(
        'width',
        ID,
        {
          name: `${op} ${describe_(a)}`,
          params: { operation: op },
          in: { a: { hex: valueHex(a) } },
          out: { out: { hex: valueHex(r) } },
        },
        widthKey(a)
      );
    }
  }
}

function floatConvertCases() {
  const ID = 'math.float.convert';
  for (const a of ALL_INTS) {
    push(
      'float-convert',
      ID,
      {
        name: `to float ${describe_(a)}`,
        params: { operation: 'toFloat' },
        in: { a: { hex: valueHex(a) } },
        out: { out: { hex: valueHex(itof(a)) } },
      },
      widthKey(a)
    );
  }
  const more = [2.9, -2.9, 255.5, 256, -129, 1e20, -1e20, 4294967295.9].map(f64);
  for (const a of [...FLOATS, ...more]) {
    for (const target of [8, 16, 32, 64, 128, 1024]) {
      for (const isSigned of [true, false]) {
        const r = floatOutcome(BitOperations.FloatToInt, [a], SETTING, {
          bits: target as 8,
          unsigned: !isSigned,
          format: null,
        }).value as Value;
        push(
          'float-convert',
          ID,
          {
            name: `to ${isSigned ? 's' : 'u'}${target} ${describe_(a)}`,
            params: { operation: 'toInteger', target: `w${target}`, isSigned },
            in: { a: { hex: valueHex(a) } },
            out: { out: { hex: valueHex(r) } },
          },
          'f64'
        );
      }
    }
  }
}

/**
 * Reduce's folds (part 4): Sum and Product are ADD and MUL folded from the first item, the kind
 * table at each step (a float from then on); AND, OR and XOR of all are the calculator's gate over
 * every item (logicGate, which takes two or more: a list of one is the rule oracle's)
 */
function reduceCases() {
  const ID = 'list.reduce.numbers';
  const lists: Value[][] = [];
  for (const w of WIDTHS) {
    for (const s of [false, true]) {
      const v = ints(w, s);
      lists.push(v.slice(0, 2), v.slice(0, 4), v, [...v].reverse());
    }
  }
  lists.push(
    [int(200n, 8, false), int(100n, 8, false)],
    [int(5n, 8, false), int(-3n, 8, true), int(70000n, 32, false)],
    [int(1n << 63n, 64, false), int(1n << 63n, 64, false), int(1n, 128, false)],
    [int(20n, 8, false), f64(19.99), f64(19.99), f64(19.99)],
    [f64(19.99), f64(19.99), int(20n, 8, false)],
    [int(3n, 8, false), int(4n, 8, false), f64(0.5), int(1n << 60n, 64, false)],
    [f64(0.1), f64(0.2), f64(0.3)],
    [f64(1e308), f64(1e308), f64(-1e308)],
    [f64(Infinity), f64(-Infinity), f64(1)],
    [f64(1), flt(0xfff8000000000123n), flt(0x7ff0000000000001n)]
  );
  const folds = { sum: add, product: mul } as const;
  const seen = new Set<string>();
  for (const list of lists) {
    const hex = list.map(v => ({ hex: valueHex(v) }));
    const name = list.map(describe_).join(', ');
    if (seen.has(name)) continue;
    seen.add(name);
    for (const [by, fn] of Object.entries(folds)) {
      let acc = list[0];
      for (const v of list.slice(1)) {
        acc =
          !acc.float && !v.float
            ? (fn(acc, v, true).value as Value)
            : floatBinary(by === 'sum' ? BitOperations.FloatAdd : BitOperations.FloatMul, acc, v);
      }
      const c: Case = {
        name: `${by} [${name}]`,
        params: { by },
        in: { in: { list: { type: 'number', items: hex } } },
        out: { out: { hex: valueHex(acc) } },
      };
      push('reduce', ID, c, widthKey(...list));
    }
    if (list.length >= 2 && list.every(v => !v.float)) {
      const gates = {
        and: (x: bigint, y: bigint) => x & y,
        or: (x: bigint, y: bigint) => x | y,
        xor: (x: bigint, y: bigint) => x ^ y,
      };
      for (const [by, fn] of Object.entries(gates)) {
        const r = logicGate(fn, list) as Value;
        push(
          'reduce',
          ID,
          {
            name: `${by} [${name}]`,
            params: { by },
            in: { in: { list: { type: 'number', items: hex } } },
            out: { out: { hex: valueHex(r) } },
          },
          widthKey(...list)
        );
      }
    }
  }
}

const SOURCE =
  "Made for task 133: every expected value is Words' own calculation code's, run under Jest " +
  '(src-app/features/tools/bitsmixer/oracle/math-oracle.test.ts): operations.ts at Wrap and ' +
  'float-operations.ts at binary64, nearest; an integer meeting a float through its ITOF first';

describe("the Math ops' vectors from Words' calculation code", () => {
  arithmeticCases();
  arithmeticOneCases();
  fmaCases();
  bitwiseCases();
  bitsOneCases();
  shiftCases();
  bitTestCases();
  compareCases();
  widthCases();
  floatConvertCases();
  reduceCases();

  it.each(Object.keys(files))('%s/vectors/words.json', folder => {
    const source =
      folder === 'arithmetic'
        ? 'Words arithmetic at Wrap and binary64, nearest, with exact integer MIN and MAX selecting the original operand (math-oracle.test.ts)'
        : SOURCE;
    const doc = { source, made: true, cases: files[folder] };
    const names = new Set<string>();
    for (const c of doc.cases) {
      expect(names.has(c.name)).toBe(false);
      names.add(c.name);
    }
    const file = path.join(folder === 'reduce' ? LIST_OPS : OPS, folder, 'vectors', 'words.json');
    const text = JSON.stringify(doc, null, 2) + '\n';
    if (WRITE) fs.writeFileSync(file, text);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });

  it('counts the vectors per op and width', () => {
    expect(Object.keys(counts).length).toBe(11);
  });
});

type ModelInt = Value & { chosen: boolean; wire?: Value };
const MODEL_SEED = 0x227e80e4;
const MODEL_COUNT = 20_000;

function exactInt(value: bigint): ModelInt {
  const signed = value < 0n;
  const bits = WIDTHS.find(w =>
    signed ? value >= -(1n << BigInt(w - 1)) : value < 1n << BigInt(w)
  );
  if (!bits) throw new Error('engine.errors.integerResultTooWide');
  return { ...int(value, bits, signed), chosen: false };
}

const chosenInt = (a: Value) => ({ ...a, chosen: true });
const modelHex = (a: Value | ModelInt) => ({
  hex: valueHex(a, 'chosen' in a && a.chosen),
});
const inputModelHex = (a: ModelInt) => (a.wire ? { hex: valueHex(a.wire, false) } : modelHex(a));
const gate = {
  and: (a: bigint, b: bigint) => a & b,
  or: (a: bigint, b: bigint) => a | b,
  xor: (a: bigint, b: bigint) => a ^ b,
};
const shifts = {
  shiftLeft: BitOperations.ShiftLeft,
  shiftRight: BitOperations.ShiftRight,
  shiftRightUnsigned: BitOperations.ShiftRightUnsigned,
  rotateLeft: BitOperations.RotateLeft,
  rotateRight: BitOperations.RotateRight,
} as const;
const widths = {
  signExtend: BitOperations.SignExtend,
  zeroExtend: BitOperations.ZeroExtend,
  truncate: BitOperations.Truncate,
  resize: BitOperations.Resize,
} as const;
const unaryBits: Record<string, (a: Value) => ComputedValue> = {
  not: bitwiseNot,
  popcount,
  leadingZeros,
  trailingZeros,
  highestBit,
};

function modelBinary(op: string, a: ModelInt, b: ModelInt): ModelInt {
  if (op === 'min' || op === 'max') return selectInteger(op, a, b);
  const logic = gate[op as keyof typeof gate];
  const width = Math.max(a.bits, b.bits);
  if (logic) {
    if (!a.chosen && !b.chosen) return exactInt(logic(exact(a), exact(b)));
    const pattern = (operand: ModelInt) =>
      operand.chosen ? operand : int(exact(operand), width, false);
    return chosenInt(logicGate(logic, [pattern(a), pattern(b)]) as Value);
  }
  if (a.chosen && b.chosen) {
    const r = arithmetic(op, a, b);
    if (!r) throw new Error('math.arithmetic.two.errors.divideByZero');
    return chosenInt(r);
  }
  const value = exactArithmetic(op, exact(a), exact(b));
  const chosenOperand = a.chosen ? a : b.chosen ? b : null;
  return chosenOperand ? chosenInt(int(value, width, chosenOperand.signed)) : exactInt(value);
}

function exactArithmetic(op: string, x: bigint, y: bigint): bigint {
  if ((op === 'div' || op === 'mod') && y === 0n)
    throw new Error('math.arithmetic.two.errors.divideByZero');
  switch (op) {
    case 'add':
      return x + y;
    case 'sub':
      return x - y;
    case 'mul':
      return x * y;
    case 'div':
      return x / y;
    case 'mod':
      return x % y;
    default:
      throw new Error('Unknown integer arithmetic operation: ' + op);
  }
}

function modelBitTest(operation: string, a: ModelInt, bit: number): boolean {
  if (a.chosen) {
    const r =
      operation === 'parity'
        ? parity(a)
        : bitTest(a, null, { bConnected: false, amount: bit }).value;
    if (!r) throw new Error('math.bits.test.errors.bitPastWidth');
    return r.value === 1n;
  }
  const value = exact(a);
  if (operation === 'bit') return ((value >> BigInt(bit)) & 1n) === 1n;
  if (value < 0n) throw new Error('engine.errors.chooseIntegerWidth');
  return value.toString(2).replace(/0/g, '').length % 2 === 1;
}

function modelBits(op: string, a: ModelInt): ModelInt {
  const noBit = 'math.bits.one.errors.noBitSet';
  if (a.chosen) {
    const r = unaryBits[op](a);
    if (!r) throw new Error(noBit);
    return chosenInt(r);
  }
  const x = exact(a);
  if (op === 'not') return exactInt(~x);
  if (
    op === 'leadingZeros' ||
    (op === 'popcount' && x < 0n) ||
    (op === 'trailingZeros' && x === 0n)
  )
    throw new Error('engine.errors.chooseIntegerWidth');
  if (op === 'popcount') return exactInt(BigInt(x.toString(2).replace(/0/g, '').length));
  if (op === 'trailingZeros') return exactInt(BigInt((x & -x).toString(2).length - 1));
  if (x === 0n) throw new Error(noBit);
  return exactInt(BigInt((x < 0n ? -x : x).toString(2).length - 1));
}

function modelShift(op: keyof typeof shifts, a: ModelInt, amount: number): ModelInt {
  const options = { bConnected: false, amount };
  if (a.chosen) {
    const r =
      op === 'rotateLeft' || op === 'rotateRight'
        ? rotateOutcome(shifts[op], a, null, options)
        : shiftOutcome(shifts[op], a, null, options);
    return chosenInt(r.value as Value);
  }
  const x = exact(a);
  if (op.startsWith('rotate') || (op === 'shiftRightUnsigned' && x < 0n))
    throw new Error('engine.errors.chooseIntegerWidth');
  return exactInt(op === 'shiftLeft' ? x << BigInt(amount) : x >> BigInt(amount));
}

function modelWidth(op: string, a: ModelInt, target: number): ModelInt {
  if (a.chosen) {
    const value =
      op === 'asSigned' || op === 'asUnsigned'
        ? reinterpret(a, op === 'asSigned')
        : changeWidth(widths[op as keyof typeof widths], a, target);
    return chosenInt(value as Value);
  }
  const signed =
    op === 'signExtend' || op === 'asSigned' || (['resize', 'truncate'].includes(op) && a.signed);
  const v = exact(a);
  const converted = chosenInt(int(v, target, signed));
  if (['signExtend', 'zeroExtend', 'resize'].includes(op) && exact(converted) !== v)
    throw new Error('engine.errors.integerWidthRange');
  return converted;
}

// Round the rational once to binary64, keeping the quotient and remainder exact.
function mean(values: bigint[]): Value {
  const sum = values.reduce((a, b) => a + b);
  if (sum === 0n) return f64(0);
  const abs = sum < 0n ? -sum : sum;
  const count = BigInt(values.length);
  let exponent = abs.toString(2).length - count.toString(2).length;
  if (exponent >= 0 ? abs < count << BigInt(exponent) : abs << BigInt(-exponent) < count)
    exponent--;
  const shift = exponent - 52;
  const scaled = shift < 0 ? abs << BigInt(-shift) : abs;
  const unit = shift > 0 ? count << BigInt(shift) : count;
  let q = scaled / unit;
  const twice = 2n * (scaled % unit);
  if (twice > unit || (twice === unit && (q & 1n) !== 0n)) q += 1n;
  return f64((sum < 0n ? -1 : 1) * Number(q) * 2 ** shift);
}

function modelReduce(by: string, list: ModelInt[]): Value {
  if (by === 'min' || by === 'max') return list.reduce((a, b) => selectInteger(by, a, b));
  if (by === 'average') return mean(list.map(exact));
  if (by === 'median') {
    const sorted = list.map(exact).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const mid = Math.floor(sorted.length / 2);
    return mean(sorted.slice(mid - (sorted.length % 2 === 0 ? 1 : 0), mid + 1));
  }
  const operation = by === 'sum' ? 'add' : by === 'product' ? 'mul' : by;
  const [first, ...rest] = list;
  const start =
    gate[operation as keyof typeof gate] && first.chosen
      ? chosenInt(int(first.value, first.bits, false))
      : first;
  return rest.reduce((a, b) => modelBinary(operation, a, b), start);
}

function modelCases() {
  let state = MODEL_SEED;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const pick = <T>(a: readonly T[]): T => a[next() % a.length];
  const randomInt = (): ModelInt => {
    const w = pick(WIDTHS),
      signed = Boolean(next() & 1),
      chosen = Boolean(next() & 1);
    let p = 0n;
    for (let bits = 0; bits < w; bits += 32) p = (p << 32n) | BigInt(next());
    const raw = int(p, w, signed);
    const v = next() % 3 === 0 ? int(BigInt(next() % 513) - 256n, w, signed) : raw;
    if (chosen) return chosenInt(v);
    const adapted = exactInt(exact(v));
    return w > adapted.bits ? { ...adapted, wire: v } : adapted;
  };

  const folders = [
    'arithmetic',
    'arithmetic-one',
    'fma',
    'bitwise',
    'bits-one',
    'shift',
    'bit-test',
    'compare',
    'within',
    'width',
    'float-convert',
    'reduce',
    'logic',
    'logic-not',
    'checks',
  ];
  const result: Record<string, Case[]> = {};
  for (let i = 0; i < MODEL_COUNT; i++) {
    const folder = folders[i % folders.length];
    const a = randomInt(),
      b = randomInt(),
      c = randomInt();
    const A = inputModelHex(a),
      B = inputModelHex(b),
      C = inputModelHex(c);
    const params: Case['params'] = {};
    const test: Case = { name: 'model ' + i, params, in: { a: A } };
    const numberOut = (v: Value) => {
      test.out = { out: modelHex(v) };
    };
    const boolOut = (v: boolean) => {
      test.out = { out: { hex: boolHex(v) } };
    };
    try {
      switch (folder) {
        case 'arithmetic':
        case 'bitwise':
          params.operation = pick(
            folder === 'arithmetic'
              ? ['add', 'sub', 'mul', 'div', 'mod', 'min', 'max']
              : ['and', 'or', 'xor']
          );
          test.in.b = B;
          numberOut(modelBinary(params.operation, a, b));
          break;
        case 'arithmetic-one':
          params.operation = pick(['negate', 'absolute', 'sqrt']);
          if (params.operation === 'sqrt')
            numberOut(floatOutcome(BitOperations.FloatSqrt, [itof(a)], SETTING).value as Value);
          else if (a.chosen)
            numberOut(
              chosenInt((params.operation === 'negate' ? negate : absolute)(a, true).value as Value)
            );
          else
            numberOut(
              exactInt(params.operation === 'negate' || exact(a) < 0n ? -exact(a) : exact(a))
            );
          break;
        case 'fma':
          test.in.b = B;
          test.in.c = C;
          numberOut(
            floatOutcome(BitOperations.FloatFma, [itof(a), itof(b), itof(c)], SETTING)
              .value as Value
          );
          break;
        case 'bits-one':
          params.operation = pick(Object.keys(unaryBits));
          numberOut(modelBits(params.operation, a));
          break;
        case 'shift': {
          const op = pick(Object.keys(shifts) as (keyof typeof shifts)[]);
          params.operation = op;
          params.amount = pick([0, 1, 100, a.bits - 1, a.bits, next() % 1025]);
          numberOut(modelShift(op, a, params.amount));
          break;
        }
        case 'bit-test': {
          params.operation = pick(['parity', 'bit']);
          params.bit = pick([0, a.bits - 1, Math.min(1023, a.bits)]);
          boolOut(modelBitTest(params.operation, a, params.bit));
          break;
        }
        case 'compare':
          params.operation = pick(['eq', 'ne', 'lt', 'le', 'gt', 'ge']);
          test.in.b = B;
          boolOut(intCompare(params.operation, a, b));
          break;
        case 'within': {
          const tolerance = BigInt(next() % 1025);
          params.tolerance = tolerance.toString();
          test.in.b = B;
          const d = exact(a) - exact(b);
          boolOut(d >= -tolerance && d <= tolerance);
          break;
        }
        case 'width': {
          const target = pick(WIDTHS);
          const op = pick([...Object.keys(widths), 'asSigned', 'asUnsigned']);
          params.target = 'w' + target;
          params.operation = op;
          numberOut(modelWidth(op, a, target));
          break;
        }
        case 'float-convert':
          params.operation = pick(['toFloat', 'toInteger']);
          if (params.operation === 'toFloat') numberOut(itof(a));
          else {
            const f = itof(a),
              target = pick(WIDTHS),
              isSigned = Boolean(next() & 1);
            test.in.a = modelHex(f);
            params.target = 'w' + target;
            params.isSigned = isSigned;
            const r = floatOutcome(BitOperations.FloatToInt, [f], SETTING, {
              bits: target,
              unsigned: !isSigned,
              format: null,
            }).value as Value;
            numberOut(chosenInt(r));
          }
          break;
        case 'reduce': {
          const by = pick([
            'sum',
            'product',
            'min',
            'max',
            'average',
            'median',
            'and',
            'or',
            'xor',
          ]);
          const items = [a, b, c, randomInt()].slice(0, 1 + (next() % 4));
          params.by = by;
          test.in = { in: { list: { type: 'number', items: items.map(inputModelHex) } } };
          numberOut(modelReduce(by, items));
          break;
        }
        case 'logic':
        case 'logic-not': {
          const x = Boolean(next() & 1),
            y = Boolean(next() & 1);
          test.in.a = { hex: boolHex(x) };
          if (folder === 'logic-not') boolOut(!x);
          else {
            params.operation = pick(['and', 'or', 'xor']);
            test.in.b = { hex: boolHex(y) };
            boolOut(
              params.operation === 'and' ? x && y : params.operation === 'or' ? x || y : x !== y
            );
          }
          break;
        }
        case 'checks': {
          params.rows = 2;
          params.notChecked = next() % 3;
          const x = Boolean(next() & 1),
            y = Boolean(next() & 1);
          const failures = 2 - Number(x) - Number(y) + params.notChecked;
          test.in = { row1: { hex: boolHex(x) }, row2: { hex: boolHex(y) } };
          test.out = {
            passed: { hex: boolHex(failures === 0) },
            failures: modelHex(exactInt(BigInt(failures))),
          };
          break;
        }
      }
    } catch (e) {
      if (!(e instanceof Error) || !/^(engine|math)\.\w+\./.test(e.message)) throw e;
      test.error = e.message;
    }
    (result[folder] ??= []).push(test);
  }
  return result;
}

it('models 20,000 seeded integer-rule cases for the native and WebAssembly vector runners', () => {
  const cases = modelCases();
  expect(Object.values(cases).flat()).toHaveLength(MODEL_COUNT);
  expect(Object.keys(cases)).toHaveLength(15);
  const output = process.env.BM_INTEGER_MODEL_OPS;
  if (!output) return;
  for (const [folder, vectors] of Object.entries(cases)) {
    const source = path.join(folder === 'reduce' ? LIST_OPS : OPS, folder);
    const op = path.join(output, folder);
    fs.mkdirSync(path.join(op, 'vectors'), { recursive: true });
    fs.copyFileSync(path.join(source, 'op.json'), path.join(op, 'op.json'));
    fs.writeFileSync(
      path.join(op, 'vectors', 'integer-model.json'),
      JSON.stringify({
        source: 'Seeded BigInt and Words model, seed 0x' + MODEL_SEED.toString(16),
        made: true,
        cases: vectors,
      }) + '\n'
    );
  }
});

function exactVectors(): Record<string, Case[]> {
  const cases: Record<string, Case[]> = {};
  const addCase = (
    folder: string,
    name: string,
    params: Case['params'],
    inputs: Case['in'],
    expected: { hex: string } | string
  ) => {
    const test: Case = { name, params, in: inputs };
    if (typeof expected === 'string') test.error = expected;
    else test.out = { out: expected };
    (cases[folder] ??= []).push(test);
  };
  const n = (value: bigint) => modelHex(exactInt(value));
  const u8 = (value: bigint) => modelHex(chosenInt(int(value, 8, false)));
  const two = (a: bigint, b: bigint) => ({ a: n(a), b: n(b) });
  const a = (value: bigint) => ({ a: n(value) });
  for (const [operation, x, y, answer] of [
    ['add', 200n, 100n, 300n],
    ['sub', 10n, 11n, -1n],
    ['mul', 20n, 20n, 400n],
    ['div', -11n, 3n, -3n],
    ['mod', -11n, 3n, -2n],
    ['min', -5n, 300n, -5n],
    ['max', 300n, -5n, 300n],
  ] as const)
    addCase('arithmetic', operation + ' of adapted values', { operation }, two(x, y), n(answer));
  addCase(
    'arithmetic',
    'chosen u8 plus adapted ten',
    { operation: 'add' },
    { a: modelHex(chosenInt(int(250n, 8, false))), b: n(10n) },
    modelHex(chosenInt(int(4n, 8, false)))
  );
  addCase(
    'arithmetic',
    'chosen u8 plus adapted ten stored signed at 64 bits',
    { operation: 'add' },
    {
      a: modelHex(chosenInt(int(250n, 8, false))),
      b: { hex: valueHex(int(10n, 64, true), false) },
    },
    modelHex(chosenInt(int(4n, 8, false)))
  );
  addCase(
    'arithmetic',
    'an adapted wider input participates in the chosen width',
    { operation: 'add' },
    { a: modelHex(chosenInt(int(250n, 8, false))), b: n(65535n) },
    modelHex(chosenInt(int(249n, 16, false)))
  );
  for (const [operation, x, y, answer] of [
    ['add', 200n, -1n, 199n],
    ['sub', 5n, 10n, 251n],
    ['div', 200n, -2n, 156n],
  ] as const)
    addCase(
      'arithmetic',
      operation + ' of chosen u8 and adapted integer',
      { operation },
      { a: u8(x), b: n(y) },
      u8(answer)
    );
  const i8 = (value: bigint) => modelHex(chosenInt(int(value, 8, true)));
  const u16 = (value: bigint) => modelHex(chosenInt(int(value, 16, false)));
  for (const [operation, name, first, second, result] of [
    ['min', 'adapted -1 over u8 200', u8(200n), n(-1n), n(-1n)],
    ['min', 'adapted -3 over u8 5', u8(5n), n(-3n), n(-3n)],
    ['min', 'adapted -1 over u8 zero', u8(0n), n(-1n), n(-1n)],
    ['max', 'u8 200 over adapted -1', u8(200n), n(-1n), u8(200n)],
    ['max', 'adapted 200 over i8 -5', i8(-5n), n(200n), n(200n)],
    ['min', 'i8 -1 over u16 300', i8(-1n), u16(300n), i8(-1n)],
    ['min', 'adapted A on a tie with chosen B', n(5n), u16(5n), n(5n)],
    ['max', 'chosen A on a tie with wider chosen B', i8(5n), u16(5n), i8(5n)],
  ] as const)
    addCase(
      'arithmetic',
      operation + ' keeps ' + name,
      { operation },
      { a: first, b: second },
      result
    );
  const max = (1n << 1024n) - 1n;
  const tooWide = 'engine.errors.integerResultTooWide';
  const needWidth = 'engine.errors.chooseIntegerWidth';
  addCase('arithmetic', 'addition past the maximum', { operation: 'add' }, two(max, 1n), tooWide);
  addCase(
    'arithmetic',
    'multiplication past even the working width',
    { operation: 'mul' },
    two(1n << 1000n, 1n << 1000n),
    tooWide
  );
  addCase(
    'arithmetic',
    'multiplication at the maximum',
    { operation: 'mul' },
    two(max, 1n),
    n(max)
  );
  addCase(
    'arithmetic',
    'unknown integer flag',
    {},
    { a: { hex: '0004080001' }, b: n(1n) },
    'engine.errors.numberInvalid'
  );
  addCase('arithmetic-one', 'negation widens', { operation: 'negate' }, a(255n), n(-255n));
  addCase('arithmetic-one', 'negation needs a sign bit', { operation: 'negate' }, a(max), tooWide);
  addCase(
    'arithmetic-one',
    'absolute value drops the sign',
    { operation: 'absolute' },
    a(-128n),
    n(128n)
  );
  addCase('arithmetic-one', 'square root converts', { operation: 'sqrt' }, a(9n), modelHex(f64(3)));
  addCase('fma', 'converted adapted inputs', {}, { ...two(3n, 4n), c: n(-1n) }, modelHex(f64(11)));
  for (const [operation, answer] of [
    ['and', 256n],
    ['or', -1n],
    ['xor', -257n],
  ] as const)
    addCase(
      'bitwise',
      operation + ' with infinite sign extension',
      { operation },
      two(-1n, 256n),
      n(answer)
    );
  for (const [operation, answer] of [
    ['and', 0x12345678n],
    ['or', 0xffffffffn],
    ['xor', 0xedcba987n],
  ] as const)
    addCase(
      'bitwise',
      operation + ' of chosen u32 and adapted negative one',
      { operation },
      {
        a: modelHex(chosenInt(int(0x12345678n, 32, false))),
        b: n(-1n),
      },
      modelHex(chosenInt(int(answer, 32, false)))
    );
  for (const [operation, value, answer] of [
    ['not', 5n, -6n],
    ['popcount', 257n, 2n],
    ['trailingZeros', -256n, 8n],
    ['highestBit', -256n, 8n],
  ] as const)
    addCase('bits-one', operation + ' of an adapted value', { operation }, a(value), n(answer));
  addCase(
    'bits-one',
    'negative population needs a width',
    { operation: 'popcount' },
    a(-5n),
    needWidth
  );
  for (const value of [-5n, 5n])
    addCase(
      'bits-one',
      'leading zeros need a width for ' + value,
      { operation: 'leadingZeros' },
      a(value),
      needWidth
    );
  addCase(
    'bits-one',
    'trailing zeros of an adapted zero need a width',
    { operation: 'trailingZeros' },
    a(0n),
    needWidth
  );
  addCase(
    'bits-one',
    'trailing zeros of a chosen zero give its width',
    { operation: 'trailingZeros' },
    { a: modelHex(chosenInt(int(0n, 32, false))) },
    modelHex(chosenInt(int(32n, 32, false)))
  );
  for (const [operation, value] of [
    ['rotateLeft', 3n],
    ['rotateRight', -3n],
    ['shiftRightUnsigned', -3n],
  ] as const)
    addCase('shift', operation + ' needs a width', { operation }, a(value), needWidth);
  for (const [operation, value, amount, answer] of [
    ['shiftLeft', 1n, 100, 1n << 100n],
    ['shiftLeft', -1n, 1023, -(1n << 1023n)],
    ['shiftLeft', 0n, 1024, 0n],
    ['shiftRight', -3n, 1, -2n],
    ['shiftRight', -3n, 1024, -1n],
    ['shiftRightUnsigned', 257n, 8, 1n],
  ] as const)
    addCase(
      'shift',
      operation + ' of ' + value + ' by ' + amount,
      { operation, amount },
      a(value),
      n(answer)
    );
  addCase(
    'shift',
    'left shift exceeds 1024 bits',
    { operation: 'shiftLeft', amount: 1024 },
    a(1n),
    tooWide
  );
  addCase('bit-test', 'adapted parity', { operation: 'parity' }, a(7n), { hex: '01' });
  addCase('bit-test', 'adapted bit test', { operation: 'bit', bit: 7 }, a(-3n), { hex: '01' });
  for (const value of [-1n, -2n, -256n])
    addCase(
      'bit-test',
      'parity of adapted ' + value + ' needs a width',
      { operation: 'parity' },
      a(value),
      needWidth
    );
  addCase(
    'bit-test',
    'parity of chosen i8 -2',
    { operation: 'parity' },
    { a: modelHex(chosenInt(int(-2n, 8, true))) },
    { hex: '01' }
  );
  for (const [value, bit, answer] of [
    [5n, 8, '00'],
    [300n, 8, '01'],
    [-1n, 8, '01'],
    [5n, 1023, '00'],
    [-1n, 1023, '01'],
  ] as const)
    addCase(
      'bit-test',
      'bit ' + bit + ' of adapted ' + value,
      { operation: 'bit', bit },
      a(value),
      { hex: answer }
    );
  addCase(
    'bit-test',
    'bit 8 of chosen u8 is refused',
    { operation: 'bit', bit: 8 },
    { a: u8(5n) },
    'math.bits.test.errors.bitPastWidth'
  );
  addCase(
    'compare',
    'adapted and chosen integers compare by value',
    { operation: 'eq' },
    { a: n(-1n), b: modelHex(chosenInt(int(-1n, 16, true))) },
    { hex: '01' }
  );
  addCase('within', 'adapted integers within tolerance', { tolerance: '4' }, two(-5n, -1n), {
    hex: '01',
  });
  for (const [operation, value, target, answer, bits, signed] of [
    ['signExtend', 200n, 16, 200n, 16, true],
    ['zeroExtend', 200n, 16, 200n, 16, false],
    ['truncate', 256n, 8, 0n, 8, false],
    ['resize', -1n, 16, -1n, 16, true],
    ['asSigned', 200n, 8, -56n, 8, true],
    ['asSigned', 200n, 16, 200n, 16, true],
    ['asUnsigned', -1n, 8, 255n, 8, false],
  ] as const)
    addCase(
      'width',
      operation + ' of an adapted value',
      { operation, target: 'w' + target },
      a(value),
      modelHex(chosenInt(int(answer, bits, signed)))
    );
  for (const [operation, value, target] of [
    ['signExtend', 200n, 8],
    ['zeroExtend', -1n, 16],
    ['resize', 256n, 8],
  ] as const)
    addCase(
      'width',
      operation + ' of an adapted value outside the target',
      { operation, target: 'w' + target },
      a(value),
      'engine.errors.integerWidthRange'
    );
  addCase(
    'float-convert',
    'adapted integer to float',
    { operation: 'toFloat' },
    a(-5n),
    modelHex(f64(-5))
  );
  addCase(
    'float-convert',
    'float to a chosen width',
    { operation: 'toInteger', target: 'w16', isSigned: true },
    { a: modelHex(f64(-2.9)) },
    modelHex(chosenInt(int(-2n, 16, true)))
  );
  const list = (items: { hex: string }[]): Case['in'] => ({
    in: { list: { type: 'number', items } },
  });
  for (const [by, input, result] of [
    ['sum', [200n, 100n], n(300n)],
    ['product', [200n, 100n], n(20000n)],
    ['min', [200n, 100n], n(100n)],
    ['max', [200n, 100n], n(200n)],
    ['average', [200n, 100n], modelHex(f64(150))],
    ['median', [1n, 2n, 4n, 7n], modelHex(f64(3))],
    ['and', [-1n, 256n], n(256n)],
    ['or', [-1n, 256n], n(-1n)],
    ['xor', [-1n, 256n], n(-257n)],
  ] as const)
    addCase('reduce', by + ' of adapted values', { by }, list(input.map(n)), result);
  const picked = modelHex(chosenInt(int(7n, 16, true)));
  addCase(
    'reduce',
    'minimum picks adapted -1 over u8 200',
    { by: 'min' },
    list([u8(200n), n(-1n)]),
    n(-1n)
  );
  addCase(
    'reduce',
    'minimum keeps the first adapted item on a tie',
    { by: 'min' },
    list([n(5n), u16(5n)]),
    n(5n)
  );
  addCase(
    'reduce',
    'maximum keeps the first chosen item on a tie',
    { by: 'max' },
    list([i8(5n), u16(5n)]),
    i8(5n)
  );
  addCase(
    'reduce',
    'sum keeps a chosen unsigned reading after an adapted negative',
    { by: 'sum' },
    list([n(-1n), u8(200n)]),
    u8(199n)
  );
  addCase(
    'reduce',
    'minimum preserves the chosen signed width',
    { by: 'min' },
    list([picked, n(8n)]),
    picked
  );
  addCase(
    'reduce',
    'maximum preserves the chosen signed width',
    { by: 'max' },
    list([n(6n), picked]),
    picked
  );
  addCase(
    'reduce',
    'unknown integer flag',
    { by: 'sum' },
    list([picked, { hex: '0080080001' }]),
    'engine.errors.numberInvalid'
  );
  addCase('reduce', 'sum exceeds 1024 bits', { by: 'sum' }, list([n(max), n(1n)]), tooWide);
  addCase(
    'reduce',
    'AND folds a mixed list by value',
    { by: 'and' },
    list([n(-1n), modelHex(chosenInt(int(0x12345678n, 32, false)))]),
    modelHex(chosenInt(int(0x12345678n, 32, false)))
  );
  return cases;
}

describe('exact integer vectors', () => {
  const cases = exactVectors();
  it.each(Object.keys(cases))('%s/vectors/exact.json', folder => {
    const doc = {
      source: 'BigInt integer-width rules (math-oracle.test.ts)',
      made: true,
      cases: cases[folder],
    };
    const file = path.join(folder === 'reduce' ? LIST_OPS : OPS, folder, 'vectors', 'exact.json');
    const text = JSON.stringify(doc, null, 2) + '\n';
    if (WRITE) fs.writeFileSync(file, text);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });
});
