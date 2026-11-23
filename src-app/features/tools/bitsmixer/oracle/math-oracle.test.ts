/**
 * @jest-environment node
 */
/**
 * The Math ops' oracle (task 133; bitsmixer-lists.md 5.2: "the calculator is the oracle"): every
 * expected value in `src-shared/ops/math/<op>/vectors/words.json` is computed here by Words' own
 * calculation code (operations.ts, float-operations.ts and the float core under them), run as it
 * is: imported, never changed. The engine (C++, core/numeric.h) must equal it.
 *
 *   npx jest src-app/features/tools/bitsmixer/oracle              # checks the vectors files
 *   BM_WRITE_VECTORS=1 npx jest src-app/features/tools/bitsmixer/oracle   # writes them
 *
 * BitsMixer's number value maps to Words' ComputedValue one to one: an integer's pattern, width
 * and reading (byte 1, `signed`); a float is a binary64 pattern tagged binary64. The calculator's
 * settings BitsMixer's ops use: Wrap at the input width (the integers), binary64 and rounding to
 * nearest, ties to even (the floats). An integer meeting a float goes through Words' ITOF first,
 * then the float operation (decided, bitsmixer-lists.md 8.5).
 *
 * What Words has no operation for is made by rule in scripts/bitsmixer/math-rules-oracle.py
 * (Python's fractions): an integer and a float compared exactly, a float into MOD or a bit
 * operation refused, a float given to ITOF and an integer to FTOI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BitOperations } from '@shared/tools/words/domain/blocks';
import type { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { FLOAT_FORMATS } from '@utils/float/formats';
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
  max,
  min,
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
  out?: { out: { hex: string } };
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
function valueHex(v: Value): string {
  if (v.float === 'binary64') return hexBytes([1, 1, 64, 0, ...le(v.value, 8)]);
  if (v.float) throw new Error('only binary64');
  return hexBytes([0, v.signed ? 1 : 0, v.bits & 0xff, v.bits >> 8, ...le(v.value, v.bits / 8)]);
}

function int(exact: bigint, bits: number, signed: boolean): Value {
  return { value: BigInt.asUintN(bits, exact), bits: bits as BitIntResolution, signed };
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
    const r =
      op === 'add'
        ? add(a, b, true)
        : op === 'sub'
          ? sub(a, b, true)
          : op === 'mul'
            ? mul(a, b, true)
            : op === 'div'
              ? divide(a, b, true)
              : op === 'mod'
                ? mod(a, b)
                : op === 'min'
                  ? min(a, b)
                  : max(a, b);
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
    const doc = { source: SOURCE, made: true, cases: files[folder] };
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
    if (WRITE) {
      fs.writeFileSync(
        path.join(REPO, 'docs/local/tasks/133-bitsmixer-numbers/logs/words-counts.json'),
        JSON.stringify(counts, null, 2) + '\n'
      );
    }
    expect(Object.keys(counts).length).toBe(11);
  });
});
