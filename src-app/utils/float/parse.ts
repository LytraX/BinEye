import {
  FloatFormat,
  canonicalNaN,
  infinityPattern,
  maxExponent,
  maxFiniteMagnitude,
  minExponent,
  signBit,
} from './formats';

export type FloatParseError = 'syntax' | 'overflow' | 'no-infinity';

export type FloatParseResult =
  | {
      ok: true;
      /** The bit pattern of the nearest float */
      pattern: bigint;
      /** Whether that float is exactly the number typed */
      exact: boolean;
    }
  | { ok: false; error: FloatParseError };

const DECIMAL = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/;
const HEX = /^0x([0-9a-f]*)(?:\.([0-9a-f]*))?(?:p([+-]?\d+))?$/;

function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

/**
 * Reads a float literal in `format`, rounded to the nearest float, ties to even:
 * - a decimal (`0.1`, `-12.5e-3`, `.5`, `1.`) or a hex float (`0x1.8p3`, `0x10`);
 * - `inf`/`infinity` and `nan`, with an optional sign (`-0` is negative zero);
 * case-insensitive, with spaces around. A number beyond the largest finite value (after
 * rounding) is an error, not infinity: typing it is a mistake.
 */
export function parseFloatText(text: string, format: FloatFormat): FloatParseResult {
  let s = text.trim().toLowerCase();
  let negative = false;

  if (s.startsWith('-') || s.startsWith('+')) {
    negative = s[0] === '-';
    s = s.slice(1);
  }

  const sign = negative ? signBit(format) : 0n;

  if (s === 'inf' || s === 'infinity') {
    const inf = infinityPattern(format);
    return inf === null
      ? { ok: false, error: 'no-infinity' }
      : { ok: true, pattern: sign | inf, exact: true };
  }

  if (s === 'nan') {
    return { ok: true, pattern: sign | canonicalNaN(format), exact: true };
  }

  let mantissa: bigint;
  let exponent: number;
  let radixLog2: number | null;

  const hex = s.match(HEX);

  if (hex) {
    const [, int, frac = '', exp] = hex;
    if (!int && !frac) return { ok: false, error: 'syntax' };
    mantissa = BigInt(`0x${int || '0'}${frac}`);
    exponent = (exp === undefined ? 0 : Number(exp)) - 4 * frac.length;
    radixLog2 = 1;
  } else {
    const dec = s.match(DECIMAL);
    if (!dec) return { ok: false, error: 'syntax' };
    const [, int, frac = '', exp] = dec;
    if (!int && !frac) return { ok: false, error: 'syntax' };
    mantissa = BigInt(`${int || '0'}${frac}`.replace(/^0+(?=\d)/, ''));
    exponent = (exp === undefined ? 0 : Number(exp)) - frac.length;
    radixLog2 = null;
  }

  if (mantissa === 0n) {
    return { ok: true, pattern: sign, exact: true };
  }

  // log2 of the value, roughly: far beyond the format's range, skip the arithmetic
  const log2 = bitLength(mantissa) + (radixLog2 === null ? exponent * Math.log2(10) : exponent);

  if (!Number.isFinite(log2) || log2 > maxExponent(format) + 2) {
    return { ok: false, error: 'overflow' };
  }

  if (log2 < minExponent(format) - format.mantissaBits - 2) {
    // Below half the smallest subnormal: rounds to zero
    return { ok: true, pattern: sign, exact: false };
  }

  let num = mantissa;
  let den = 1n;

  if (radixLog2 === null) {
    if (exponent >= 0) num *= 10n ** BigInt(exponent);
    else den = 10n ** BigInt(-exponent);
  } else if (exponent >= 0) {
    num <<= BigInt(exponent);
  } else {
    den <<= BigInt(-exponent);
  }

  return roundToFormat(negative, num, den, format);
}

/** The float nearest to `num / den` (both > 0), ties to even */
export function roundToFormat(
  negative: boolean,
  num: bigint,
  den: bigint,
  format: FloatFormat
): FloatParseResult {
  const p = format.mantissaBits;
  const emin = minExponent(format);

  // t = floor(log2(num / den))
  let t = bitLength(num) - bitLength(den);
  if (t >= 0 ? num < den << BigInt(t) : num << BigInt(-t) < den) {
    t--;
  }

  // The scale that puts the last kept bit at 2^0: subnormals keep the fixed 2^(emin - p)
  const e = Math.max(t, emin);
  const shift = p - e;
  const n = shift >= 0 ? num << BigInt(shift) : num;
  const d = shift >= 0 ? den : den << BigInt(-shift);
  let q = n / d;
  const r2 = (n % d) * 2n;

  if (r2 > d || (r2 === d && (q & 1n) === 1n)) {
    q++;
  }

  // q is the significand at exponent e: a normal number's 1.f (q may have carried to 2^(p+1)),
  // or a subnormal's 0.f (it may have carried to the smallest normal, 2^p)
  let magnitude: bigint;

  if (t < emin) {
    magnitude = q; // biased exponent 0, or 1 after a carry to 2^p
  } else {
    let biased = BigInt(e + format.bias);
    if (q === 1n << BigInt(p + 1)) {
      q >>= 1n;
      biased++;
    }
    magnitude = (biased << BigInt(p)) | (q - (1n << BigInt(p)));
  }

  if (magnitude > maxFiniteMagnitude(format)) {
    return { ok: false, error: 'overflow' };
  }

  return {
    ok: true,
    pattern: (negative ? signBit(format) : 0n) | magnitude,
    exact: r2 === 0n,
  };
}
