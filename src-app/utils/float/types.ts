import { BitIntResolution } from '@shared/tools/words/domain/blocks';

export type FloatValidationResult =
  | {
      isValid: true;
      value: string;
      encoded: bigint;
    }
  | {
      isValid: false;
      error: string;
    };

export type FloatStandard = 'IEEE754' | 'E5M2' | 'E4M3';

export interface FloatValidationOptions {
  bits: BitIntResolution;
  standard: FloatStandard;
}

export interface FloatFormat {
  signBits: number;
  exponentBits: number;
  mantissaBits: number;
  bias: number;
  maxExponent: number;
  minExponent: number;
  maxValue: number;
  minPositive: number;
}

export const FloatFormats: Record<string, FloatFormat> = {
  E5M2: {
    signBits: 1,
    exponentBits: 5,
    mantissaBits: 2,
    bias: 15,
    maxExponent: 15,
    minExponent: -14,
    maxValue: 57344,
    minPositive: 0.00006103515625,
  },
  E4M3: {
    signBits: 1,
    exponentBits: 4,
    mantissaBits: 3,
    bias: 7,
    maxExponent: 8,
    minExponent: -6,
    maxValue: 448,
    minPositive: 0.001953125,
  },
  'IEEE754-16': {
    signBits: 1,
    exponentBits: 5,
    mantissaBits: 10,
    bias: 15,
    maxExponent: 15,
    minExponent: -14,
    maxValue: 65504,
    minPositive: 0.00006103515625,
  },
  'IEEE754-32': {
    signBits: 1,
    exponentBits: 8,
    mantissaBits: 23,
    bias: 127,
    maxExponent: 127,
    minExponent: -126,
    maxValue: 3.4028234663852886e38,
    minPositive: 1.1754943508222875e-38,
  },
  'IEEE754-64': {
    signBits: 1,
    exponentBits: 11,
    mantissaBits: 52,
    bias: 1023,
    maxExponent: 1023,
    minExponent: -1022,
    maxValue: 1.7976931348623157e308,
    minPositive: 2.2250738585072014e-308,
  },
  'IEEE754-128': {
    signBits: 1,
    exponentBits: 15,
    mantissaBits: 112,
    bias: 16383,
    maxExponent: 16383,
    minExponent: -16382,
    maxValue: Number.MAX_VALUE,
    minPositive: Number.MIN_VALUE,
  },
  'IEEE754-256': {
    signBits: 1,
    exponentBits: 19,
    mantissaBits: 236,
    bias: 262143,
    maxExponent: 262143,
    minExponent: -262142,
    maxValue: Number.MAX_VALUE,
    minPositive: Number.MIN_VALUE,
  },
};

export function getFloatFormatKey(bits: BitIntResolution, standard?: FloatStandard): string {
  if (bits === 8) {
    return standard === 'E5M2' ? 'E5M2' : 'E4M3';
  }
  return `IEEE754-${bits}`;
}
