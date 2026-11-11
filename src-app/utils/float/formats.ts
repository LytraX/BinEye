/**
 * The binary floating-point formats BinEye reads and writes. A format is its field widths plus
 * its special-value rules; values are bit patterns (`bigint`), never JS numbers.
 */

export type FloatFormatName =
  | 'e4m3'
  | 'e5m2'
  | 'binary16'
  | 'bfloat16'
  | 'binary32'
  | 'binary64'
  | 'binary128'
  | 'binary256';

export interface FloatFormat {
  name: FloatFormatName;
  /** The name shown to the user */
  label: string;
  /** The width of a value: sign + exponent + mantissa */
  bits: number;
  exponentBits: number;
  /** The stored fraction bits (the hidden bit is not stored) */
  mantissaBits: number;
  bias: number;
  /**
   * `ieee`: an all-ones exponent is ±infinity (fraction 0) or NaN (any other fraction).
   * `fn` (OCP E4M3 "FN"): no infinity; an all-ones exponent holds normal numbers, and only the
   * all-ones fraction there is NaN.
   */
  specials: 'ieee' | 'fn';
  /** Whether a NaN's top fraction bit tells quiet (1) from signaling (0) */
  quietBit: boolean;
  /**
   * The significant digits up to which a value shows its exact decimal rather than its shortest
   * text (the user's table, 2026-11-11): the digits a round trip needs, 4 and 3 for FP8
   */
  exactDigits: number;
}

function format(
  name: FloatFormatName,
  label: string,
  exponentBits: number,
  mantissaBits: number,
  exactDigits: number,
  specials: 'ieee' | 'fn' = 'ieee',
  quietBit = true
): FloatFormat {
  return {
    name,
    label,
    bits: 1 + exponentBits + mantissaBits,
    exponentBits,
    mantissaBits,
    bias: 2 ** (exponentBits - 1) - 1,
    specials,
    quietBit,
    exactDigits,
  };
}

export const FLOAT_FORMATS: Readonly<Record<FloatFormatName, FloatFormat>> = {
  // OCP 8-bit floating point (OFP8): E4M3 has no infinity and one NaN mantissa, and neither
  // 8-bit format tells quiet NaNs from signaling ones
  e4m3: format('e4m3', 'E4M3', 4, 3, 4, 'fn', false),
  e5m2: format('e5m2', 'E5M2', 5, 2, 3, 'ieee', false),
  binary16: format('binary16', 'binary16', 5, 10, 5),
  bfloat16: format('bfloat16', 'bfloat16', 8, 7, 4),
  binary32: format('binary32', 'binary32', 8, 23, 9),
  binary64: format('binary64', 'binary64', 11, 52, 17),
  // 1 + ceil(p × log10 2) for p = 113 and 237 significand bits
  binary128: format('binary128', 'binary128', 15, 112, 36),
  binary256: format('binary256', 'binary256', 19, 236, 73),
};

/**
 * The float formats a word can be read in, as the Formats picker names them (saved in
 * `converters`): `FLOAT` is E4M3 on 8-bit words and IEEE 754 on 16 to 256-bit words, `BF16` is
 * bfloat16 on 16-bit words and `E5M2` is E5M2 on 8-bit words.
 */
export type FloatVariant = 'FLOAT' | 'BF16' | 'E5M2';

export const FLOAT_VARIANTS: readonly FloatVariant[] = ['FLOAT', 'BF16', 'E5M2'];

/** The format `variant` reads a word of `bits` bits in, or null where it doesn't apply */
export function floatFormatFor(variant: FloatVariant, bits: number): FloatFormat | null {
  switch (variant) {
    case 'FLOAT':
      switch (bits) {
        case 8:
          return FLOAT_FORMATS.e4m3;
        case 16:
          return FLOAT_FORMATS.binary16;
        case 32:
          return FLOAT_FORMATS.binary32;
        case 64:
          return FLOAT_FORMATS.binary64;
        case 128:
          return FLOAT_FORMATS.binary128;
        case 256:
          return FLOAT_FORMATS.binary256;
        default:
          return null;
      }
    case 'BF16':
      return bits === 16 ? FLOAT_FORMATS.bfloat16 : null;
    case 'E5M2':
      return bits === 8 ? FLOAT_FORMATS.e5m2 : null;
  }
}

/** The smallest unbiased exponent of a normal number */
export function minExponent(f: FloatFormat): number {
  return 1 - f.bias;
}

/** The largest unbiased exponent of a finite number */
export function maxExponent(f: FloatFormat): number {
  const allOnes = 2 ** f.exponentBits - 1;
  return (f.specials === 'fn' ? allOnes : allOnes - 1) - f.bias;
}

/** The bit pattern (without the sign) of the largest finite value */
export function maxFiniteMagnitude(f: FloatFormat): bigint {
  const allOnesExp = (1n << BigInt(f.exponentBits)) - 1n;
  const allOnesFrac = (1n << BigInt(f.mantissaBits)) - 1n;

  return f.specials === 'fn'
    ? (allOnesExp << BigInt(f.mantissaBits)) | (allOnesFrac - 1n)
    : ((allOnesExp - 1n) << BigInt(f.mantissaBits)) | allOnesFrac;
}

/** The sign bit of `f` */
export function signBit(f: FloatFormat): bigint {
  return 1n << BigInt(f.bits - 1);
}

/** Every bit of `f` but the sign */
export function magnitudeMask(f: FloatFormat): bigint {
  return signBit(f) - 1n;
}

/** The pattern of +infinity, or null for a format without one */
export function infinityPattern(f: FloatFormat): bigint | null {
  return f.specials === 'fn'
    ? null
    : ((1n << BigInt(f.exponentBits)) - 1n) << BigInt(f.mantissaBits);
}

/**
 * The pattern of the NaN that typing `nan` gives (positive): the quiet NaN with no payload for
 * IEEE formats (top fraction bit set), the one NaN of E4M3, and E5M2's `0.11111.10`
 */
export function canonicalNaN(f: FloatFormat): bigint {
  const allOnesExp = ((1n << BigInt(f.exponentBits)) - 1n) << BigInt(f.mantissaBits);

  return f.specials === 'fn'
    ? allOnesExp | ((1n << BigInt(f.mantissaBits)) - 1n)
    : allOnesExp | (1n << BigInt(f.mantissaBits - 1));
}
