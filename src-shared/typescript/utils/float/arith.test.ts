/**
 * @jest-environment node
 */
// The float operations (FLOAT_OPERATION.md, "The test plan", T1): the IEEE special cases written
// out with their standard answers, `roundScaled`'s range rules, WebAssembly's conversion
// instructions as the oracle for ITOF, FTOI and FCVT, and timing bounds for the far cases. The
// seeded samples and the exhaustive FP8 pairs are in `arith-samples.test.ts`. No output goldens.
import {
  fabs,
  fadd,
  fcompare,
  fcvt,
  fdiv,
  ffma,
  fmax,
  fmin,
  fmul,
  fneg,
  fsqrt,
  fsub,
  ftoi,
  itof,
} from './arith';
import {
  bits32,
  bits64,
  f32,
  f64,
  flags,
  isNaNPattern,
  must,
  randomBits,
  show,
  wasmConversions,
} from './arith-test-utils';
import {
  FLOAT_FORMATS,
  FloatFormat,
  canonicalNaN,
  infinityPattern,
  maxFiniteMagnitude,
  signBit,
} from './formats';
import { parseFloatText } from './parse';
import { FloatResult, ROUNDING_MODES, RoundingMode, roundScaled } from './round';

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

/** +∞ of a format that has one */
function infinity(format: FloatFormat): bigint {
  return must(infinityPattern(format), 'infinity');
}

function v(text: string, format: FloatFormat = binary32): bigint {
  const r = parseFloatText(text, format);
  if (!r.ok) throw new Error(`${text}: ${r.error}`);
  return r.pattern;
}

/** The result as `0x… MARKS`, against the expected pattern and flags */
function expectResult(r: FloatResult, pattern: bigint, marks = '') {
  expect(show(r)).toBe(show({ pattern, flags: flags(marks) }));
}

const QNAN = canonicalNaN(binary32); // 0x7fc00000
const INF = infinity(binary32); // 0x7f800000
const NEG = signBit(binary32);
const MAX = maxFiniteMagnitude(binary32);
const ZERO = 0n;
const NEG_ZERO = NEG;
/** A signaling NaN with payload 5, and quiet NaNs with payloads 7 and 9 */
const SNAN = 0x7f800005n;
const QNAN7 = 0x7fc00007n;
const QNAN9 = 0xffc00009n; // negative
const NEG_E4M3 = signBit(e4m3);

describe('FADD and FSUB special cases', () => {
  it('∞ − ∞ is the positive quiet NaN with NV; ∞ + ∞ is ∞', () => {
    expectResult(fsub(INF, INF, binary32), QNAN, 'NV');
    expectResult(fadd(INF, NEG | INF, binary32), QNAN, 'NV');
    expectResult(fadd(INF, INF, binary32), INF);
    expectResult(fadd(NEG | INF, NEG | INF, binary32), NEG | INF);
    expectResult(fadd(INF, v('-1e30'), binary32), INF);
    expectResult(fsub(v('1'), INF, binary32), NEG | INF);
  });

  it('x + (−x) is +0, and −0 rounding down', () => {
    for (const mode of ROUNDING_MODES) {
      const zero = mode === 'down' ? NEG_ZERO : ZERO;
      expectResult(fadd(v('1.5'), v('-1.5'), binary32, mode), zero);
      expectResult(fsub(v('-2.25'), v('-2.25'), binary32, mode), zero);
    }
  });

  it('the sign of a zero sum: (−0) + (−0), (+0) + (−0), (+0) + (+0), in all four modes', () => {
    for (const mode of ROUNDING_MODES) {
      expectResult(fadd(NEG_ZERO, NEG_ZERO, binary32, mode), NEG_ZERO);
      expectResult(fadd(ZERO, NEG_ZERO, binary32, mode), mode === 'down' ? NEG_ZERO : ZERO);
      expectResult(fadd(NEG_ZERO, ZERO, binary32, mode), mode === 'down' ? NEG_ZERO : ZERO);
      expectResult(fadd(ZERO, ZERO, binary32, mode), ZERO);
      // FSUB is A + (−B)
      expectResult(fsub(NEG_ZERO, ZERO, binary32, mode), NEG_ZERO);
      expectResult(fsub(ZERO, ZERO, binary32, mode), mode === 'down' ? NEG_ZERO : ZERO);
    }
  });

  it('a zero term leaves the other: x + 0, 0 − x', () => {
    expectResult(fadd(v('3'), NEG_ZERO, binary32), v('3'));
    expectResult(fsub(ZERO, v('3'), binary32), v('-3'));
    expectResult(fadd(1n, ZERO, binary32), 1n); // a subnormal, exact
  });

  it('the largest + the largest, in every mode (∞ or max, by the overflow table)', () => {
    const expected: Record<RoundingMode, [bigint, bigint]> = {
      'nearest-even': [INF, NEG | INF],
      'toward-zero': [MAX, NEG | MAX],
      up: [INF, NEG | MAX],
      down: [MAX, NEG | INF],
    };
    for (const mode of ROUNDING_MODES) {
      expectResult(fadd(MAX, MAX, binary32, mode), expected[mode][0], 'OF NX');
      expectResult(fadd(NEG | MAX, NEG | MAX, binary32, mode), expected[mode][1], 'OF NX');
    }
  });

  it('ties to even', () => {
    // 1 + 2^-53 in binary64: halfway between 1 and 1 + 2^-52, 1 is even
    expectResult(fadd(bits64(1), bits64(2 ** -53), binary64), bits64(1), 'NX');
    // (1 + 2^-52) + 2^-53: halfway between it and 1 + 2^-51, which is even
    expectResult(
      fadd(bits64(1 + 2 ** -52), bits64(2 ** -53), binary64),
      bits64(1 + 2 ** -51),
      'NX'
    );
    // toward zero and down keep 1; up takes 1 + 2^-52
    expectResult(fadd(bits64(1), bits64(2 ** -53), binary64, 'toward-zero'), bits64(1), 'NX');
    expectResult(fadd(bits64(1), bits64(2 ** -53), binary64, 'up'), bits64(1 + 2 ** -52), 'NX');
  });

  it('tiny − tiny into the subnormals is exact, so it raises nothing (UF only when inexact)', () => {
    // 1.5 × 2^-126 − 2^-126 = 2^-127, a subnormal
    expectResult(fsub(bits32(1.5 * 2 ** -126), bits32(2 ** -126), binary32), bits32(2 ** -127));
    // two subnormals
    expectResult(fsub(5n, 3n, binary32), 2n);
  });
});

describe('FMUL special cases', () => {
  it('0 × ∞ is the quiet NaN with NV; −0 × +5 is −0', () => {
    expectResult(fmul(ZERO, INF, binary32), QNAN, 'NV');
    expectResult(fmul(NEG | INF, NEG_ZERO, binary32), QNAN, 'NV');
    expectResult(fmul(NEG_ZERO, v('5'), binary32), NEG_ZERO);
    expectResult(fmul(NEG_ZERO, NEG_ZERO, binary32), ZERO);
    expectResult(fmul(NEG | INF, v('2'), binary32), NEG | INF);
  });

  it('the underflow example: (18631 × 2^-75) × (1801 × 2^-76) rounds to 2^-126 with NX and no UF', () => {
    const a = bits32(18631 * 2 ** -75);
    const b = bits32(1801 * 2 ** -76);
    // The exact product is (1 − 2^-25) × 2^-126
    expect(18631 * 1801).toBe(2 ** 25 - 1);
    expectResult(fmul(a, b, binary32), bits32(2 ** -126), 'NX');
    // Toward zero it stays below 2^-126: tiny, so UF
    expectResult(fmul(a, b, binary32, 'toward-zero'), bits32(2 ** -126 - 2 ** -149), 'UF NX');
  });

  it('a product deep in the subnormals: UF and NX; an exact one raises nothing', () => {
    expectResult(fmul(bits32(2 ** -100), bits32(3 * 2 ** -60), binary32), 0n, 'UF NX');
    expectResult(fmul(bits32(2 ** -100), bits32(3 * 2 ** -60), binary32, 'up'), 1n, 'UF NX');
    expectResult(fmul(bits32(2 ** -100), bits32(3 * 2 ** -60), binary32, 'down'), 0n, 'UF NX');
    expectResult(
      fmul(bits32(-(2 ** -100)), bits32(3 * 2 ** -60), binary32, 'down'),
      NEG | 1n,
      'UF NX'
    );
    // −tiny rounds to −0
    expectResult(fmul(bits32(-(2 ** -100)), bits32(2 ** -60), binary32), NEG_ZERO, 'UF NX');
    expectResult(fmul(bits32(2 ** -100), bits32(2 ** -40), binary32), bits32(2 ** -140));
  });

  it('overflow per mode', () => {
    const big = v('1e30');
    expectResult(fmul(big, big, binary32), INF, 'OF NX');
    expectResult(fmul(big, big, binary32, 'toward-zero'), MAX, 'OF NX');
    expectResult(fmul(big, big, binary32, 'up'), INF, 'OF NX');
    expectResult(fmul(big, big, binary32, 'down'), MAX, 'OF NX');
    expectResult(fmul(big, NEG | big, binary32, 'up'), NEG | MAX, 'OF NX');
    expectResult(fmul(big, NEG | big, binary32, 'down'), NEG | INF, 'OF NX');
  });

  it('E4M3 overflow is its NaN, and 448 toward zero', () => {
    const r256 = v('256', e4m3);
    const two = v('2', e4m3);
    expectResult(fmul(r256, two, e4m3), 0x7fn, 'OF NX');
    expectResult(fmul(r256, NEG_E4M3 | two, e4m3), 0xffn, 'OF NX');
    expectResult(fmul(r256, two, e4m3, 'toward-zero'), v('448', e4m3), 'OF NX');
    expectResult(fmul(r256, two, e4m3, 'down'), v('448', e4m3), 'OF NX');
    expectResult(fmul(r256, two, e4m3, 'up'), 0x7fn, 'OF NX');
    expectResult(fmul(r256, NEG_E4M3 | two, e4m3, 'up'), v('-448', e4m3), 'OF NX');
  });

  it('E4M3 just above 448: rounds back to 448 (no OF) unless the rounding passes 480', () => {
    // 15 × 30 = 450, between 448 and 480 (the NaN pattern, as if the exponent were unbounded)
    const a = v('15', e4m3);
    const b = v('30', e4m3);
    expectResult(fmul(a, b, e4m3), v('448', e4m3), 'NX');
    expectResult(fmul(a, b, e4m3, 'toward-zero'), v('448', e4m3), 'NX');
    expectResult(fmul(a, b, e4m3, 'up'), 0x7fn, 'OF NX');
    // 16 × 30 = 480: OF in every mode, max toward zero
    expectResult(fmul(v('16', e4m3), b, e4m3, 'toward-zero'), v('448', e4m3), 'OF NX');
    expectResult(fmul(v('16', e4m3), b, e4m3), 0x7fn, 'OF NX');
  });
});

describe('FDIV special cases', () => {
  it('0/0 and ∞/∞ are the quiet NaN with NV', () => {
    expectResult(fdiv(ZERO, NEG_ZERO, binary32), QNAN, 'NV');
    expectResult(fdiv(INF, NEG | INF, binary32), QNAN, 'NV');
  });

  it('1/0 is ∞ with DZ; −1/+0 and 1/−0 are −∞; 1/∞ is +0; ∞/0 is ∞ without DZ', () => {
    expectResult(fdiv(v('1'), ZERO, binary32), INF, 'DZ');
    expectResult(fdiv(v('-1'), ZERO, binary32), NEG | INF, 'DZ');
    expectResult(fdiv(v('1'), NEG_ZERO, binary32), NEG | INF, 'DZ');
    expectResult(fdiv(v('1'), INF, binary32), ZERO);
    expectResult(fdiv(v('-1'), INF, binary32), NEG_ZERO);
    expectResult(fdiv(INF, ZERO, binary32), INF);
    expectResult(fdiv(ZERO, v('3'), binary32), ZERO);
  });

  // E4M3's rule (FLOAT_OPERATION.md, "NaN, zeros and infinities"): its NaN stands in where IEEE
  // would give ±∞, with the flags IEEE would raise
  it('E4M3 has no ∞: a nonzero number over zero is the NaN of that sign, with DZ, in every mode', () => {
    for (const mode of ROUNDING_MODES) {
      expectResult(fdiv(v('1', e4m3), 0n, e4m3, mode), 0x7fn, 'DZ');
      expectResult(fdiv(v('-1', e4m3), 0n, e4m3, mode), 0xffn, 'DZ');
      expectResult(fdiv(v('3', e4m3), NEG_E4M3, e4m3, mode), 0xffn, 'DZ');
      expectResult(fdiv(1n, NEG_E4M3, e4m3, mode), 0xffn, 'DZ');
    }
    // E5M2 has one
    expectResult(fdiv(v('1', e5m2), 0n, e5m2), infinity(e5m2), 'DZ');
  });

  it('ties: a quotient exactly halfway between two subnormals, to even', () => {
    // 2^-126 / 2^24 = 2^-150, halfway between 0 and 2^-149
    expectResult(fdiv(bits32(2 ** -126), bits32(2 ** 24), binary32), 0n, 'UF NX');
    expectResult(fdiv(bits32(2 ** -126), bits32(2 ** 24), binary32, 'up'), 1n, 'UF NX');
    // 1.5 × 2^-125 / 2^24 = 1.5 × 2^-149, halfway between 2^-149 and 2^-148, which is even
    expectResult(fdiv(bits32(1.5 * 2 ** -125), bits32(2 ** 24), binary32), 2n, 'UF NX');
    expectResult(
      fdiv(bits32(1.5 * 2 ** -125), bits32(2 ** 24), binary32, 'toward-zero'),
      1n,
      'UF NX'
    );
  });

  it('far exponents overflow or underflow without building the quotient at its scale', () => {
    const big = maxFiniteMagnitude(binary256);
    const minNormal = 1n << BigInt(binary256.mantissaBits);
    expectResult(fdiv(big, minNormal, binary256), infinity(binary256), 'OF NX');
    expectResult(fdiv(minNormal, big, binary256), 0n, 'UF NX');
    expectResult(fdiv(minNormal, big, binary256, 'up'), 1n, 'UF NX');
  });
});

describe('FSQRT special cases', () => {
  it('√−1 and √−∞ are the quiet NaN with NV; √−0 is −0; √+∞ is +∞', () => {
    expectResult(fsqrt(v('-1'), binary32), QNAN, 'NV');
    expectResult(fsqrt(NEG | INF, binary32), QNAN, 'NV');
    expectResult(fsqrt(1n | NEG, binary32), QNAN, 'NV'); // a negative subnormal
    expectResult(fsqrt(NEG_ZERO, binary32), NEG_ZERO);
    expectResult(fsqrt(ZERO, binary32), ZERO);
    expectResult(fsqrt(INF, binary32), INF);
  });

  it('√2 is inexact, √4 exact', () => {
    expectResult(fsqrt(v('2'), binary32), bits32(Math.fround(Math.SQRT2)), 'NX');
    expectResult(fsqrt(v('4'), binary32), v('2'));
    // the nearest binary32 is below √2: toward zero keeps it, up takes the next one
    expectResult(fsqrt(v('2'), binary32, 'toward-zero'), bits32(Math.fround(Math.SQRT2)), 'NX');
    expectResult(fsqrt(v('2'), binary32, 'up'), bits32(Math.fround(Math.SQRT2)) + 1n, 'NX');
    expectResult(fsqrt(bits64(2), binary64), bits64(Math.SQRT2), 'NX');
  });

  it('never overflows or underflows: the root of the largest value and of the smallest subnormal', () => {
    for (const format of ALL) {
      for (const mode of ROUNDING_MODES) {
        for (const x of [maxFiniteMagnitude(format), 1n]) {
          const { flags: f } = fsqrt(x, format, mode);
          expect([format.name, mode, f.overflow, f.underflow]).toEqual([
            format.name,
            mode,
            false,
            false,
          ]);
        }
      }
    }
  });
});

describe('FMA special cases', () => {
  it('0 × ∞ + qNaN is that qNaN, with NV; 0 × ∞ + 1 is the quiet NaN with NV', () => {
    expectResult(ffma(ZERO, INF, QNAN7, binary32), QNAN7, 'NV');
    expectResult(ffma(INF, NEG_ZERO, QNAN9, binary32), QNAN9, 'NV');
    expectResult(ffma(ZERO, INF, v('1'), binary32), QNAN, 'NV');
  });

  it('∞ × 1 + (−∞) is the quiet NaN with NV; ∞ × 1 + ∞ is ∞', () => {
    expectResult(ffma(INF, v('1'), NEG | INF, binary32), QNAN, 'NV');
    expectResult(ffma(INF, v('1'), INF, binary32), INF);
    expectResult(ffma(v('2'), v('3'), NEG | INF, binary32), NEG | INF);
  });

  it('one rounding: FMUL then FADD differs from FMA', () => {
    // (1 + 2^-27)² = 1 + 2^-26 + 2^-54; FMUL drops the 2^-54
    const a = bits64(1 + 2 ** -27);
    const c = bits64(-(1 + 2 ** -26));
    const twice = fadd(fmul(a, a, binary64).pattern, c, binary64);
    expectResult(twice, bits64(0));
    expectResult(ffma(a, a, c, binary64), bits64(2 ** -54));
  });

  it('the sign of an exact zero: 1 × 1 + (−1) is +0, and −0 rounding down', () => {
    for (const mode of ROUNDING_MODES) {
      expectResult(
        ffma(v('1'), v('1'), v('-1'), binary32, mode),
        mode === 'down' ? NEG_ZERO : ZERO
      );
    }
    // a zero product keeps the exclusive-or of the signs: (−0 × 5) + (−0) is −0
    expectResult(ffma(NEG_ZERO, v('5'), NEG_ZERO, binary32), NEG_ZERO);
    expectResult(ffma(NEG_ZERO, v('5'), ZERO, binary32), ZERO);
    expectResult(ffma(NEG_ZERO, v('5'), ZERO, binary32, 'down'), NEG_ZERO);
    // a zero product leaves a nonzero addend
    expectResult(ffma(ZERO, v('5'), v('-2'), binary32), v('-2'));
  });
});

describe('FNEG and FABS', () => {
  it('a signaling NaN keeps signaling, with no flag', () => {
    expectResult(fneg(SNAN, binary32), NEG | SNAN);
    expectResult(fabs(NEG | SNAN, binary32), SNAN);
    expectResult(fneg(0x7fn, e4m3), 0xffn);
  });

  it('−0 ↔ +0', () => {
    expectResult(fneg(ZERO, binary32), NEG_ZERO);
    expectResult(fneg(NEG_ZERO, binary32), ZERO);
    expectResult(fabs(NEG_ZERO, binary32), ZERO);
    expectResult(fabs(v('-3'), binary32), v('3'));
  });

  it('FSUB with a signaling NaN at B quiets it with NV, where FNEG passes it on', () => {
    expectResult(fsub(v('1'), SNAN, binary32), SNAN | 0x400000n, 'NV');
  });
});

describe('FMIN and FMAX', () => {
  it('(−0, +0) in both orders: −0 is below +0', () => {
    expectResult(fmin(NEG_ZERO, ZERO, binary32), NEG_ZERO);
    expectResult(fmin(ZERO, NEG_ZERO, binary32), NEG_ZERO);
    expectResult(fmax(NEG_ZERO, ZERO, binary32), ZERO);
    expectResult(fmax(ZERO, NEG_ZERO, binary32), ZERO);
  });

  it('a NaN input gives the propagated NaN; NV only for a signaling one', () => {
    expectResult(fmin(QNAN7, v('1'), binary32), QNAN7);
    expectResult(fmax(v('1'), QNAN7, binary32), QNAN7);
    expectResult(fmin(v('1'), SNAN, binary32), SNAN | 0x400000n, 'NV');
    expectResult(fmax(SNAN, v('1'), binary32), SNAN | 0x400000n, 'NV');
  });

  it('equal operands, and ±∞', () => {
    expectResult(fmin(v('2'), v('2'), binary32), v('2'));
    expectResult(fmax(NEG | INF, v('-1e30'), binary32), v('-1e30'));
    expectResult(fmin(NEG | INF, v('-1e30'), binary32), NEG | INF);
  });
});

describe('compares', () => {
  const quiet = ['equal', 'unordered'] as const;
  const signaling = ['less', 'less-or-equal'] as const;

  it('a NaN in each port: 0, or 1 for FUNORD; NV for any NaN in FLT and FLE, for a signaling one in FEQ and FUNORD', () => {
    for (const [a, b] of [
      [QNAN7, v('1')],
      [v('1'), QNAN7],
      [SNAN, v('1')],
      [v('1'), SNAN],
    ]) {
      const signalingInput = a === SNAN || b === SNAN;
      for (const predicate of quiet) {
        expectResult(
          fcompare(a, b, binary32, predicate),
          predicate === 'unordered' ? 1n : 0n,
          signalingInput ? 'NV' : ''
        );
      }
      for (const predicate of signaling) {
        expectResult(fcompare(a, b, binary32, predicate), 0n, 'NV');
      }
    }
  });

  it('−0 = +0; ±∞ are ordered', () => {
    expectResult(fcompare(NEG_ZERO, ZERO, binary32, 'equal'), 1n);
    expectResult(fcompare(NEG_ZERO, ZERO, binary32, 'less'), 0n);
    expectResult(fcompare(NEG_ZERO, ZERO, binary32, 'less-or-equal'), 1n);
    expectResult(fcompare(NEG | INF, MAX | NEG, binary32, 'less'), 1n);
    expectResult(fcompare(INF, INF, binary32, 'equal'), 1n);
    expectResult(fcompare(MAX, INF, binary32, 'less'), 1n);
    expectResult(fcompare(INF, MAX, binary32, 'less-or-equal'), 0n);
  });

  it('the 8-bit formats have no signaling NaN: FEQ raises nothing, FLT raises NV', () => {
    expectResult(fcompare(0x7fn, 0x7fn, e4m3, 'equal'), 0n);
    expectResult(fcompare(0x7fn, 0n, e4m3, 'less'), 0n, 'NV');
    expectResult(fcompare(0x7dn, 0n, e5m2, 'unordered'), 1n);
  });
});

describe('NaN propagation', () => {
  it('both inputs NaN, in each order and kind: the first signaling NaN, else the first quiet one', () => {
    const SNAN2 = 0xff800002n; // negative, payload 2
    const q = (x: bigint) => x | 0x400000n;
    expectResult(fadd(QNAN7, QNAN9, binary32), QNAN7);
    expectResult(fadd(QNAN9, QNAN7, binary32), QNAN9);
    expectResult(fadd(QNAN7, SNAN, binary32), q(SNAN), 'NV');
    expectResult(fadd(SNAN, QNAN7, binary32), q(SNAN), 'NV');
    expectResult(fmul(SNAN, SNAN2, binary32), q(SNAN), 'NV');
    expectResult(fmul(SNAN2, SNAN, binary32), q(SNAN2), 'NV');
    expectResult(fdiv(v('1'), QNAN9, binary32), QNAN9);
    expectResult(ffma(QNAN7, SNAN2, QNAN9, binary32), q(SNAN2), 'NV');
    expectResult(ffma(QNAN7, v('1'), SNAN, binary32), q(SNAN), 'NV');
    expectResult(ffma(v('1'), v('1'), QNAN9, binary32), QNAN9);
    // the sign and payload are kept; the 8-bit NaNs pass as they are
    expectResult(fsqrt(SNAN2, binary32), q(SNAN2), 'NV');
    expectResult(fadd(0xfdn, 0x7en, e5m2), 0xfdn);
    expectResult(fadd(v('1', e4m3), 0xffn, e4m3), 0xffn);
  });
});

describe('ITOF', () => {
  it('2^24 + 1 is a tie in binary32: 2^24', () => {
    expectResult(itof(2n ** 24n + 1n, binary32), bits32(2 ** 24), 'NX');
    expectResult(itof(2n ** 24n + 1n, binary32, 'up'), bits32(2 ** 24 + 2), 'NX');
    expectResult(itof(2n ** 24n + 3n, binary32), bits32(2 ** 24 + 4), 'NX');
  });

  it('int8 −128 is E4M3 −128; int16 1000 is E4M3 NaN with OF; 0 is +0', () => {
    expectResult(itof(-128n, e4m3), v('-128', e4m3));
    expectResult(itof(1000n, e4m3), 0x7fn, 'OF NX');
    expectResult(itof(-1000n, e4m3), 0xffn, 'OF NX');
    expectResult(itof(0n, binary32), ZERO);
  });

  it('the overflow thresholds under nearest are the halfway points above the largest value', () => {
    expectResult(itof(464n, e4m3), v('448', e4m3), 'NX'); // a tie: 448 is even
    expectResult(itof(465n, e4m3), 0x7fn, 'OF NX');
    expectResult(itof(61439n, e5m2), v('57344', e5m2), 'NX');
    expectResult(itof(61440n, e5m2), infinity(e5m2), 'OF NX');
    expectResult(itof(65519n, binary16), v('65504', binary16), 'NX');
    expectResult(itof(65520n, binary16), infinity(binary16), 'OF NX');
    expectResult(itof(2n ** 128n - 2n ** 103n - 1n, binary32), MAX, 'NX');
    expectResult(itof(2n ** 128n - 2n ** 103n, binary32), INF, 'OF NX');
    // a 1024-bit integer overflows binary64 too, and bfloat16 from 2^128 − 2^119
    expectResult(itof(2n ** 1024n - 1n, binary64), infinity(binary64), 'OF NX');
    expectResult(itof(2n ** 128n - 2n ** 119n, bfloat16), infinity(bfloat16), 'OF NX');
  });
});

describe('FTOI', () => {
  const MASK32 = 0xffffffffn;
  const INT32_MAX = 2n ** 31n - 1n;
  const INT32_MIN = -(2n ** 31n) & MASK32;

  it('NaN is 0 with NV; ±∞ are the limits with NV', () => {
    expectResult(ftoi(QNAN, binary32, 32, true), 0n, 'NV');
    expectResult(ftoi(NEG | SNAN, binary32, 32, false), 0n, 'NV');
    expectResult(ftoi(INF, binary32, 32, true), INT32_MAX, 'NV');
    expectResult(ftoi(NEG | INF, binary32, 32, true), INT32_MIN, 'NV');
    expectResult(ftoi(INF, binary32, 32, false), MASK32, 'NV');
    expectResult(ftoi(NEG | INF, binary32, 32, false), 0n, 'NV');
    expectResult(ftoi(0x7fn, e4m3, 8, true), 0n, 'NV');
  });

  it('2^31 is int32 max with NV; −2^31 fits', () => {
    expectResult(ftoi(v('2147483648'), binary32, 32, true), INT32_MAX, 'NV');
    expectResult(ftoi(v('-2147483648'), binary32, 32, true), INT32_MIN);
    expectResult(ftoi(v('-2147483904'), binary32, 32, true), INT32_MIN, 'NV');
  });

  it('−0.5 is 0 with NX (signed and unsigned); −1.0 unsigned is 0 with NV; ±0 is 0', () => {
    expectResult(ftoi(v('-0.5'), binary32, 32, true), 0n, 'NX');
    expectResult(ftoi(v('-0.5'), binary32, 32, false), 0n, 'NX');
    expectResult(ftoi(v('-1'), binary32, 32, false), 0n, 'NV');
    expectResult(ftoi(NEG_ZERO, binary32, 32, true), 0n);
    expectResult(ftoi(v('-3.7'), binary32, 32, true), -3n & MASK32, 'NX');
    expectResult(ftoi(1n, binary32, 8, true), 0n, 'NX'); // the smallest subnormal
  });

  it('a binary256 near 2^262143 clamps to 1024 bits from its exponent', () => {
    const big = maxFiniteMagnitude(binary256);
    expectResult(ftoi(big, binary256, 1024, true), 2n ** 1023n - 1n, 'NV');
    expectResult(ftoi(big | signBit(binary256), binary256, 1024, true), 2n ** 1023n, 'NV');
    expectResult(ftoi(big, binary256, 1024, false), 2n ** 1024n - 1n, 'NV');
    // and the smallest subnormal truncates to 0 without a mask as wide as its exponent
    expectResult(ftoi(1n, binary256, 1024, true), 0n, 'NX');
  });

  it('never shifts by an exponent out of range', () => {
    // No bigint holds 2^(2^39), so a shift by this exponent throws
    const deep: FloatFormat = { ...binary256, bits: 53, exponentBits: 40, mantissaBits: 12 };
    deep.bias = 2 ** 39 - 1;
    const big = maxFiniteMagnitude(deep);
    expect(() => 1n << BigInt(deep.bias)).toThrow(RangeError);
    expectResult(ftoi(big, deep, 1024, true), 2n ** 1023n - 1n, 'NV');
    expectResult(ftoi(big | signBit(deep), deep, 1024, true), 2n ** 1023n, 'NV');
    expectResult(ftoi(1n, deep, 1024, true), 0n, 'NX');
  });
});

describe('FCVT', () => {
  it('binary32 0.1 widens to binary64 exactly; binary64 0.1 narrows to binary32 with NX', () => {
    expectResult(fcvt(v('0.1'), binary32, binary64), bits64(Math.fround(0.1)));
    expectResult(fcvt(bits64(0.1), binary64, binary32), v('0.1'), 'NX');
  });

  it('70000 into binary16 is +∞ with OF; 1e-8 into binary16 is tiny, with UF and NX', () => {
    expectResult(fcvt(v('70000'), binary32, binary16), infinity(binary16), 'OF NX');
    expectResult(
      fcvt(v('70000'), binary32, binary16, 'toward-zero'),
      v('65504', binary16),
      'OF NX'
    );
    // 1e-8 is about 0.17 of binary16's smallest subnormal 2^-24: rounds to 0
    expectResult(fcvt(v('1e-8'), binary32, binary16), 0n, 'UF NX');
  });

  it("a signaling NaN is quieted, with its payload's top bits, and NV", () => {
    // binary64 sNaN, payload 0x5_0000_0000_0001: binary32 keeps the top 22 payload bits
    const s64 = 0x7ff5000000000001n;
    expectResult(fcvt(s64, binary64, binary32), 0x7fe80000n, 'NV');
    // widening pads with zeros
    expectResult(fcvt(SNAN, binary32, binary64), 0x7ff80000a0000000n, 'NV');
    // bfloat16 keeps the top 6 payload bits of a binary32 NaN; the quiet bit makes it a NaN
    expectResult(fcvt(0xffc00001n, binary32, bfloat16), 0xffc0n);
    // the same format: unchanged, but for a signaling NaN, which is quieted
    expectResult(fcvt(SNAN, binary32, binary32), SNAN | 0x400000n, 'NV');
    expectResult(fcvt(v('1.5'), binary32, binary32), v('1.5'));
  });

  it("a NaN to or from E4M3 or E5M2 is the target's canonical NaN, with the sign", () => {
    expectResult(fcvt(QNAN9, binary32, e4m3), 0xffn);
    expectResult(fcvt(QNAN7, binary32, e4m3), 0x7fn);
    expectResult(fcvt(NEG | SNAN, binary32, e5m2), 0xfen, 'NV');
    expectResult(fcvt(0xfdn, e5m2, binary16), 0xfe00n);
    expectResult(fcvt(0x7fn, e4m3, e5m2), 0x7en);
  });

  // E4M3's rule (FLOAT_OPERATION.md, "NaN, zeros and infinities"): its NaN stands in where IEEE
  // would give ±∞, with the flags IEEE would raise (none: an infinity converts exactly)
  it('±∞ converts exactly; into E4M3 it is the NaN of that sign, in every mode, with no flag', () => {
    for (const mode of ROUNDING_MODES) {
      expectResult(fcvt(NEG | INF, binary32, binary64, mode), 0xfff0000000000000n);
      expectResult(fcvt(INF, binary32, e4m3, mode), 0x7fn);
      expectResult(fcvt(NEG | INF, binary32, e4m3, mode), 0xffn);
      expectResult(fcvt(infinity(e5m2), e5m2, e4m3, mode), 0x7fn);
      expectResult(fcvt(infinity(binary256) | signBit(binary256), binary256, e4m3, mode), 0xffn);
    }
  });

  it('E4M3 overflow is its NaN; E5M2 overflow is ∞, both under nearest', () => {
    expectResult(fcvt(v('1000'), binary32, e4m3), 0x7fn, 'OF NX');
    expectResult(fcvt(v('1e6'), binary32, e5m2), infinity(e5m2), 'OF NX');
    expectResult(fcvt(v('1e6'), binary32, e5m2, 'down'), v('57344', e5m2), 'OF NX');
  });

  it('far exponents are decided before any shift', () => {
    expectResult(fcvt(maxFiniteMagnitude(binary256), binary256, e4m3), 0x7fn, 'OF NX');
    expectResult(fcvt(1n, binary256, binary32), 0n, 'UF NX');
    expectResult(fcvt(1n, binary256, binary32, 'up'), 1n, 'UF NX');
    // binary32's smallest subnormal, 2^-149, is a normal binary256
    const minSubnormal32 = BigInt(-149 + binary256.bias) << BigInt(binary256.mantissaBits);
    expectResult(fcvt(1n, binary32, binary256), minSubnormal32);
  });
});

describe('roundScaled', () => {
  it('the overflow table, per format and mode (E4M3: its NaN for ∞)', () => {
    for (const format of ALL) {
      const inf = infinityPattern(format) ?? canonicalNaN(format);
      const max = maxFiniteMagnitude(format);
      const sign = signBit(format);
      const expected: Record<RoundingMode, [bigint, bigint]> = {
        'nearest-even': [inf, sign | inf],
        'toward-zero': [max, sign | max],
        up: [inf, sign | max],
        down: [max, sign | inf],
      };
      for (const mode of ROUNDING_MODES) {
        // 2^(emax + 1), one beyond every finite value
        const exponent = 2 ** format.exponentBits - format.bias;
        expectResult(
          roundScaled(false, 1n, 1n, exponent, format, mode),
          expected[mode][0],
          'OF NX'
        );
        expectResult(roundScaled(true, 1n, 1n, exponent, format, mode), expected[mode][1], 'OF NX');
      }
    }
  });

  it('checks the exponent before it shifts: 2^±2^40 costs nothing', () => {
    // A shift by 2^40 would throw (BigInt's size limit)
    expectResult(roundScaled(false, 3n, 1n, 2 ** 40, binary64), infinity(binary64), 'OF NX');
    expectResult(roundScaled(true, 3n, 7n, -(2 ** 40), binary64), signBit(binary64), 'UF NX');
    expectResult(
      roundScaled(true, 3n, 7n, -(2 ** 40), binary64, 'down'),
      signBit(binary64) | 1n,
      'UF NX'
    );
  });

  it('zero is the zero of its sign; an exact value raises nothing', () => {
    expectResult(roundScaled(true, 0n, 1n, 5, binary32), NEG_ZERO);
    expectResult(roundScaled(false, 3n, 2n, 0, binary32), v('1.5'));
    expectResult(roundScaled(false, 1n, 1n, -149, binary32), 1n);
  });
});

describe('WebAssembly conversion instructions as the oracle', () => {
  const wasm = wasmConversions();
  const random = randomBits(0x93_c0_4e_e1n);
  const N = 20_000;

  /** Random binary64 patterns: every class, and values near the integer limits */
  const sample = (i: number) => {
    switch (i % 3) {
      case 0:
        return random(64);
      case 1:
        // |x| in [2^29, 2^34) and [2^61, 2^66): around int32 and int64's ends
        return bits64(
          (random(1) ? -1 : 1) *
            2 ** (29 + (Number(random(3)) % 5)) *
            (1 + Number(random(20)) / 2 ** 20)
        );
      default:
        return bits64(
          (random(1) ? -1 : 1) *
            2 ** (61 + (Number(random(3)) % 5)) *
            (1 + Number(random(20)) / 2 ** 20)
        );
    }
  };

  it('ITOF int64 → binary64 and binary32: f64.convert_i64_s, f64.convert_i64_u, f32.convert_i64_s', () => {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      const u = random(1 + Number(random(6)));
      const s = BigInt.asIntN(64, random(64) >> random(6));
      const pairs: [string, bigint, bigint][] = [
        ['s64', itof(s, binary64).pattern, bits64(wasm.f64_convert_i64_s(s))],
        ['u64', itof(u, binary64).pattern, bits64(wasm.f64_convert_i64_u(BigInt.asIntN(64, u)))],
        ['s32', itof(s, binary32).pattern, bits32(wasm.f32_convert_i64_s(s))],
      ];
      for (const [name, mine, theirs] of pairs) if (mine !== theirs) bad.push(`${name} ${s} ${u}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('FTOI binary64 → int32 and int64, signed and unsigned: the trunc_sat instructions', () => {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      const p = sample(i);
      const x = f64(p);
      const pairs: [string, bigint, bigint][] = [
        ['i32s', ftoi(p, binary64, 32, true).pattern, BigInt(wasm.i32_trunc_sat_f64_s(x) >>> 0)],
        ['i32u', ftoi(p, binary64, 32, false).pattern, BigInt(wasm.i32_trunc_sat_f64_u(x) >>> 0)],
        [
          'i64s',
          ftoi(p, binary64, 64, true).pattern,
          BigInt.asUintN(64, wasm.i64_trunc_sat_f64_s(x)),
        ],
        [
          'i64u',
          ftoi(p, binary64, 64, false).pattern,
          BigInt.asUintN(64, wasm.i64_trunc_sat_f64_u(x)),
        ],
      ];
      for (const [name, mine, theirs] of pairs) if (mine !== theirs) bad.push(`${name} ${x}`);

      // the flags from their definitions: NV for NaN or a clamp, NX for a dropped fraction in range
      const r = ftoi(p, binary64, 32, true);
      const t = Math.trunc(x);
      const inRange = t >= -(2 ** 31) && t <= 2 ** 31 - 1;
      const expected = flags(!inRange || Number.isNaN(x) ? 'NV' : t !== x ? 'NX' : '');
      if (show({ pattern: 0n, flags: r.flags }) !== show({ pattern: 0n, flags: expected })) {
        bad.push(`flags ${x}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('FCVT binary64 → binary32 (f32.demote_f64) and binary32 → binary64 (f64.promote_f32)', () => {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      // every class, and values around binary32's range ends
      const p =
        i % 2
          ? random(64)
          : bits64(
              (random(1) ? -1 : 1) *
                2 ** (Number(random(9)) - 256) *
                (1 + Number(random(52)) / 2 ** 52)
            );
      const demoted = fcvt(p, binary64, binary32).pattern;
      const theirs = bits32(wasm.f32_demote_f64(f64(p)));
      const bothNaN = isNaNPattern(demoted, binary32) && isNaNPattern(theirs, binary32);
      if (demoted !== theirs && !bothNaN) bad.push(`demote ${p.toString(16)}`);

      const q = random(32);
      const promoted = fcvt(q, binary32, binary64).pattern;
      const back = bits64(wasm.f64_promote_f32(f32(q)));
      if (
        promoted !== back &&
        !(isNaNPattern(promoted, binary64) && isNaNPattern(back, binary64))
      ) {
        bad.push(`promote ${q.toString(16)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

describe('timing bounds for the far cases', () => {
  // Generous ceilings: they catch a path that builds a BigInt of half a million bits (about a
  // millisecond per call), not a slow machine (a few microseconds per call) or one that is busy
  // with something else for a moment: the best of three tries counts
  const timed = (n: number, fn: () => void) => {
    const tries = [0, 1, 2].map(() => {
      const start = performance.now();
      for (let i = 0; i < n; i++) fn();
      return performance.now() - start;
    });
    return Math.min(...tries);
  };
  const big = maxFiniteMagnitude(binary256) - 12345n; // near the largest
  const tiny = 0x1234567n; // a subnormal
  const one = BigInt(binary256.bias) << BigInt(binary256.mantissaBits);

  it('binary256 largest + a subnormal: 500 additions under 100 ms', () => {
    expectResult(fadd(big, tiny, binary256), big, 'NX');
    expectResult(fadd(big, tiny, binary256, 'up'), big + 1n, 'NX');
    expect(timed(500, () => fadd(big, tiny, binary256, 'up'))).toBeLessThan(100);
  });

  it('FMA with a far addend: 500 under 100 ms', () => {
    expectResult(ffma(big, one, tiny | signBit(binary256), binary256, 'down'), big - 1n, 'NX');
    expect(timed(500, () => ffma(big, one, tiny, binary256))).toBeLessThan(100);
    expect(timed(500, () => ffma(tiny, tiny, big, binary256))).toBeLessThan(100);
  });

  it('FTOI of a huge binary256 into 1024 bits: 2,000 under 100 ms', () => {
    expect(timed(2000, () => ftoi(big, binary256, 1024, true))).toBeLessThan(100);
    expect(timed(2000, () => ftoi(tiny, binary256, 1024, true))).toBeLessThan(100);
  });

  it('FDIV and FCVT across the whole exponent range: 2,000 under 100 ms', () => {
    expect(timed(2000, () => fdiv(big, tiny, binary256))).toBeLessThan(100);
    expect(timed(2000, () => fcvt(tiny, binary256, binary16))).toBeLessThan(100);
  });
});
