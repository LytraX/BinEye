import { DecodedFloat, decodeFloat, finiteValue } from './decode';
import { FloatFormat } from './formats';

/**
 * A positive decimal: `digits` (no leading or trailing zeros) with the decimal point after the
 * first digit, times 10^`exponent10`
 */
export interface DecimalDigits {
  digits: string;
  exponent10: number;
}

const LOG10_2 = Math.log10(2);

function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

const pow10Cache = new Map<number, bigint>();

function pow10(n: number): bigint {
  let p = pow10Cache.get(n);

  if (p === undefined) {
    p = 10n ** BigInt(n);
    if (n < 4096) pow10Cache.set(n, p);
  }

  return p;
}

function pow2(n: number): bigint {
  return 1n << BigInt(n);
}

/**
 * Formats a decimal as JavaScript prints numbers: positional from 1e-7 up to 1e21, scientific
 * (`1.5e+21`, `1e-7`) outside that
 */
export function formatDecimal(d: DecimalDigits, negative: boolean): string {
  const { digits } = d;
  const k = digits.length;
  const n = d.exponent10 + 1;
  let text: string;

  if (k <= n && n <= 21) {
    text = digits + '0'.repeat(n - k);
  } else if (0 < n && n <= 21) {
    text = `${digits.slice(0, n)}.${digits.slice(n)}`;
  } else if (-6 < n && n <= 0) {
    text = `0.${'0'.repeat(-n)}${digits}`;
  } else {
    const e = n - 1;
    text = `${digits[0]}${k > 1 ? '.' + digits.slice(1) : ''}e${e < 0 ? '-' : '+'}${Math.abs(e)}`;
  }

  return negative ? `-${text}` : text;
}

/** `digits` without trailing zeros, and how many were removed */
function trimZeros(digits: string): { digits: string; removed: number } {
  let end = digits.length;

  while (end > 1 && digits[end - 1] === '0') {
    end--;
  }

  return { digits: digits.slice(0, end), removed: digits.length - end };
}

/** The exact decimal of `significand × 2^exponent2` (significand > 0) */
export function exactDigits(significand: bigint, exponent2: number): DecimalDigits {
  // Odd significand: the exact decimal of m × 2^-k has exactly k fraction digits
  let m = significand;
  let e = exponent2;

  while ((m & 1n) === 0n) {
    m >>= 1n;
    e++;
  }

  if (e >= 0) {
    const { digits, removed } = trimZeros((m << BigInt(e)).toString());
    return { digits, exponent10: digits.length + removed - 1 };
  }

  // m × 2^e = m × 5^-e / 10^-e
  const all = (m * 5n ** BigInt(-e)).toString();
  return { digits: all, exponent10: all.length - 1 + e };
}

/**
 * The shortest decimal that reads back (rounded to nearest, ties to even) to the float
 * `significand × 2^exponent2`; of several, the nearest to it. `lowerGapHalved` when the next float
 * down is half as far as the next one up (a power of two above the smallest normal). `exact` when
 * that decimal is the float's exact value.
 */
export function shortestDigits(
  significand: bigint,
  exponent2: number,
  lowerGapHalved: boolean,
  maxDigits: number
): DecimalDigits & { exact: boolean } {
  // In units of 2^f (a quarter of the float's ulp): the value, and the bounds of the numbers
  // that round to it
  const f = exponent2 - 2;
  const V = significand * 4n;
  const H = V + 2n;
  const L = lowerGapHalved ? V - 1n : V - 2n;
  // Ties round to the even significand
  const inclusive = (significand & 1n) === 0n;

  // The powers of ten of one call are all within maxDigits + 2 of each other: one large power
  // is made, the others are it times a small one (a far exponent's power has ~80,000 digits)
  const powers = new Map<number, bigint>();
  const power = (n: number): bigint => {
    let p = powers.get(n);
    if (p === undefined) {
      const near = [...powers.keys()].find(m => m < n && n - m <= 4 * maxDigits);
      p = near === undefined ? pow10(n) : (powers.get(near) as bigint) * pow10(n - near);
      powers.set(n, p);
    }
    return p;
  };

  // x × 10^j compared with y × 2^f is x × B compared with y × A
  const scale = (j: number) => {
    const A = pow2(Math.max(f, 0)) * (j < 0 ? power(-j) : 1n);
    const B = pow2(Math.max(-f, 0)) * (j > 0 ? power(j) : 1n);
    return { A, B };
  };

  // k = floor(log10(value)), from an estimate that can be one off
  let k = Math.floor((bitLength(V) - 1 + f) * LOG10_2);
  for (;;) {
    const { A, B } = scale(k);
    if (B > V * A) {
      k--; // 10^k > value
      continue;
    }
    const next = scale(k + 1);
    if (next.B <= V * next.A) {
      k++; // 10^(k+1) <= value
      continue;
    }
    break;
  }

  // The n-digit decimals in the interval, the nearest first; none if there is none
  const candidate = (n: number) => {
    const j = k - n + 1;
    const { A, B } = scale(j);
    const VA = V * A;
    const LA = L * A;
    const HA = H * A;
    const floor = VA / B;
    const inside = (c: bigint) => {
      const cB = c * B;
      return inclusive ? cB >= LA && cB <= HA : cB > LA && cB < HA;
    };
    const options = [floor, floor + 1n].filter(inside);

    if (options.length === 0) {
      return null;
    }

    let c = options[0];

    if (options.length === 2) {
      const below = VA - floor * B;
      const above = (floor + 1n) * B - VA;
      c = above < below || (above === below && floor % 2n === 1n) ? floor + 1n : floor;
    }

    return { c, j, exact: c * B === VA };
  };

  // Having n digits is enough means having n + 1 is too: search the smallest n
  let lo = 1;
  let hi = maxDigits;
  let best = candidate(hi);

  if (!best) {
    // More digits than the format ever needs: the exact value
    const exact = exactDigits(significand, exponent2);
    return { ...exact, exact: true };
  }

  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const found = candidate(mid);

    if (found) {
      best = found;
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }

  const { digits, removed } = trimZeros(best.c.toString());
  return { digits, exponent10: best.j + digits.length + removed - 1, exact: best.exact };
}

/** The most significant decimal digits any value of `format` needs to read back */
export function maxShortestDigits(format: FloatFormat): number {
  return Math.ceil((format.mantissaBits + 1) * LOG10_2) + 2;
}

export interface FloatText {
  /**
   * The text shown (JavaScript's form, with `.0` on whole numbers): the exact decimal when it is
   * short (see `shortExactDigits`), else the shortest text that reads back to the same bits
   */
  text: string;
  /** Whether that text is the exact value (infinities and NaNs are) */
  exact: boolean;
}

/** The exact decimals worked out to decide whether one is short: bounded, so they stay cheap */
const SHORT_EXACT_MAX_BITS = 600;

/**
 * The exact decimal of `significand × 2^exponent2` when it shows as is: a whole number under 1e21
 * (never longer than its shortest form, which only pads with zeros), or one with at most
 * `maxDigits` significant digits. Null otherwise.
 */
function shortExactDigits(
  significand: bigint,
  exponent2: number,
  maxDigits: number
): DecimalDigits | null {
  let m = significand;
  let e = exponent2;

  while ((m & 1n) === 0n) {
    m >>= 1n;
    e++;
  }

  // A long exact decimal: an integer of many bits, or many fraction digits (m × 2^-k has k)
  if (e >= 0 ? bitLength(m) + e > SHORT_EXACT_MAX_BITS : -e > SHORT_EXACT_MAX_BITS) {
    return null;
  }

  const exact = exactDigits(m, e);
  const whole = e >= 0 && exact.exponent10 < 21;

  return whole || exact.digits.length <= maxDigits ? exact : null;
}

/**
 * A float's text: an integer in positional form gets `.0` (`1.0`, `-0.0`, `448.0`), as 4.1.1
 * printed them and as Python does, so a float never reads as an integer
 */
function pointZero(text: string): string {
  return /^-?\d+$/.test(text) ? `${text}.0` : text;
}

/** The special values' texts */
function specialText(d: DecodedFloat): string | null {
  switch (d.class) {
    case 'infinity':
      return d.negative ? '-Infinity' : 'Infinity';
    case 'nan':
      return 'NaN';
    case 'zero':
      return d.negative ? '-0.0' : '0.0';
    default:
      return null;
  }
}

function lowerGapHalved(d: DecodedFloat): boolean {
  return d.class === 'normal' && d.fraction === 0n && d.biasedExponent > 1;
}

/** The text a decoded float shows, and whether it's exact */
export function floatTextOf(d: DecodedFloat): FloatText {
  const special = specialText(d);
  const v = finiteValue(d);

  if (special !== null || !v) {
    return { text: special ?? 'NaN', exact: true };
  }

  const shown = shownDigits(d, v);
  return { text: pointZero(formatDecimal(shown, d.negative)), exact: shown.exact };
}

/** The digits a finite decoded float shows: its exact value when short, else its shortest */
function shownDigits(
  d: DecodedFloat,
  v: { significand: bigint; exponent2: number }
): DecimalDigits & { exact: boolean } {
  const short = shortExactDigits(v.significand, v.exponent2, d.format.exactDigits);

  return short
    ? { ...short, exact: true }
    : shortestDigits(v.significand, v.exponent2, lowerGapHalved(d), maxShortestDigits(d.format));
}

/** `d` rounded to `n` significant digits, ties to even */
function roundDigits(d: DecimalDigits, n: number): DecimalDigits {
  if (d.digits.length <= n) {
    return d;
  }

  const head = BigInt(d.digits.slice(0, n));
  const next = d.digits[n];
  // `digits` has no trailing zeros: a 5 that ends them is a tie
  const up = next > '5' || (next === '5' && (d.digits.length > n + 1 || (head & 1n) === 1n));
  const c = (up ? head + 1n : head).toString();
  // 99…9 rounded up is one digit longer: 10…0
  const { digits } = trimZeros(c);

  return { digits, exponent10: d.exponent10 + (c.length > n ? 1 : 0) };
}

/**
 * The text of the float `pattern` in `format` with at most `maxDigits` significant digits: its
 * text (`floatText`) when that has no more, else its exact value rounded to `maxDigits` digits
 * (ties to even), not exact and `rounded`. For small values such as a significand: a rounded text
 * works out the exact decimal first.
 */
export function roundedFloatText(
  pattern: bigint,
  format: FloatFormat,
  maxDigits: number
): FloatText & { rounded: boolean } {
  const d = decodeFloat(pattern, format);
  const special = specialText(d);
  const v = finiteValue(d);

  if (special !== null || !v) {
    return { text: special ?? 'NaN', exact: true, rounded: false };
  }

  const shown = shownDigits(d, v);

  if (shown.digits.length <= maxDigits) {
    return {
      text: pointZero(formatDecimal(shown, d.negative)),
      exact: shown.exact,
      rounded: false,
    };
  }

  const r = roundDigits(exactDigits(v.significand, v.exponent2), maxDigits);
  return { text: pointZero(formatDecimal(r, d.negative)), exact: false, rounded: true };
}

/** The shortest text that reads back to a finite decoded float, and whether it's exact */
function shortestOf(d: DecodedFloat, v: { significand: bigint; exponent2: number }): FloatText {
  const s = shortestDigits(
    v.significand,
    v.exponent2,
    lowerGapHalved(d),
    maxShortestDigits(d.format)
  );

  return { text: pointZero(formatDecimal(s, d.negative)), exact: s.exact };
}

/**
 * The shortest text that reads back to the float `pattern` in `format`, even where the exact
 * decimal is short (what `floatText` shows then)
 */
export function shortestText(pattern: bigint, format: FloatFormat): FloatText {
  const d = decodeFloat(pattern, format);
  const special = specialText(d);
  const v = finiteValue(d);

  return special !== null || !v ? { text: special ?? 'NaN', exact: true } : shortestOf(d, v);
}

/** The text the float `pattern` in `format` shows, and whether it's exact */
export function floatText(pattern: bigint, format: FloatFormat): FloatText {
  return floatTextOf(decodeFloat(pattern, format));
}

/** The exact decimal of a decoded float, with at most `maxDigits` significant digits */
export function exactTextOf(
  d: DecodedFloat,
  maxDigits = Infinity
): { text: string; digits: number; truncated: boolean } {
  const special = specialText(d);
  const v = finiteValue(d);

  if (special !== null || !v) {
    return { text: special ?? 'NaN', digits: 0, truncated: false };
  }

  const exact = exactDigits(v.significand, v.exponent2);
  const count = exact.digits.length;

  if (count <= maxDigits) {
    return { text: pointZero(formatDecimal(exact, d.negative)), digits: count, truncated: false };
  }

  // Cut (not rounded): positional where the text would be, with the cut fraction digits, else
  // scientific so the exponent is still there
  const cut = exact.digits.slice(0, maxDigits);
  const e = exact.exponent10;
  const text =
    e >= -7 && e < Math.min(21, maxDigits - 1)
      ? `${formatDecimal({ digits: cut, exponent10: e }, d.negative)}…`
      : `${d.negative ? '-' : ''}${cut[0]}.${cut.slice(1)}…e${e < 0 ? '-' : '+'}${Math.abs(e)}`;

  return { text, digits: count, truncated: true };
}

/** The exact decimal of the float `pattern` in `format` */
export function exactText(pattern: bigint, format: FloatFormat, maxDigits?: number) {
  return exactTextOf(decodeFloat(pattern, format), maxDigits);
}

/**
 * The shortest text of `2^exponent2` read in `format` (every step between neighbouring floats is
 * one of them)
 */
export function powerOfTwoText(exponent2: number, format: FloatFormat): string {
  const p = format.mantissaBits;
  const emin = 1 - format.bias;
  const normal = exponent2 >= emin;
  // A subnormal's unit is the smallest subnormal, 2^(emin - p)
  const s = shortestDigits(
    1n << BigInt(normal ? p : exponent2 - (emin - p)),
    normal ? exponent2 - p : emin - p,
    normal && exponent2 > emin,
    maxShortestDigits(format)
  );

  return formatDecimal(s, false);
}
