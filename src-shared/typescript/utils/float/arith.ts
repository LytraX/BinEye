import { DecodedFloat, decodeFloat } from './decode';
import { FloatFormat, canonicalNaN, signBit } from './formats';
import {
  FloatFlags,
  FloatResult,
  RoundingMode,
  ScaledTerm,
  addScaled,
  bitLength,
  infinityOf,
  noFlags,
  roundScaled,
} from './round';

/**
 * The float operations of FLOAT_OPERATION.md, "The operations": pure functions of bit patterns, a
 * format and a rounding mode. Each computes the exact result and rounds it once
 * (`roundScaled`). The NaN rules ("NaN, zeros and infinities") live here once:
 * - a NaN input propagates: the first signaling NaN in port order, else the first quiet one, with
 *   its quiet bit set and its sign and payload kept; a signaling one raises NV;
 * - an invalid operation with no NaN input gives the positive quiet NaN (`canonicalNaN`) and NV;
 * - where IEEE gives ±∞, E4M3 (no infinity) gives the NaN of that sign.
 */

/** IEEE 754 compare predicates: compareQuietEqual, compareSignalingLess, ...LessEqual, compareQuietUnordered */
export type FloatPredicate = 'equal' | 'less' | 'less-or-equal' | 'unordered';

function widthMask(format: FloatFormat): bigint {
  return (1n << BigInt(format.bits)) - 1n;
}

function quieted(pattern: bigint, format: FloatFormat): bigint {
  return format.quietBit ? pattern | (1n << BigInt(format.mantissaBits - 1)) : pattern;
}

function isNan(d: DecodedFloat): boolean {
  return d.class === 'nan';
}

function isSignaling(d: DecodedFloat): boolean {
  return d.class === 'nan' && d.nanKind === 'signaling';
}

/**
 * The result of an operation with a NaN input: the first signaling NaN of `patterns`, else the
 * first quiet one, quieted. Raises NV for a signaling one. Null when no input is a NaN.
 */
function propagatedNaN(
  patterns: bigint[],
  decoded: DecodedFloat[],
  format: FloatFormat,
  flags: FloatFlags
): bigint | null {
  const signaling = decoded.findIndex(isSignaling);
  const i = signaling >= 0 ? signaling : decoded.findIndex(isNan);

  if (i < 0) {
    return null;
  }

  if (signaling >= 0) {
    flags.invalid = true;
  }

  return quieted(patterns[i], format);
}

/** An invalid operation's result: the positive quiet NaN, and NV */
function invalidResult(format: FloatFormat, flags: FloatFlags): FloatResult {
  flags.invalid = true;
  return { pattern: canonicalNaN(format), flags };
}

function signOf(negative: boolean, format: FloatFormat): bigint {
  return negative ? signBit(format) : 0n;
}

/** ±∞ (E4M3: the NaN of that sign) */
function infinity(negative: boolean, format: FloatFormat): bigint {
  return signOf(negative, format) | infinityOf(format);
}

/** A finite nonzero decoded value as a term `±significand × 2^exponent2` (as `finiteValue`) */
function termOf(d: DecodedFloat): ScaledTerm {
  return {
    negative: d.negative,
    significand: d.significand,
    exponent2: d.exponent - d.format.mantissaBits,
  };
}

/**
 * The sign of an exact zero sum (IEEE 754 §6.3): the sign the two zeros share, else +0, or −0
 * when rounding down
 */
function zeroSumSign(xNegative: boolean, yNegative: boolean, mode: RoundingMode): boolean {
  return xNegative === yNegative ? xNegative : mode === 'down';
}

/** The rounded sum of two finite terms; an exact zero sum takes the sign rule */
function roundSum(x: ScaledTerm, y: ScaledTerm, format: FloatFormat, mode: RoundingMode) {
  const { sum, exponent2 } = addScaled(x, y, format);

  if (sum === 0n) {
    return { pattern: signOf(mode === 'down', format), flags: noFlags() };
  }

  return roundScaled(sum < 0n, sum < 0n ? -sum : sum, 1n, exponent2, format, mode);
}

function addOrSubtract(
  a: bigint,
  b: bigint,
  subtract: boolean,
  format: FloatFormat,
  mode: RoundingMode
): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const x = decodeFloat(a & mask, format);
  const yIn = decodeFloat(b & mask, format);
  // A NaN at B keeps its own sign: FSUB negates numbers, not the NaN it passes on
  const nan = propagatedNaN([a & mask, b & mask], [x, yIn], format, flags);

  if (nan !== null) {
    return { pattern: nan, flags };
  }

  const bPattern = subtract ? (b & mask) ^ signBit(format) : b & mask;
  const y = subtract ? decodeFloat(bPattern, format) : yIn;

  if (x.class === 'infinity' || y.class === 'infinity') {
    if (x.class === 'infinity' && y.class === 'infinity' && x.negative !== y.negative) {
      return invalidResult(format, flags);
    }

    return { pattern: x.class === 'infinity' ? a & mask : bPattern, flags };
  }

  if (x.class === 'zero' && y.class === 'zero') {
    return { pattern: signOf(zeroSumSign(x.negative, y.negative, mode), format), flags };
  }

  // A zero term leaves the other, which is a float already
  if (x.class === 'zero') {
    return { pattern: bPattern, flags };
  }

  if (y.class === 'zero') {
    return { pattern: a & mask, flags };
  }

  return roundSum(termOf(x), termOf(y), format, mode);
}

/** FADD: A + B, rounded once */
export function fadd(
  a: bigint,
  b: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  return addOrSubtract(a, b, false, format, mode);
}

/** FSUB: A − B, as A + (−B), rounded once. A NaN at B propagates with its own sign. */
export function fsub(
  a: bigint,
  b: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  return addOrSubtract(a, b, true, format, mode);
}

/** FMUL: A × B, rounded once; the sign is the exclusive-or of the signs, zeros included */
export function fmul(
  a: bigint,
  b: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const x = decodeFloat(a & mask, format);
  const y = decodeFloat(b & mask, format);
  const nan = propagatedNaN([a & mask, b & mask], [x, y], format, flags);

  if (nan !== null) {
    return { pattern: nan, flags };
  }

  const negative = x.negative !== y.negative;

  if (x.class === 'infinity' || y.class === 'infinity') {
    if (x.class === 'zero' || y.class === 'zero') {
      return invalidResult(format, flags);
    }

    return { pattern: infinity(negative, format), flags };
  }

  if (x.class === 'zero' || y.class === 'zero') {
    return { pattern: signOf(negative, format), flags };
  }

  const u = termOf(x);
  const v = termOf(y);

  return roundScaled(
    negative,
    u.significand * v.significand,
    1n,
    u.exponent2 + v.exponent2,
    format,
    mode
  );
}

/** FDIV: A ÷ B, rounded once. A finite nonzero A over zero is ±∞ with DZ. */
export function fdiv(
  a: bigint,
  b: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const x = decodeFloat(a & mask, format);
  const y = decodeFloat(b & mask, format);
  const nan = propagatedNaN([a & mask, b & mask], [x, y], format, flags);

  if (nan !== null) {
    return { pattern: nan, flags };
  }

  const negative = x.negative !== y.negative;

  if (x.class === 'infinity') {
    return y.class === 'infinity'
      ? invalidResult(format, flags)
      : { pattern: infinity(negative, format), flags };
  }

  if (y.class === 'infinity') {
    return { pattern: signOf(negative, format), flags };
  }

  if (y.class === 'zero') {
    if (x.class === 'zero') {
      return invalidResult(format, flags);
    }

    flags.divideByZero = true;
    return { pattern: infinity(negative, format), flags };
  }

  if (x.class === 'zero') {
    return { pattern: signOf(negative, format), flags };
  }

  const u = termOf(x);
  const v = termOf(y);

  // The exponents meet only in roundScaled, which checks them before it shifts
  return roundScaled(
    negative,
    u.significand,
    v.significand,
    u.exponent2 - v.exponent2,
    format,
    mode
  );
}

/** The integer square root: the largest s with s² ≤ n */
function isqrt(n: bigint): bigint {
  if (n < 2n) {
    return n;
  }

  // Newton's method from above
  let x = 1n << BigInt(Math.ceil(bitLength(n) / 2));

  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      return x;
    }
    x = y;
  }
}

/** FSQRT: √A, rounded once. √−0 is −0; a negative nonzero A (−∞ included) is invalid. */
export function fsqrt(
  a: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const pattern = a & widthMask(format);
  const x = decodeFloat(pattern, format);
  const nan = propagatedNaN([pattern], [x], format, flags);

  if (nan !== null) {
    return { pattern: nan, flags };
  }

  if (x.class === 'zero') {
    return { pattern, flags };
  }

  if (x.negative) {
    return invalidResult(format, flags);
  }

  if (x.class === 'infinity') {
    return { pattern, flags };
  }

  let { significand, exponent2 } = termOf(x);

  // An even exponent halves exactly
  if (exponent2 & 1) {
    significand <<= 1n;
    exponent2 -= 1;
  }

  // Scale by 4^k so the root has at least p + 4 bits: then the root's rounding boundaries are
  // even integers, and a root in (s, s + 1) rounds as s + 1/2 does
  const k = Math.max(0, format.mantissaBits + 4 - Math.floor(bitLength(significand) / 2));
  const scaled = significand << BigInt(2 * k);
  const s = isqrt(scaled);
  const exact = s * s === scaled;

  return roundScaled(
    false,
    exact ? s : 2n * s + 1n,
    exact ? 1n : 2n,
    exponent2 / 2 - k,
    format,
    mode
  );
}

/**
 * FMA: A × B + ADDEND, rounded once. 0 × ∞ raises NV even when ADDEND is a quiet NaN (the result
 * is then that NaN). An exact zero takes the sign rule of a sum, the product's sign being the
 * exclusive-or of the factors' even when it is zero.
 */
export function ffma(
  a: bigint,
  b: bigint,
  c: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const patterns = [a & mask, b & mask, c & mask];
  const [x, y, z] = patterns.map(p => decodeFloat(p, format));
  const zeroTimesInfinity =
    (x.class === 'zero' && y.class === 'infinity') ||
    (x.class === 'infinity' && y.class === 'zero');
  const nan = propagatedNaN(patterns, [x, y, z], format, flags);

  if (nan !== null) {
    if (zeroTimesInfinity) {
      flags.invalid = true;
    }
    return { pattern: nan, flags };
  }

  if (zeroTimesInfinity) {
    return invalidResult(format, flags);
  }

  const productNegative = x.negative !== y.negative;
  const productInfinite = x.class === 'infinity' || y.class === 'infinity';

  if (productInfinite || z.class === 'infinity') {
    if (productInfinite && z.class === 'infinity' && productNegative !== z.negative) {
      return invalidResult(format, flags);
    }

    return { pattern: productInfinite ? infinity(productNegative, format) : patterns[2], flags };
  }

  const productZero = x.class === 'zero' || y.class === 'zero';

  if (productZero) {
    return z.class === 'zero'
      ? { pattern: signOf(zeroSumSign(productNegative, z.negative, mode), format), flags }
      : { pattern: patterns[2], flags };
  }

  const u = termOf(x);
  const v = termOf(y);
  const product: ScaledTerm = {
    negative: productNegative,
    significand: u.significand * v.significand,
    exponent2: u.exponent2 + v.exponent2,
  };

  if (z.class === 'zero') {
    return roundScaled(product.negative, product.significand, 1n, product.exponent2, format, mode);
  }

  return roundSum(product, termOf(z), format, mode);
}

/** FNEG: the sign bit flipped, NaNs included; nothing quieted, no flag */
export function fneg(a: bigint, format: FloatFormat): FloatResult {
  return { pattern: (a & widthMask(format)) ^ signBit(format), flags: noFlags() };
}

/** FABS: the sign bit cleared, NaNs included; nothing quieted, no flag */
export function fabs(a: bigint, format: FloatFormat): FloatResult {
  return { pattern: a & (signBit(format) - 1n), flags: noFlags() };
}

/** A non-NaN value's place in the order of values: −0 and +0 are the same place */
function valueKey(d: DecodedFloat, pattern: bigint): bigint {
  const magnitude = pattern & (signBit(d.format) - 1n);
  return d.negative ? -magnitude : magnitude;
}

function minOrMax(a: bigint, b: bigint, format: FloatFormat, max: boolean): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const pa = a & mask;
  const pb = b & mask;
  const x = decodeFloat(pa, format);
  const y = decodeFloat(pb, format);
  const nan = propagatedNaN([pa, pb], [x, y], format, flags);

  if (nan !== null) {
    return { pattern: nan, flags };
  }

  const ka = valueKey(x, pa);
  const kb = valueKey(y, pb);
  // −0 is below +0; equal values otherwise are the same pattern
  const aBelow = ka < kb || (ka === kb && x.negative && !y.negative);

  return { pattern: aBelow !== max ? pa : pb, flags };
}

/** FMIN: IEEE 754-2019 `minimum`: a NaN input gives a NaN, and −0 is below +0 */
export function fmin(a: bigint, b: bigint, format: FloatFormat): FloatResult {
  return minOrMax(a, b, format, false);
}

/** FMAX: IEEE 754-2019 `maximum`: a NaN input gives a NaN, and −0 is below +0 */
export function fmax(a: bigint, b: bigint, format: FloatFormat): FloatResult {
  return minOrMax(a, b, format, true);
}

/**
 * FEQ, FLT, FLE and FUNORD: 1 or 0 as the pattern. −0 equals +0; a NaN makes every predicate 0
 * but `unordered`. The quiet predicates (`equal`, `unordered`) raise NV for a signaling NaN, the
 * signaling ones (`less`, `less-or-equal`) for any NaN.
 */
export function fcompare(
  a: bigint,
  b: bigint,
  format: FloatFormat,
  predicate: FloatPredicate
): FloatResult {
  const flags = noFlags();
  const mask = widthMask(format);
  const pa = a & mask;
  const pb = b & mask;
  const x = decodeFloat(pa, format);
  const y = decodeFloat(pb, format);

  if (isNan(x) || isNan(y)) {
    const signalingPredicate = predicate === 'less' || predicate === 'less-or-equal';
    flags.invalid = signalingPredicate || isSignaling(x) || isSignaling(y);
    return { pattern: predicate === 'unordered' ? 1n : 0n, flags };
  }

  const ka = valueKey(x, pa);
  const kb = valueKey(y, pb);
  const holds =
    predicate === 'equal'
      ? ka === kb
      : predicate === 'less'
        ? ka < kb
        : predicate === 'less-or-equal'
          ? ka <= kb
          : false;

  return { pattern: holds ? 1n : 0n, flags };
}

/** ITOF: the integer `value` (its exact value, by its own sign), rounded once to `format`. 0 is +0. */
export function itof(
  value: bigint,
  format: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const negative = value < 0n;
  return roundScaled(negative, negative ? -value : value, 1n, 0, format, mode);
}

/**
 * FTOI: `a` truncated toward zero to an integer of `bits` bits, as its two's-complement pattern
 * (decision 7). NaN gives 0, and ±∞ or a value out of range gives the nearer limit, all with NV
 * and without NX. A dropped fraction raises NX. The range is decided from the exponent before any
 * shift, so a binary256 near 2^262143 costs no more than 1.0.
 */
export function ftoi(a: bigint, format: FloatFormat, bits: number, signed: boolean): FloatResult {
  const flags = noFlags();
  const x = decodeFloat(a & widthMask(format), format);
  const max = signed ? (1n << BigInt(bits - 1)) - 1n : (1n << BigInt(bits)) - 1n;
  const min = signed ? -(1n << BigInt(bits - 1)) : 0n;
  const outOfRange = (negative: boolean): FloatResult => {
    flags.invalid = true;
    return { pattern: (negative ? min : max) & ((1n << BigInt(bits)) - 1n), flags };
  };

  if (isNan(x)) {
    flags.invalid = true;
    return { pattern: 0n, flags };
  }

  if (x.class === 'infinity') {
    return outOfRange(x.negative);
  }

  if (x.class === 'zero') {
    return { pattern: 0n, flags };
  }

  const { significand, exponent2 } = termOf(x);

  // At 2^bits or above, out of range for either sign, read from the exponent alone
  if (bitLength(significand) + exponent2 > bits) {
    return outOfRange(x.negative);
  }

  let magnitude: bigint;
  let dropped: boolean;

  if (exponent2 >= 0) {
    magnitude = significand << BigInt(exponent2);
    dropped = false;
  } else if (-exponent2 >= bitLength(significand)) {
    // Below 1: truncates to 0, without building a mask as wide as the exponent
    magnitude = 0n;
    dropped = true;
  } else {
    magnitude = significand >> BigInt(-exponent2);
    dropped = (significand & ((1n << BigInt(-exponent2)) - 1n)) !== 0n;
  }

  const value = x.negative ? -magnitude : magnitude;

  if (value > max || value < min) {
    return outOfRange(x.negative);
  }

  flags.inexact = dropped;
  return { pattern: value & ((1n << BigInt(bits)) - 1n), flags };
}

/**
 * FCVT: `a`, read in `format`, rounded once to `target`. Widening is exact; narrowing raises OF,
 * UF and NX as arithmetic does. NaNs (FLOAT_OPERATION.md, "Conversions"):
 * - between IEEE formats (bfloat16 counts) the sign and the top bits of the payload are kept (the
 *   fractions aligned at their top bits), and the quiet bit is set;
 * - to or from E4M3 or E5M2, the target's canonical NaN with the sign kept;
 * - a signaling NaN raises NV.
 * ±∞ gives the target's ±∞ (E4M3: the NaN of that sign), exactly. With `format` equal to `target`
 * the value passes unchanged, but for a signaling NaN, which is quieted.
 */
export function fcvt(
  a: bigint,
  format: FloatFormat,
  target: FloatFormat,
  mode: RoundingMode = 'nearest-even'
): FloatResult {
  const flags = noFlags();
  const pattern = a & widthMask(format);
  const x = decodeFloat(pattern, format);

  if (isNan(x)) {
    if (isSignaling(x)) {
      flags.invalid = true;
    }

    if (format === target) {
      return { pattern: quieted(pattern, format), flags };
    }

    const sign = signOf(x.negative, target);

    if (!format.quietBit || !target.quietBit) {
      return { pattern: sign | canonicalNaN(target), flags };
    }

    const shift = target.mantissaBits - format.mantissaBits;
    const fraction = shift >= 0 ? x.fraction << BigInt(shift) : x.fraction >> BigInt(-shift);

    return { pattern: quieted(sign | infinityOf(target) | fraction, target), flags };
  }

  if (format === target) {
    return { pattern, flags };
  }

  if (x.class === 'infinity') {
    return { pattern: infinity(x.negative, target), flags };
  }

  if (x.class === 'zero') {
    return { pattern: signOf(x.negative, target), flags };
  }

  const { significand, exponent2 } = termOf(x);

  return roundScaled(x.negative, significand, 1n, exponent2, target, mode);
}
