import { BitIntResolution } from '@domain/types';
import { FloatFormats, FloatStandard, getFloatFormatKey } from './types';

export function printToFloat(value: bigint, bits: number, standard: FloatStandard): string {
  const formatKey = getFloatFormatKey(bits as BitIntResolution, standard);
  const format = FloatFormats[formatKey];

  if (!format) {
    return 'NaN';
  }

  // Extract bits using bitwise operations
  const signBit = Number((value >> BigInt(bits - 1)) & BigInt(1));
  const exponentMask = (BigInt(1) << BigInt(format.exponentBits)) - BigInt(1);
  const exponent = Number((value >> BigInt(format.mantissaBits)) & exponentMask);
  const mantissaMask = (BigInt(1) << BigInt(format.mantissaBits)) - BigInt(1);
  const mantissaBigInt = value & mantissaMask;

  const maxExponent = (1 << format.exponentBits) - 1;
  const allMantissaZero = mantissaBigInt === BigInt(0);

  // Handle zero
  if (exponent === 0 && allMantissaZero) {
    return '0.0';
  }

  // Handle subnormal
  if (exponent === 0) {
    const actualExponent = 1 - format.bias;
    const sign = signBit === 0 ? 1 : -1;

    // Compute: sign × (mantissa / 2^mantissaBits) × 2^actualExponent
    // = sign × mantissa × 2^(actualExponent - mantissaBits)

    const totalExp = actualExponent - format.mantissaBits;

    if (totalExp >= 0) {
      const result = mantissaBigInt << BigInt(totalExp);
      return (sign < 0 ? '-' : '') + result.toString() + '.0';
    } else {
      // Need division
      const divisor = BigInt(1) << BigInt(-totalExp);
      const quotient = mantissaBigInt / divisor;
      const remainder = mantissaBigInt % divisor;

      if (remainder === BigInt(0)) {
        return (sign < 0 ? '-' : '') + quotient.toString() + '.0';
      }

      // Compute decimal fraction
      let fracStr = '.';
      let r = remainder * BigInt(10);
      for (let i = 0; i < 20 && r > BigInt(0); i++) {
        const digit = r / divisor;
        fracStr += digit.toString();
        r = (r % divisor) * BigInt(10);
      }

      return (sign < 0 ? '-' : '') + quotient.toString() + fracStr;
    }
  }

  // Handle infinity and NaN
  if (exponent === maxExponent) {
    if (allMantissaZero) {
      return signBit === 0 ? 'Infinity' : '-Infinity';
    }
    return 'NaN';
  }

  // Normal number: sign × (1 + mantissa/2^mantissaBits) × 2^(exponent - bias)
  // = sign × (2^mantissaBits + mantissa) / 2^mantissaBits × 2^(exponent - bias)
  // = sign × (2^mantissaBits + mantissa) × 2^(exponent - bias - mantissaBits)

  const actualExponent = exponent - format.bias;
  const sign = signBit === 0 ? 1 : -1;
  const numerator = (BigInt(1) << BigInt(format.mantissaBits)) + mantissaBigInt;
  const totalExp = actualExponent - format.mantissaBits;

  if (totalExp >= 0) {
    // Positive exponent - shift left
    const result = numerator << BigInt(totalExp);
    return (sign < 0 ? '-' : '') + result.toString() + '.0';
  } else {
    // Negative exponent - divide
    const divisor = BigInt(1) << BigInt(-totalExp);
    const quotient = numerator / divisor;
    const remainder = numerator % divisor;

    if (remainder === BigInt(0)) {
      return (sign < 0 ? '-' : '') + quotient.toString() + '.0';
    }

    // Compute decimal fraction digit by digit
    let fracStr = '.';
    let r = remainder * BigInt(10);
    for (let i = 0; i < 20 && r > BigInt(0); i++) {
      const digit = r / divisor;
      fracStr += digit.toString();
      r = (r % divisor) * BigInt(10);
    }

    return (sign < 0 ? '-' : '') + quotient.toString() + fracStr;
  }
}
