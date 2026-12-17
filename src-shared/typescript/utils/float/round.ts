import {
  FloatFormat,
  canonicalNaN,
  infinityPattern,
  maxExponent,
  maxFiniteMagnitude,
  minExponent,
  signBit,
} from './formats';

/**
 * IEEE 754's rounding-direction attributes, by the names a float node stores
 * (FLOAT_OPERATION.md, "Rounding"): roundTiesToEven, roundTowardZero, roundTowardPositive and
 * roundTowardNegative
 */
export type RoundingMode = 'nearest-even' | 'toward-zero' | 'up' | 'down';

export const ROUNDING_MODES: readonly RoundingMode[] = [
  'nearest-even',
  'toward-zero',
  'up',
  'down',
];

/** IEEE 754's five exception flags, as one operation raises them */
export interface FloatFlags {
  /** NV: no meaningful result (0/0, ∞ − ∞, a signaling NaN input, an integer out of range) */
  invalid: boolean;
  /** DZ: a finite nonzero number divided by zero */
  divideByZero: boolean;
  /** OF: the result rounded with an unbounded exponent is beyond the largest finite value */
  overflow: boolean;
  /** UF: the result is tiny (below 2^emin after rounding) and inexact */
  underflow: boolean;
  /** NX: the result differs from the exact one */
  inexact: boolean;
}

/** A float result (or, for compares and `ftoi`, an integer's pattern) and the flags it raised */
export interface FloatResult {
  pattern: bigint;
  flags: FloatFlags;
}

export function noFlags(): FloatFlags {
  return { invalid: false, divideByZero: false, overflow: false, underflow: false, inexact: false };
}

/** The bit length of `n` (≥ 0), read from its hex digits: no binary string of a wide value */
export function bitLength(n: bigint): number {
  if (n === 0n) {
    return 0;
  }

  const hex = n.toString(16);

  return (hex.length - 1) * 4 + (32 - Math.clz32(parseInt(hex[0], 16)));
}

/**
 * The pattern IEEE's +∞ takes in `format`: +∞, or the positive NaN in E4M3, which has no infinity
 * (FLOAT_OPERATION.md: "NaN standing in for E4M3's missing infinity")
 */
export function infinityOf(format: FloatFormat): bigint {
  return infinityPattern(format) ?? canonicalNaN(format);
}

/** The magnitude an overflowed result takes in `mode` (FLOAT_OPERATION.md, "Rounding") */
function overflowMagnitude(negative: boolean, format: FloatFormat, mode: RoundingMode): bigint {
  const toInfinity =
    mode === 'nearest-even' || (mode === 'up' && !negative) || (mode === 'down' && negative);

  return toInfinity ? infinityOf(format) : maxFiniteMagnitude(format);
}

/**
 * Whether an inexact magnitude cut down to `q` moves up to `q + 1` in `mode`. `half` compares the
 * dropped part with half a unit: -1 below, 0 at, 1 above.
 */
function roundsAway(mode: RoundingMode, negative: boolean, half: number, odd: boolean): boolean {
  switch (mode) {
    case 'nearest-even':
      return half > 0 || (half === 0 && odd);
    case 'toward-zero':
      return false;
    case 'up':
      return !negative;
    case 'down':
      return negative;
  }
}

/**
 * `num / den × 2^shift` cut to an integer: the quotient, and where the remainder falls against
 * half a unit (null when exact)
 */
function cut(num: bigint, den: bigint, shift: number): { q: bigint; half: number | null } {
  const n = shift >= 0 ? num << BigInt(shift) : num;
  const d = shift >= 0 ? den : den << BigInt(-shift);
  const q = n / d;
  const r2 = (n - q * d) * 2n;

  return { q, half: r2 === 0n ? null : r2 < d ? -1 : r2 === d ? 0 : 1 };
}

/**
 * `±num / den × 2^exponent2` (num ≥ 0, den > 0), rounded once to `format` in `mode`, with the flags
 * it raises (FLOAT_OPERATION.md, "Rounding" and "Flags"):
 * - overflow gives ±∞ or ±max by the mode (E4M3: its NaN for ∞), with OF and NX;
 * - UF is raised when the result is tiny after rounding (below 2^emin when rounded to the
 *   format's precision with an unbounded exponent) and inexact;
 * - a nonzero value that rounds to zero keeps its sign; zero gives the zero of `negative`.
 *
 * The exponent stays apart from the BigInts: it is checked against the format's range before
 * anything is shifted, so a value far outside the range costs no more than one inside it, and
 * no shift is wider than the significands plus a few bits.
 */
export function roundScaled(
  negative: boolean,
  num: bigint,
  den: bigint,
  exponent2: number,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const sign = negative ? signBit(format) : 0n;

  if (num === 0n) {
    return { pattern: sign, flags };
  }

  const p = format.mantissaBits;
  const emin = minExponent(format);

  // t = floor(log2 of the value), from the bit lengths: nothing is shifted by exponent2
  let log2 = bitLength(num) - bitLength(den);
  if (log2 >= 0 ? num < den << BigInt(log2) : num << BigInt(-log2) < den) {
    log2--;
  }
  const t = log2 + exponent2;

  // At 2^(emax + 1) or above: beyond the largest finite value in every mode
  if (t > maxExponent(format)) {
    flags.overflow = flags.inexact = true;
    return { pattern: sign | overflowMagnitude(negative, format, mode), flags };
  }

  // Below half the smallest subnormal 2^(emin - p): zero, or the smallest subnormal when rounding
  // away from zero; tiny and inexact either way
  if (t < emin - p - 1) {
    flags.underflow = flags.inexact = true;
    const away = mode !== 'nearest-even' && roundsAway(mode, negative, -1, false);
    return { pattern: sign | (away ? 1n : 0n), flags };
  }

  // The last kept bit: 2^(t - p) for a normal result, 2^(emin - p) for a subnormal one
  const lsb = Math.max(t, emin) - p;
  const kept = cut(num, den, exponent2 - lsb);
  const half = kept.half;
  let q = kept.q;

  if (half !== null) {
    flags.inexact = true;
    if (roundsAway(mode, negative, half, (q & 1n) === 1n)) {
      q++;
    }
  }

  if (t < emin) {
    // Tininess after rounding: only a value in the binade just below 2^emin can round up to it
    // with an unbounded exponent (p + 1 bits at 2^(t - p))
    if (half !== null) {
      let tiny = true;

      if (t === emin - 1) {
        const unbounded = cut(num, den, exponent2 - (t - p));
        let u = unbounded.q;
        if (
          unbounded.half !== null &&
          roundsAway(mode, negative, unbounded.half, (u & 1n) === 1n)
        ) {
          u++;
        }
        tiny = u !== 1n << BigInt(p + 1);
      }

      flags.underflow = tiny;
    }

    // A subnormal significand; a carry to 2^p is the smallest normal, by the encoding
    return { pattern: sign | q, flags };
  }

  let biased = BigInt(t + format.bias);
  if (q === 1n << BigInt(p + 1)) {
    q >>= 1n;
    biased++;
  }

  const magnitude = (biased << BigInt(p)) | (q - (1n << BigInt(p)));

  // Rounded up past the largest finite value (E4M3: onto its NaN pattern, 480 unbounded)
  if (magnitude > maxFiniteMagnitude(format)) {
    flags.overflow = flags.inexact = true;
    return { pattern: sign | overflowMagnitude(negative, format, mode), flags };
  }

  return { pattern: sign | magnitude, flags };
}

/** A finite nonzero term `±significand × 2^exponent2` (significand > 0) */
export interface ScaledTerm {
  negative: boolean;
  significand: bigint;
  exponent2: number;
}

/**
 * `x + y`, exact enough to round once in `format`: `sum × 2^exponent2`, the sum a signed integer.
 *
 * The sticky alignment (FLOAT_OPERATION.md, "Performance"): when the smaller term ends more than
 * about p + 3 bits below the larger term's top, it can only decide the rounding direction. It is
 * replaced by one bit of its sign there, so binary256's largest value plus a subnormal never
 * builds a BigInt of half a million bits. The larger term `L` is a multiple of 2^floor, and every
 * rounding boundary of the sum (its representable values and their midpoints) is a multiple of
 * 2^floor too, so any smaller term in (0, 2^(floor - 1)) rounds the same and is inexact the same.
 */
export function addScaled(
  x: ScaledTerm,
  y: ScaledTerm,
  format: FloatFormat
): { sum: bigint; exponent2: number } {
  const topX = bitLength(x.significand) + x.exponent2;
  const topY = bitLength(y.significand) + y.exponent2;
  const [large, small] = topX >= topY ? [x, y] : [y, x];
  const topLarge = Math.max(topX, topY);
  const floor = Math.min(large.exponent2, topLarge - format.mantissaBits - 3);
  const s =
    bitLength(small.significand) + small.exponent2 < floor - 1
      ? { negative: small.negative, significand: 1n, exponent2: floor - 2 }
      : small;

  const exponent2 = Math.min(large.exponent2, s.exponent2);
  const l = large.significand << BigInt(large.exponent2 - exponent2);
  const r = s.significand << BigInt(s.exponent2 - exponent2);

  return { sum: (large.negative ? -l : l) + (s.negative ? -r : r), exponent2 };
}
