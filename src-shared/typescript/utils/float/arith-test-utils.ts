/**
 * Test oracles for the float operations (FLOAT_OPERATION.md, "The test plan"), computed at test
 * time and never stored. The reference rounding takes another path than `roundScaled`: the
 * nearest float from the core's `roundToFormat` (its own tests check it against `Number()`), moved
 * to its neighbour with `nextUp` / `nextDown` when the exact value is on the other side, and the
 * flags from their definitions, as comparisons of exact rationals.
 */
import { DecodedFloat, decodeFloat, finiteValue } from './decode';
import {
  FloatFormat,
  canonicalNaN,
  infinityPattern,
  maxFiniteMagnitude,
  minExponent,
  signBit,
} from './formats';
import { nextDown, nextUp } from './neighbours';
import { roundToFormat } from './parse';
import { FloatFlags, FloatResult, ROUNDING_MODES, RoundingMode } from './round';

export type Results = Record<RoundingMode, FloatResult>;

/** `x`, which the caller knows is there */
export function must<T>(x: T | null, what: string): T {
  if (x === null) throw new Error(`no ${what}`);
  return x;
}

/** A finite pattern's value `significand × 2^exponent2` */
function valueOf(d: DecodedFloat) {
  return must(finiteValue(d), 'finite value');
}

/** A seeded generator of random bigints (xorshift64*) */
export function randomBits(seed: bigint) {
  let s = seed;
  const M = (1n << 64n) - 1n;
  const next64 = () => {
    s ^= s >> 12n;
    s ^= (s << 25n) & M;
    s ^= s >> 27n;
    return (s * 0x2545f4914f6cdd1dn) & M;
  };
  return (bits: number) => {
    let v = 0n;
    for (let i = 0; i < bits; i += 64) v = (v << 64n) | next64();
    return v & ((1n << BigInt(bits)) - 1n);
  };
}

export type Random = ReturnType<typeof randomBits>;

/** A random integer in [0, n) */
export function below(random: Random, n: number): number {
  return Number(random(32) % BigInt(n));
}

/** Flags from their marks: `flags('NV DZ OF UF NX')` */
export function flags(marks = ''): FloatFlags {
  const set = new Set(marks.split(' ').filter(Boolean));
  return {
    invalid: set.has('NV'),
    divideByZero: set.has('DZ'),
    overflow: set.has('OF'),
    underflow: set.has('UF'),
    inexact: set.has('NX'),
  };
}

/** The marks of raised flags, for readable failures: `'OF NX'` */
export function marks(f: FloatFlags): string {
  return [
    f.invalid && 'NV',
    f.divideByZero && 'DZ',
    f.overflow && 'OF',
    f.underflow && 'UF',
    f.inexact && 'NX',
  ]
    .filter(Boolean)
    .join(' ');
}

/** A result as one comparable string: `0x7f800000 OF NX` */
export function show(r: FloatResult): string {
  return `0x${r.pattern.toString(16)} ${marks(r.flags)}`.trim();
}

/** The same pattern and the same five flags */
export function sameResult(x: FloatResult, y: FloatResult): boolean {
  const f = x.flags;
  const g = y.flags;
  return (
    x.pattern === y.pattern &&
    f.invalid === g.invalid &&
    f.divideByZero === g.divideByZero &&
    f.overflow === g.overflow &&
    f.underflow === g.underflow &&
    f.inexact === g.inexact
  );
}

const dv = new DataView(new ArrayBuffer(8));

export function f64(pattern: bigint): number {
  dv.setBigUint64(0, pattern);
  return dv.getFloat64(0);
}

export function bits64(x: number): bigint {
  dv.setFloat64(0, x);
  return dv.getBigUint64(0);
}

export function f32(pattern: bigint): number {
  dv.setUint32(0, Number(pattern));
  return dv.getFloat32(0);
}

export function bits32(x: number): bigint {
  dv.setFloat32(0, x);
  return BigInt(dv.getUint32(0));
}

/**
 * The value of a pattern as a JS number, exact for every format up to 64 bits (their values are
 * all binary64 values)
 */
export function toNumber(pattern: bigint, format: FloatFormat): number {
  const d = decodeFloat(pattern, format);

  if (d.class === 'nan') return NaN;
  if (d.class === 'infinity') return d.negative ? -Infinity : Infinity;

  const v = valueOf(d);
  const magnitude = Number(v.significand) * 2 ** v.exponent2;

  return d.negative ? -magnitude : magnitude;
}

export function isNaNPattern(pattern: bigint, format: FloatFormat): boolean {
  return decodeFloat(pattern, format).class === 'nan';
}

/** A finite pattern of `format` with the given unbiased exponent and a random fraction */
export function patternWith(
  format: FloatFormat,
  exponent: number,
  random: Random,
  negative = false
): bigint {
  const biased = Math.min(Math.max(exponent + format.bias, 1), 2 ** format.exponentBits - 2);
  const fraction = random(format.mantissaBits);
  return (
    (negative ? signBit(format) : 0n) | (BigInt(biased) << BigInt(format.mantissaBits)) | fraction
  );
}

/** A random normal pattern with its exponent within ±spread of 0 */
export function randomNormal(format: FloatFormat, spread: number, random: Random): bigint {
  return patternWith(format, below(random, 2 * spread + 1) - spread, random, random(1) === 1n);
}

// --- exact rationals ---

/** An exact value `±num / den` (num ≥ 0, den > 0) */
export interface Q {
  negative: boolean;
  num: bigint;
  den: bigint;
}

export function qOf(d: DecodedFloat): Q {
  const v = valueOf(d);

  return v.exponent2 >= 0
    ? { negative: d.negative, num: v.significand << BigInt(v.exponent2), den: 1n }
    : { negative: d.negative, num: v.significand, den: 1n << BigInt(-v.exponent2) };
}

function signed(x: Q): bigint {
  return x.negative ? -x.num : x.num;
}

function fromSigned(n: bigint, den: bigint): Q {
  return { negative: n < 0n, num: n < 0n ? -n : n, den };
}

export const qAdd = (x: Q, y: Q): Q =>
  fromSigned(signed(x) * y.den + signed(y) * x.den, x.den * y.den);
export const qMul = (x: Q, y: Q): Q => ({
  negative: x.negative !== y.negative,
  num: x.num * y.num,
  den: x.den * y.den,
});
export const qDiv = (x: Q, y: Q): Q => ({
  negative: x.negative !== y.negative,
  num: x.num * y.den,
  den: x.den * y.num,
});

/** The sign of `num / den − sig × 2^e2` */
function compare(num: bigint, den: bigint, sig: bigint, e2: number): number {
  const l = e2 >= 0 ? num : num << BigInt(-e2);
  const r = e2 >= 0 ? den * (sig << BigInt(e2)) : den * sig;
  return l < r ? -1 : l > r ? 1 : 0;
}

function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

function compareToPattern(num: bigint, den: bigint, pattern: bigint, format: FloatFormat) {
  const v = valueOf(decodeFloat(pattern, format));
  return compare(num, den, v.significand, v.exponent2);
}

/**
 * The exact nonzero value `±num / den` rounded to `format` in each of the four modes, with the
 * flags, by the reference path:
 * - the nearest float (`roundToFormat`), and the float on the other side of the exact value
 *   (`nextUp` / `nextDown`); a directed mode takes the one toward zero or away from it;
 * - OF: the result rounded with an unbounded exponent exceeds the largest value: rounding away
 *   from zero past it, nearest past its halfway point, or toward zero from at least one unit
 *   above it;
 * - UF: tiny and inexact, where tiny is the definition in FLOAT_OPERATION.md ("Flags"), worked out
 *   per direction against 2^emin: below it, and not rounding up to it at p + 1 bits;
 * - NX: the result differs from the exact value.
 */
export function referenceRound(
  negative: boolean,
  num: bigint,
  den: bigint,
  format: FloatFormat
): Results {
  const p = format.mantissaBits;
  const emin = minExponent(format);
  const maxMagnitude = maxFiniteMagnitude(format);
  const sign = negative ? signBit(format) : 0n;
  const beyond = infinityPattern(format) ?? canonicalNaN(format);
  const near = roundToFormat(false, num, den, format);
  let exact = false;
  let nearest: bigint | null = null; // null: past the largest value
  let lo: bigint;
  let hi: bigint | null;

  if (!near.ok) {
    lo = maxMagnitude;
    hi = null;
  } else {
    nearest = near.pattern;
    const c = compareToPattern(num, den, nearest, format);

    if (c === 0) {
      exact = true;
      lo = hi = nearest;
    } else if (c > 0) {
      lo = nearest;
      hi = nearest === maxMagnitude ? null : must(nextUp(nearest, format), 'next float');
    } else {
      hi = nearest;
      lo = must(nextDown(nearest, format), 'previous float');
    }
  }

  // floor(log2) of the value is log2 or log2 - 1: skip the comparisons that can't hold
  const log2 = bitLength(num) - bitLength(den);
  const max = valueOf(decodeFloat(maxMagnitude, format));
  const pastMaxUnit =
    log2 >= max.exponent2 + bitLength(max.significand) - 1 &&
    compare(num, den, max.significand + 1n, max.exponent2) >= 0;
  const belowMinNormal = log2 <= emin + 1 && compare(num, den, 1n, emin) < 0;
  const tinyNearest =
    belowMinNormal && compare(num, den, (1n << BigInt(p + 2)) - 1n, emin - p - 2) < 0;
  const tinyAway =
    belowMinNormal && compare(num, den, (1n << BigInt(p + 1)) - 1n, emin - p - 1) <= 0;

  const results = {} as Results;

  for (const mode of ROUNDING_MODES) {
    const direction =
      mode === 'nearest-even'
        ? 'nearest'
        : mode === 'toward-zero'
          ? 'zero'
          : (mode === 'up') !== negative
            ? 'away'
            : 'zero';
    const chosen = direction === 'nearest' ? nearest : direction === 'away' ? hi : lo;
    const tiny =
      direction === 'nearest' ? tinyNearest : direction === 'away' ? tinyAway : belowMinNormal;

    results[mode] = {
      pattern: sign | (chosen === null ? beyond : chosen),
      flags: {
        invalid: false,
        divideByZero: false,
        overflow: chosen === null || (direction === 'zero' && pastMaxUnit),
        underflow: tiny && !exact,
        inexact: !exact,
      },
    };
  }

  return results;
}

function same(pattern: bigint, f: FloatFlags = flags()): Results {
  const results = {} as Results;
  for (const mode of ROUNDING_MODES) results[mode] = { pattern, flags: { ...f } };
  return results;
}

function perMode(fn: (mode: RoundingMode) => bigint): Results {
  const results = {} as Results;
  for (const mode of ROUNDING_MODES) results[mode] = { pattern: fn(mode), flags: flags() };
  return results;
}

/** An exact value rounded in every mode; an exact zero sum is +0, or −0 rounding down */
function roundedSum(x: Q, format: FloatFormat): Results {
  if (x.num === 0n) {
    return perMode(mode => (mode === 'down' ? signBit(format) : 0n));
  }

  return referenceRound(x.negative, x.num, x.den, format);
}

/** The spec's NaN choice, written out: the first signaling NaN, else the first quiet one */
function nanResult(patterns: bigint[], format: FloatFormat): Results | null {
  const decoded = patterns.map(p => decodeFloat(p, format));
  const kinds = decoded.map(d => (d.class !== 'nan' ? null : (d.nanKind ?? 'quiet')));
  const firstSignaling = kinds.indexOf('signaling');
  const first = firstSignaling >= 0 ? firstSignaling : kinds.indexOf('quiet');

  if (first < 0) return null;

  const quietBit = format.quietBit ? 1n << BigInt(format.mantissaBits - 1) : 0n;

  return same(patterns[first] | quietBit, flags(firstSignaling >= 0 ? 'NV' : ''));
}

const signOf = (negative: boolean, format: FloatFormat) => (negative ? signBit(format) : 0n);
const infinityOf = (negative: boolean, format: FloatFormat) =>
  signOf(negative, format) | (infinityPattern(format) ?? canonicalNaN(format));

export type BinaryOp = 'add' | 'sub' | 'mul' | 'div';

/**
 * The reference result of a binary operation in every mode: the IEEE special cases as
 * FLOAT_OPERATION.md lists them ("NaN, zeros and infinities"), else the exact rational, rounded
 */
export function referenceBinary(op: BinaryOp, a: bigint, b: bigint, format: FloatFormat): Results {
  const nan = nanResult([a, b], format);
  if (nan) return nan;

  const invalid = same(canonicalNaN(format), flags('NV'));
  const x = decodeFloat(a, format);
  const y = decodeFloat(op === 'sub' ? b ^ signBit(format) : b, format);
  const xInf = x.class === 'infinity';
  const yInf = y.class === 'infinity';
  const xZero = x.class === 'zero';
  const yZero = y.class === 'zero';
  const productSign = x.negative !== y.negative;

  switch (op) {
    case 'add':
    case 'sub':
      if (xInf && yInf)
        return x.negative === y.negative ? same(infinityOf(x.negative, format)) : invalid;
      if (xInf) return same(infinityOf(x.negative, format));
      if (yInf) return same(infinityOf(y.negative, format));
      if (xZero && yZero) {
        return x.negative === y.negative
          ? same(signOf(x.negative, format))
          : perMode(mode => signOf(mode === 'down', format));
      }
      if (xZero) return roundedSum(qOf(y), format);
      if (yZero) return roundedSum(qOf(x), format);
      return roundedSum(qAdd(qOf(x), qOf(y)), format);
    case 'mul':
      if ((xInf && yZero) || (xZero && yInf)) return invalid;
      if (xInf || yInf) return same(infinityOf(productSign, format));
      if (xZero || yZero) return same(signOf(productSign, format));
      return roundedSum(qMul(qOf(x), qOf(y)), format);
    case 'div':
      if (xInf && yInf) return invalid;
      if (xZero && yZero) return invalid;
      if (xInf) return same(infinityOf(productSign, format));
      if (yInf || xZero) return same(signOf(productSign, format));
      if (yZero) return same(infinityOf(productSign, format), flags('DZ'));
      return roundedSum(qDiv(qOf(x), qOf(y)), format);
  }
}

/** The reference `A × B + C` in every mode */
export function referenceFma(a: bigint, b: bigint, c: bigint, format: FloatFormat): Results {
  const x = decodeFloat(a, format);
  const y = decodeFloat(b, format);
  const z = decodeFloat(c, format);
  const zeroTimesInf =
    (x.class === 'zero' && y.class === 'infinity') ||
    (x.class === 'infinity' && y.class === 'zero');
  const nan = nanResult([a, b, c], format);

  if (nan) {
    if (zeroTimesInf) for (const mode of ROUNDING_MODES) nan[mode].flags.invalid = true;
    return nan;
  }

  if (zeroTimesInf) return same(canonicalNaN(format), flags('NV'));

  const productSign = x.negative !== y.negative;
  const productInf = x.class === 'infinity' || y.class === 'infinity';
  const productZero = x.class === 'zero' || y.class === 'zero';

  if (productInf && z.class === 'infinity' && productSign !== z.negative) {
    return same(canonicalNaN(format), flags('NV'));
  }
  if (productInf) return same(infinityOf(productSign, format));
  if (z.class === 'infinity') return same(c);
  if (productZero && z.class === 'zero') {
    return productSign === z.negative
      ? same(signOf(productSign, format))
      : perMode(mode => signOf(mode === 'down', format));
  }
  if (productZero) return same(c);

  const product = qMul(qOf(x), qOf(y));
  if (z.class === 'zero') return referenceRound(product.negative, product.num, product.den, format);

  return roundedSum(qAdd(product, qOf(z)), format);
}

/**
 * Whether `result` is `√a` rounded in `mode`, checked by squaring, with no rational root needed:
 * the exact root lies between the result and its neighbour on the mode's side (between the two
 * midpoints for nearest; a root is never exactly a midpoint). NX iff the result squared isn't `a`.
 * Special values are checked by the inline cases.
 */
export function isRoundedRoot(
  a: bigint,
  format: FloatFormat,
  mode: RoundingMode,
  result: FloatResult
): boolean {
  const x = qOf(decodeFloat(a, format));
  const r = decodeFloat(result.pattern, format);

  if (r.class !== 'normal' && r.class !== 'subnormal') return false;
  if (r.negative) return false;

  const f = result.flags;
  if (f.invalid || f.divideByZero || f.overflow || f.underflow) return false;

  const R = qOf(r);
  const squareCompare = (v: Q) => {
    // sign of x − v²
    const sq = qMul(v, v);
    const l = x.num * sq.den;
    const rr = sq.num * x.den;
    return l < rr ? -1 : l > rr ? 1 : 0;
  };
  const exact = squareCompare(R) === 0;

  if (f.inexact === exact) return false;
  if (exact) return true;

  const up = qOf(decodeFloat(must(nextUp(result.pattern, format), 'next float'), format));
  const downPattern = must(nextDown(result.pattern, format), 'previous float');
  const down = qOf(decodeFloat(downPattern, format));
  const half = (u: Q, v: Q): Q => {
    const s = qAdd(u, v);
    return { ...s, den: s.den * 2n };
  };

  switch (mode) {
    case 'nearest-even':
      return squareCompare(half(down, R)) > 0 && squareCompare(half(R, up)) < 0;
    case 'toward-zero':
    case 'down':
      return squareCompare(R) > 0 && squareCompare(up) < 0;
    case 'up':
      return squareCompare(down) > 0 && squareCompare(R) < 0;
  }
}

// --- WebAssembly's conversion instructions, from a module built here ---

type ValType = 'i32' | 'i64' | 'f32' | 'f64';

const VALTYPE: Record<ValType, number> = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };

const CONVERSIONS = {
  f64_convert_i64_s: ['i64', 'f64', [0xb9]],
  f64_convert_i64_u: ['i64', 'f64', [0xba]],
  f32_convert_i64_s: ['i64', 'f32', [0xb4]],
  i32_trunc_sat_f64_s: ['f64', 'i32', [0xfc, 0x02]],
  i32_trunc_sat_f64_u: ['f64', 'i32', [0xfc, 0x03]],
  i64_trunc_sat_f64_s: ['f64', 'i64', [0xfc, 0x06]],
  i64_trunc_sat_f64_u: ['f64', 'i64', [0xfc, 0x07]],
  f32_demote_f64: ['f64', 'f32', [0xb6]],
  f64_promote_f32: ['f32', 'f64', [0xbb]],
} as const satisfies Record<string, readonly [ValType, ValType, readonly number[]]>;

export interface WasmConversions {
  f64_convert_i64_s(x: bigint): number;
  f64_convert_i64_u(x: bigint): number;
  f32_convert_i64_s(x: bigint): number;
  i32_trunc_sat_f64_s(x: number): number;
  i32_trunc_sat_f64_u(x: number): number;
  i64_trunc_sat_f64_s(x: number): bigint;
  i64_trunc_sat_f64_u(x: number): bigint;
  f32_demote_f64(x: number): number;
  f64_promote_f32(x: number): number;
}

/** A WebAssembly module of one-instruction functions: `local.get 0`, the conversion, `end` */
export function wasmConversions(): WasmConversions {
  const leb = (n: number): number[] => {
    const out: number[] = [];
    do {
      let byte = n & 0x7f;
      n >>>= 7;
      if (n) byte |= 0x80;
      out.push(byte);
    } while (n);
    return out;
  };
  const vec = (items: number[][]) => [...leb(items.length), ...items.flat()];
  const section = (id: number, body: number[]) => [id, ...leb(body.length), ...body];
  const name = (s: string) => [...leb(s.length), ...Array.from(s, ch => ch.charCodeAt(0))];
  const fns = Object.entries(CONVERSIONS);

  const bytes = [
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, vec(fns.map(([, [from, to]]) => [0x60, 1, VALTYPE[from], 1, VALTYPE[to]]))),
    ...section(3, vec(fns.map((_, i) => leb(i)))),
    ...section(7, vec(fns.map(([fn], i) => [...name(fn), 0x00, ...leb(i)]))),
    ...section(
      10,
      vec(
        fns.map(([, [, , op]]) => {
          const body = [0x00, 0x20, 0x00, ...op, 0x0b];
          return [...leb(body.length), ...body];
        })
      )
    ),
  ];

  const instance = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes)));
  return instance.exports as unknown as WasmConversions;
}
