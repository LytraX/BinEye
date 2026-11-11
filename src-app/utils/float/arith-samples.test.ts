/**
 * @jest-environment node
 */
// The float operations against oracles over seeded samples (FLOAT_OPERATION.md, "The test plan",
// T1): JavaScript's arithmetic for binary64 and binary32 (`Math.fround` of the binary64 result),
// the reference rounding of exact rationals (`arith-test-utils.ts`) for every mode and every flag,
// every pair of E4M3 and E5M2 patterns, and 100,000 random pairs of binary16 and bfloat16. The
// seed is written here; nothing is stored.
//
// By default every loop checks a seeded stride of its cases (every STRIDE-th one), so `npm test`
// stays fast and every run on every machine checks the same cases: each loop still generates all
// of them, so the default cases are a subset of the full plan's. `FLOAT_SAMPLES=full` checks them
// all (`npm run test:float-full`, and the Float full workflow on float changes).
import {
  fadd,
  fcompare,
  fcvt,
  fdiv,
  ffma,
  fmax,
  fmin,
  fmul,
  fsqrt,
  fsub,
  ftoi,
  itof,
} from './arith';
import {
  BinaryOp,
  Random,
  Results,
  below,
  bits32,
  bits64,
  f32,
  f64,
  flags,
  isNaNPattern,
  isRoundedRoot,
  patternWith,
  qOf,
  randomBits,
  randomNormal,
  referenceBinary,
  referenceFma,
  referenceRound,
  sameResult,
  show,
  toNumber,
} from './arith-test-utils';
import { decodeFloat } from './decode';
import {
  FLOAT_FORMATS,
  FloatFormat,
  canonicalNaN,
  infinityPattern,
  magnitudeMask,
  maxExponent,
  minExponent,
  signBit,
} from './formats';
import { FloatResult, ROUNDING_MODES, RoundingMode } from './round';

const SEED = 0x93_f1_0a_7e_5an;

/** The full plan, or the default stride (prime, so `256a + b` of the FP8 pairs walks every b) */
const FULL = process.env.FLOAT_SAMPLES === 'full';
const STRIDE = 29;

/** Whether case `i` of a sample loop is checked in this run */
function sampled(i: number): boolean {
  return FULL || i % STRIDE === 0;
}

/** Said in every test title, so the output tells which plan ran */
const PLAN = FULL ? 'full plan' : `every ${STRIDE}th case`;

const { e4m3, e5m2, binary16, bfloat16, binary32, binary64, binary128, binary256 } = FLOAT_FORMATS;
const ALL: FloatFormat[] = [
  e4m3,
  e5m2,
  binary16,
  bfloat16,
  binary32,
  binary64,
  binary128,
  binary256,
];

const BINARY_OPS: BinaryOp[] = ['add', 'sub', 'mul', 'div'];

const OPERATIONS: Record<
  BinaryOp,
  (a: bigint, b: bigint, f: FloatFormat, mode: RoundingMode) => FloatResult
> = { add: fadd, sub: fsub, mul: fmul, div: fdiv };

const JS: Record<BinaryOp, (a: number, b: number) => number> = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
};

/** Mismatches, kept to the first few for the failure message */
class Mismatches {
  list: string[] = [];
  count = 0;

  add(label: string) {
    this.count++;
    if (this.list.length < 8) this.list.push(label);
  }

  /** Every mode of `run` against the reference results */
  modes(label: string, reference: Results, run: (mode: RoundingMode) => FloatResult) {
    for (const mode of ROUNDING_MODES) {
      const mine = run(mode);
      const theirs = reference[mode];
      if (!sameResult(mine, theirs)) {
        this.add(`${label} ${mode}: ${show(mine)}, expected ${show(theirs)}`);
      }
    }
  }

  expectNone() {
    expect({ count: this.count, first: this.list }).toEqual({ count: 0, first: [] });
  }
}

const hex = (x: bigint) => `0x${x.toString(16)}`;

/** The pattern with the exponent field set to `biased`, fraction and sign kept */
function withBiased(f: FloatFormat, biased: number, random: Random, negative: boolean): bigint {
  return (
    (negative ? signBit(f) : 0n) |
    (BigInt(biased) << BigInt(f.mantissaBits)) |
    random(f.mantissaBits)
  );
}

/**
 * The constructed hard cases: cancellation `a + (−a·(1 ± ulp))`, exact ties, and results at the
 * subnormal boundary and the top of the range
 */
function hardPair(op: BinaryOp, f: FloatFormat, random: Random): [bigint, bigint] {
  const p = f.mantissaBits;
  const emin = minExponent(f);
  const emax = maxExponent(f);
  const sign = signBit(f);
  const mag = magnitudeMask(f);
  const coin = () => random(1) === 1n;
  const pick = below(random, 3);

  if (op === 'add' || op === 'sub') {
    const x = randomNormal(f, Math.min(60, f.bias - 2), random);

    if (pick === 0) {
      // cancellation: the same magnitude, or one unit either side, of the opposite effective sign
      const m = (x & mag) + BigInt(below(random, 3) - 1);
      const opposite = op === 'add' ? (x & sign) ^ sign : x & sign;
      return [x, opposite | m];
    }

    if (pick === 1) {
      // a tie: half a unit of x, either sign
      const e = decodeFloat(x, f).exponent - p - 1;
      const half = BigInt(Math.max(e + f.bias, 0)) << BigInt(p);
      return [x, (coin() ? sign : 0n) | (half === 0n ? 1n : half)];
    }

    // both at the subnormal boundary
    return [
      withBiased(f, below(random, 3), random, coin()),
      withBiased(f, below(random, 3), random, coin()),
    ];
  }

  // the result's exponent near emin (normal or deep subnormal) or near emax
  const targets = [emin - 1, emin, emin - p, emin - Math.floor(p / 2), emax, emax + 1];
  const target = targets[below(random, targets.length)] + below(random, 3) - 1;
  const span = Math.max(1, Math.min(emax, -emin) - 2);
  const ea = below(random, 2 * span + 1) - span;
  const eb = op === 'mul' ? target - ea : ea - target;

  return [patternWith(f, ea, random, coin()), patternWith(f, eb, random, coin())];
}

/** One case of the three mixes: random patterns of every class, near-by normals, hard cases */
function mixedPair(i: number, op: BinaryOp, f: FloatFormat, random: Random): [bigint, bigint] {
  switch (i % 3) {
    case 0:
      return [random(f.bits), random(f.bits)];
    case 1: {
      const spread = f.bits === 32 ? 30 : 60;
      return [randomNormal(f, spread, random), randomNormal(f, spread, random)];
    }
    default:
      return hardPair(op, f, random);
  }
}

/** A root sample: every class, subnormals, and values near the largest */
function rootSample(i: number, f: FloatFormat, random: Random): bigint {
  switch (i % 3) {
    case 0:
      return random(f.bits);
    case 1:
      return withBiased(f, below(random, 2), random, false);
    default:
      return withBiased(f, 2 ** f.exponentBits - 2 - below(random, 3), random, false);
  }
}

/** The square root's special cases, from the spec's rules */
function rootSpecial(a: bigint, f: FloatFormat): FloatResult | null {
  const d = decodeFloat(a, f);
  const none = {
    invalid: false,
    divideByZero: false,
    overflow: false,
    underflow: false,
    inexact: false,
  };

  if (d.class === 'nan') {
    const signaling = d.nanKind === 'signaling';
    const quiet = f.quietBit ? 1n << BigInt(f.mantissaBits - 1) : 0n;
    return { pattern: a | quiet, flags: { ...none, invalid: signaling } };
  }
  if (d.class === 'zero') return { pattern: a, flags: none };
  if (d.negative) return { pattern: canonicalNaN(f), flags: { ...none, invalid: true } };
  if (d.class === 'infinity') return { pattern: a, flags: none };

  return null;
}

function checkRoot(bad: Mismatches, a: bigint, f: FloatFormat) {
  const special = rootSpecial(a, f);

  for (const mode of ROUNDING_MODES) {
    const r = fsqrt(a, f, mode);
    const ok = special ? show(r) === show(special) : isRoundedRoot(a, f, mode, r);
    if (!ok) bad.add(`sqrt ${f.name} ${hex(a)} ${mode}: ${show(r)}`);
  }
}

describe(`binary64 and binary32 against JavaScript, and every mode against the reference (${PLAN})`, () => {
  const random = randomBits(SEED);
  const N = 20_000;

  for (const op of BINARY_OPS) {
    it(`${op}: 20,000 cases per format in three mixes`, () => {
      const bad = new Mismatches();

      for (let i = 0; i < N; i++) {
        const [a, b] = mixedPair(i, op, binary64, random);
        const [x, y] = mixedPair(i, op, binary32, random);
        if (!sampled(i)) continue;

        const r = OPERATIONS[op](a, b, binary64, 'nearest-even').pattern;
        const js = bits64(JS[op](f64(a), f64(b)));
        if (r !== js && !(isNaNPattern(r, binary64) && isNaNPattern(js, binary64))) {
          bad.add(`js64 ${op} ${hex(a)} ${hex(b)}: ${hex(r)}, JS ${hex(js)}`);
        }
        bad.modes(`64 ${op} ${hex(a)} ${hex(b)}`, referenceBinary(op, a, b, binary64), mode =>
          OPERATIONS[op](a, b, binary64, mode)
        );

        const r32 = OPERATIONS[op](x, y, binary32, 'nearest-even').pattern;
        const js32 = bits32(Math.fround(JS[op](f32(x), f32(y))));
        if (r32 !== js32 && !(isNaNPattern(r32, binary32) && isNaNPattern(js32, binary32))) {
          bad.add(`js32 ${op} ${hex(x)} ${hex(y)}: ${hex(r32)}, JS ${hex(js32)}`);
        }
        bad.modes(`32 ${op} ${hex(x)} ${hex(y)}`, referenceBinary(op, x, y, binary32), mode =>
          OPERATIONS[op](x, y, binary32, mode)
        );
      }

      bad.expectNone();
    });
  }

  it('sqrt: 20,000 cases per format, Math.sqrt for nearest, squaring for every mode', () => {
    const bad = new Mismatches();

    for (let i = 0; i < N; i++) {
      const a = rootSample(i, binary64, random);
      const x = rootSample(i, binary32, random);
      if (!sampled(i)) continue;

      const r = fsqrt(a, binary64).pattern;
      const js = bits64(Math.sqrt(f64(a)));
      if (r !== js && !(isNaNPattern(r, binary64) && isNaNPattern(js, binary64))) {
        bad.add(`js64 sqrt ${hex(a)}: ${hex(r)}, JS ${hex(js)}`);
      }
      checkRoot(bad, a, binary64);

      const r32 = fsqrt(x, binary32).pattern;
      const js32 = bits32(Math.fround(Math.sqrt(f32(x))));
      if (r32 !== js32 && !(isNaNPattern(r32, binary32) && isNaNPattern(js32, binary32))) {
        bad.add(`js32 sqrt ${hex(x)}: ${hex(r32)}, JS ${hex(js32)}`);
      }
      checkRoot(bad, x, binary32);
    }

    bad.expectNone();
  });

  it('min, max and the compares against Math.min, Math.max, ===, < and <=', () => {
    const bad = new Mismatches();

    for (let i = 0; i < N; i++) {
      const [a, b] = i % 2 ? [random(64), random(64)] : mixedPair(i, 'add', binary64, random);
      if (!sampled(i)) continue;
      const x = f64(a);
      const y = f64(b);

      for (const [name, mine, js] of [
        ['min', fmin(a, b, binary64).pattern, Math.min(x, y)],
        ['max', fmax(a, b, binary64).pattern, Math.max(x, y)],
      ] as const) {
        if (!Object.is(f64(mine), js)) bad.add(`${name} ${x} ${y}: ${f64(mine)}, JS ${js}`);
      }

      const compares: [string, bigint, boolean][] = [
        ['equal', fcompare(a, b, binary64, 'equal').pattern, x === y],
        ['less', fcompare(a, b, binary64, 'less').pattern, x < y],
        ['less-or-equal', fcompare(a, b, binary64, 'less-or-equal').pattern, x <= y],
        ['unordered', fcompare(a, b, binary64, 'unordered').pattern, x !== x || y !== y],
      ];
      for (const [name, mine, js] of compares) {
        if (mine !== (js ? 1n : 0n)) bad.add(`${name} ${x} ${y}`);
      }
    }

    bad.expectNone();
  });
});

/** min, max and the compares of two patterns, against JS numbers (exact up to 64 bits) */
function checkOrder(bad: Mismatches, a: bigint, b: bigint, f: FloatFormat) {
  const x = toNumber(a, f);
  const y = toNumber(b, f);
  const nan = Number.isNaN(x) || Number.isNaN(y);
  const da = decodeFloat(a, f);
  const db = decodeFloat(b, f);
  const signaling = da.nanKind === 'signaling' || db.nanKind === 'signaling';
  const quiet = f.quietBit ? 1n << BigInt(f.mantissaBits - 1) : 0n;
  // the propagated NaN: the first signaling one, else the first quiet one, quieted
  const firstNaN =
    da.nanKind === 'signaling' ? a : db.nanKind === 'signaling' ? b : Number.isNaN(x) ? a : b;

  for (const [name, r, js] of [
    ['min', fmin(a, b, f), Math.min(x, y)],
    ['max', fmax(a, b, f), Math.max(x, y)],
  ] as const) {
    const ok = nan
      ? r.pattern === (firstNaN | quiet) && r.flags.invalid === signaling
      : Object.is(toNumber(r.pattern, f), js) && !r.flags.invalid;
    if (!ok) bad.add(`${name} ${f.name} ${hex(a)} ${hex(b)}: ${show(r)}`);
  }

  const compares: [string, FloatResult, boolean, boolean][] = [
    ['equal', fcompare(a, b, f, 'equal'), x === y, signaling],
    ['less', fcompare(a, b, f, 'less'), x < y, nan],
    ['less-or-equal', fcompare(a, b, f, 'less-or-equal'), x <= y, nan],
    ['unordered', fcompare(a, b, f, 'unordered'), nan, signaling],
  ];
  for (const [name, r, holds, invalid] of compares) {
    if (r.pattern !== (holds ? 1n : 0n) || r.flags.invalid !== invalid) {
      bad.add(`${name} ${f.name} ${hex(a)} ${hex(b)}: ${show(r)}`);
    }
  }
}

describe(`every pair of E4M3 and E5M2 patterns, every binary operation, every mode (${PLAN})`, () => {
  for (const f of [e4m3, e5m2]) {
    it(`${f.label}: add, sub, mul and div against the reference`, () => {
      const bad = new Mismatches();

      for (let a = 0n; a < 256n; a++) {
        for (let b = 0n; b < 256n; b++) {
          if (!sampled(Number(a) * 256 + Number(b))) continue;
          for (const op of BINARY_OPS) {
            bad.modes(`${f.name} ${op} ${hex(a)} ${hex(b)}`, referenceBinary(op, a, b, f), mode =>
              OPERATIONS[op](a, b, f, mode)
            );
          }
        }
      }

      bad.expectNone();
    });

    it(`${f.label}: min, max and the compares`, () => {
      const bad = new Mismatches();

      for (let a = 0n; a < 256n; a++) {
        for (let b = 0n; b < 256n; b++) {
          if (!sampled(Number(a) * 256 + Number(b))) continue;
          checkOrder(bad, a, b, f);
        }
      }

      bad.expectNone();
    });

    it(`${f.label}: every square root, every mode`, () => {
      const bad = new Mismatches();
      for (let a = 0n; a < 256n; a++) checkRoot(bad, a, f);
      bad.expectNone();
    });
  }
});

describe(`binary16 and bfloat16: 100,000 random pairs each (${PLAN})`, () => {
  const random = randomBits(SEED + 16n);
  const N = 100_000;

  for (const f of [binary16, bfloat16]) {
    it(`${f.label}: add, sub, mul, div and sqrt in every mode; min, max and the compares`, () => {
      const bad = new Mismatches();

      for (let i = 0; i < N; i++) {
        const a = random(16);
        const b = random(16);
        if (!sampled(i)) continue;

        for (const op of BINARY_OPS) {
          bad.modes(`${f.name} ${op} ${hex(a)} ${hex(b)}`, referenceBinary(op, a, b, f), mode =>
            OPERATIONS[op](a, b, f, mode)
          );
        }
        checkRoot(bad, a, f);
        checkOrder(bad, a, b, f);
      }

      bad.expectNone();
    });
  }
});

describe(`binary128 and binary256: 2,000 cases per operation, every mode (${PLAN})`, () => {
  const random = randomBits(SEED + 128n);
  const N = 2_000;

  for (const f of [binary128, binary256]) {
    for (const op of BINARY_OPS) {
      it(`${f.label} ${op}`, () => {
        const bad = new Mismatches();

        for (let i = 0; i < N; i++) {
          // every class, near-by normals, and the hard cases; exponents within ±2000, as the
          // reference's rationals are exact (and slow) at the far ends of binary256's range
          const [a, b] =
            i % 3 === 0
              ? [randomNormal(f, 2000, random), randomNormal(f, 2000, random)]
              : i % 3 === 1
                ? [randomNormal(f, 60, random), randomNormal(f, 60, random)]
                : hardPair(op, f === binary256 ? binary128 : f, random).map(x =>
                    f === binary256 ? fcvt(x, binary128, binary256).pattern : x
                  );
          if (!sampled(i)) continue;
          bad.modes(`${f.name} ${op} ${hex(a)} ${hex(b)}`, referenceBinary(op, a, b, f), mode =>
            OPERATIONS[op](a, b, f, mode)
          );
        }

        bad.expectNone();
      });
    }

    it(`${f.label} sqrt`, () => {
      const bad = new Mismatches();
      for (let i = 0; i < N; i++) {
        const a =
          i % 2 ? randomNormal(f, 2000, random) & magnitudeMask(f) : rootSample(i, f, random);
        if (!sampled(i)) continue;
        checkRoot(bad, a, f);
      }
      bad.expectNone();
    });
  }
});

describe(`FMA in every format, every mode, against the exact rational (${PLAN})`, () => {
  const random = randomBits(SEED + 3n);

  for (const f of ALL) {
    const n = f.bits >= 128 ? 2_000 : 20_000;

    it(`${f.label}: ${n.toLocaleString('en')} triples`, () => {
      const bad = new Mismatches();
      const spread = Math.min(f.bias - 2, f.bits >= 128 ? 1000 : 60);

      for (let i = 0; i < n; i++) {
        let a: bigint;
        let b: bigint;
        let c: bigint;

        switch (i % 3) {
          case 0:
            // every class (wide formats: normals across the range, as for the operations)
            [a, b, c] =
              f.bits >= 128
                ? [
                    randomNormal(f, spread, random),
                    randomNormal(f, spread, random),
                    randomNormal(f, 2 * spread, random),
                  ]
                : [random(f.bits), random(f.bits), random(f.bits)];
            break;
          case 1:
            [a, b, c] = [
              randomNormal(f, spread, random),
              randomNormal(f, spread, random),
              randomNormal(f, spread, random),
            ];
            break;
          default: {
            // the addend near −(a × b): cancellation, and the exact zero
            a = randomNormal(f, Math.floor(spread / 2), random);
            b = randomNormal(f, Math.floor(spread / 2), random);
            const product = fmul(a, b, f, 'nearest-even').pattern;
            const d = decodeFloat(product, f);
            c =
              d.class === 'normal' || d.class === 'subnormal'
                ? product ^ signBit(f)
                : random(f.bits);
            c += d.class === 'normal' ? BigInt(below(random, 3) - 1) : 0n;
          }
        }
        if (!sampled(i)) continue;

        bad.modes(`${f.name} fma ${hex(a)} ${hex(b)} ${hex(c)}`, referenceFma(a, b, c, f), mode =>
          ffma(a, b, c, f, mode)
        );
      }

      bad.expectNone();
    });
  }
});

describe(`the compare trichotomy, over every format (${PLAN})`, () => {
  const random = randomBits(SEED + 7n);

  it('exactly one of FLT(A,B), FEQ(A,B), FLT(B,A), FUNORD(A,B) is 1, and FLE is FLT or FEQ', () => {
    const bad = new Mismatches();

    for (const f of ALL) {
      for (let i = 0; i < 5_000; i++) {
        const [a, b] =
          i % 4 === 0
            ? [random(f.bits), random(f.bits) & ~1n]
            : i % 4 === 1
              ? [random(f.bits), random(f.bits) ^ signBit(f)]
              : [random(f.bits), random(f.bits)];
        if (!sampled(i)) continue;
        const bit = (x: bigint, y: bigint, p: 'equal' | 'less' | 'less-or-equal' | 'unordered') =>
          fcompare(x, y, f, p).pattern;
        const lt = bit(a, b, 'less');
        const eq = bit(a, b, 'equal');
        const gt = bit(b, a, 'less');
        const un = bit(a, b, 'unordered');

        if (lt + eq + gt + un !== 1n || bit(a, b, 'less-or-equal') !== (lt | eq)) {
          bad.add(`${f.name} ${hex(a)} ${hex(b)}`);
        }
      }
    }

    bad.expectNone();
  });
});

describe(`conversions in every mode, against the reference (${PLAN})`, () => {
  const random = randomBits(SEED + 99n);

  it('FCVT between every pair of formats: 1,000 patterns each', () => {
    const bad = new Mismatches();

    for (const from of ALL) {
      for (const to of ALL) {
        for (let i = 0; i < 1_000; i++) {
          // every class (up to binary64), and normals within ±2000 for the wide formats
          const a = from.bits <= 64 || i % 2 ? random(from.bits) : randomNormal(from, 2000, random);
          if (!sampled(i)) continue;
          const d = decodeFloat(a, from);

          if (d.class === 'normal' || d.class === 'subnormal') {
            if (from.bits > 64 && Math.abs(d.exponent) > 4000) continue;
            const x = qOf(d);
            if (from === to) {
              for (const mode of ROUNDING_MODES) {
                const r = fcvt(a, from, to, mode);
                if (show(r) !== show({ pattern: a, flags: flags() })) {
                  bad.add(`fcvt ${from.name} to itself ${hex(a)}: ${show(r)}`);
                }
              }
            } else {
              bad.modes(
                `fcvt ${from.name}→${to.name} ${hex(a)}`,
                referenceRound(x.negative, x.num, x.den, to),
                mode => fcvt(a, from, to, mode)
              );
            }
          } else if (d.class === 'zero' || d.class === 'infinity') {
            const sign = d.negative ? signBit(to) : 0n;
            const expected =
              d.class === 'zero' ? sign : sign | (infinityPattern(to) ?? canonicalNaN(to));
            for (const mode of ROUNDING_MODES) {
              const r = fcvt(a, from, to, mode);
              if (show(r) !== show({ pattern: expected, flags: flags() })) {
                bad.add(`fcvt ${from.name}→${to.name} ${hex(a)} ${mode}: ${show(r)}`);
              }
            }
          } else {
            // a NaN stays a NaN of the same sign, NV only for a signaling one
            const r = fcvt(a, from, to);
            const rd = decodeFloat(r.pattern, to);
            const ok =
              rd.class === 'nan' &&
              rd.negative === d.negative &&
              rd.nanKind !== 'signaling' &&
              r.flags.invalid === (d.nanKind === 'signaling');
            if (!ok) bad.add(`fcvt nan ${from.name}→${to.name} ${hex(a)}: ${show(r)}`);
          }
        }
      }
    }

    bad.expectNone();
  });

  it('ITOF of integers of 1 to 1024 bits into every format', () => {
    const bad = new Mismatches();

    for (const f of ALL) {
      for (let i = 0; i < 2_000; i++) {
        const width = 1 + below(random, 1024);
        const magnitude = random(width) >> BigInt(below(random, width));
        const negative = random(1) === 1n;
        if (!sampled(i)) continue;
        const value = negative ? -magnitude : magnitude;

        if (value === 0n) {
          if (show(itof(value, f)) !== show({ pattern: 0n, flags: flags() })) {
            bad.add(`itof ${f.name} 0`);
          }
          continue;
        }

        bad.modes(`itof ${f.name} ${value}`, referenceRound(negative, magnitude, 1n, f), mode =>
          itof(value, f, mode)
        );
      }
    }

    bad.expectNone();
  });

  it('FTOI from every format into 8 to 1024 bits, signed and unsigned', () => {
    const bad = new Mismatches();
    const widths = [8, 16, 32, 64, 128, 256, 512, 1024];

    for (const f of ALL) {
      for (let i = 0; i < 2_000; i++) {
        const a = f.bits <= 64 || i % 2 ? random(f.bits) : randomNormal(f, 1100, random);
        const bits = widths[below(random, widths.length)];
        const signed = random(1) === 1n;
        if (!sampled(i)) continue;
        const d = decodeFloat(a, f);
        const max = signed ? 2n ** BigInt(bits - 1) - 1n : 2n ** BigInt(bits) - 1n;
        const min = signed ? -(2n ** BigInt(bits - 1)) : 0n;
        let value: bigint;
        let marks: string;

        if (d.class === 'nan') {
          [value, marks] = [0n, 'NV'];
        } else if (d.class === 'infinity') {
          [value, marks] = [d.negative ? min : max, 'NV'];
        } else if (d.class === 'zero') {
          [value, marks] = [0n, ''];
        } else if (f.bits > 64 && d.exponent > 2000) {
          [value, marks] = [d.negative ? min : max, 'NV'];
        } else {
          const x = qOf(d);
          const t = x.num / x.den;
          const truncated = d.negative ? -t : t;
          const inRange = truncated >= min && truncated <= max;
          value = inRange ? truncated : d.negative ? min : max;
          marks = !inRange ? 'NV' : t * x.den !== x.num ? 'NX' : '';
        }

        const r = ftoi(a, f, bits, signed);
        const expected = { pattern: value & (2n ** BigInt(bits) - 1n), flags: flags(marks) };
        if (show(r) !== show(expected)) {
          bad.add(
            `ftoi ${f.name} ${hex(a)} → ${signed ? 's' : 'u'}${bits}: ${show(r)}, expected ${show(expected)}`
          );
        }
      }
    }

    bad.expectNone();
  });
});
