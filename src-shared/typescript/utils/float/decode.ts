import { FloatFormat, magnitudeMask, minExponent, signBit } from './formats';

export type FloatClass = 'zero' | 'subnormal' | 'normal' | 'infinity' | 'nan';

/** A bit pattern read in a float format */
export interface DecodedFloat {
  format: FloatFormat;
  negative: boolean;
  /** The exponent field as stored */
  biasedExponent: number;
  /** The fraction field as stored */
  fraction: bigint;
  class: FloatClass;
  /** NaNs of formats with a quiet bit: quiet or signaling */
  nanKind?: 'quiet' | 'signaling';
  /**
   * The unbiased exponent: the format's smallest normal exponent for subnormals and zeros, 0 for
   * infinities and NaNs
   */
  exponent: number;
  /** The fraction with its hidden bit: 1.fraction for normals, 0.fraction for subnormals */
  significand: bigint;
}

/** Reads the low `format.bits` bits of `pattern` in `format` */
export function decodeFloat(pattern: bigint, format: FloatFormat): DecodedFloat {
  const p = BigInt(format.mantissaBits);
  const bits = pattern & (signBit(format) | magnitudeMask(format));
  const negative = (bits & signBit(format)) !== 0n;
  const fraction = bits & ((1n << p) - 1n);
  const biasedExponent = Number((bits >> p) & ((1n << BigInt(format.exponentBits)) - 1n));
  const allOnes = 2 ** format.exponentBits - 1;
  const base = { format, negative, biasedExponent, fraction };

  if (biasedExponent === allOnes) {
    if (format.specials === 'ieee') {
      if (fraction === 0n) {
        return { ...base, class: 'infinity', exponent: 0, significand: 0n };
      }

      return {
        ...base,
        class: 'nan',
        nanKind: nanKind(format, fraction),
        exponent: 0,
        significand: 0n,
      };
    }

    // E4M3 FN: only the all-ones fraction is NaN; the others are normal numbers
    if (fraction === (1n << p) - 1n) {
      return { ...base, class: 'nan', exponent: 0, significand: 0n };
    }
  }

  if (biasedExponent === 0) {
    return {
      ...base,
      class: fraction === 0n ? 'zero' : 'subnormal',
      exponent: minExponent(format),
      significand: fraction,
    };
  }

  return {
    ...base,
    class: 'normal',
    exponent: biasedExponent - format.bias,
    significand: (1n << p) | fraction,
  };
}

function nanKind(format: FloatFormat, fraction: bigint): 'quiet' | 'signaling' | undefined {
  if (!format.quietBit) {
    return undefined;
  }

  return (fraction >> BigInt(format.mantissaBits - 1)) & 1n ? 'quiet' : 'signaling';
}

/**
 * A finite value as `significand × 2^exponent2` (the significand an integer), or null for an
 * infinity or a NaN
 */
export function finiteValue(d: DecodedFloat): { significand: bigint; exponent2: number } | null {
  if (d.class === 'infinity' || d.class === 'nan') {
    return null;
  }

  return { significand: d.significand, exponent2: d.exponent - d.format.mantissaBits };
}

/** The pattern of a NaN's payload: its fraction without the quiet bit (all of it in FP8) */
export function nanPayload(d: DecodedFloat): bigint {
  return d.format.quietBit
    ? d.fraction & ((1n << BigInt(d.format.mantissaBits - 1)) - 1n)
    : d.fraction;
}
