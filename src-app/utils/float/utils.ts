import { FloatFormat } from './types';

export function encodeToFloat(num: number, format: FloatFormat): bigint | null {
  if (num === 0 || Object.is(num, -0)) {
    return BigInt(0);
  }

  if (!isFinite(num)) {
    const maxExp = (1 << format.exponentBits) - 1;
    const signBit = num < 0 ? 1 : 0;
    const expBits = BigInt(maxExp) << BigInt(format.mantissaBits);
    return (BigInt(signBit) << BigInt(format.exponentBits + format.mantissaBits)) | expBits;
  }

  const sign = num < 0 ? 1 : 0;
  const absNum = Math.abs(num);

  let exponent = Math.floor(Math.log2(absNum));

  // Max exponent value (all bits set means infinity/NaN)
  const maxExpValue = (1 << format.exponentBits) - 1;
  if (exponent + format.bias >= maxExpValue) {
    return null; // Would overflow to infinity
  }

  // Check for underflow to subnormal
  const minNormalExp = 1 - format.bias;
  if (exponent < minNormalExp) {
    // Subnormal number
    const subnormalExp = minNormalExp;
    const mantissaValue = absNum / Math.pow(2, subnormalExp);
    const maxMantissa = Math.pow(2, format.mantissaBits);
    const mantissaBitsValue = Math.round(mantissaValue * maxMantissa);

    if (mantissaBitsValue === 0) {
      return BigInt(0); // Underflow to zero
    }

    if (mantissaBitsValue >= maxMantissa) {
      // Would promote to normal number
      exponent = minNormalExp;
    } else {
      // Valid subnormal
      const signBits = BigInt(sign) << BigInt(format.exponentBits + format.mantissaBits);
      return signBits | BigInt(mantissaBitsValue);
    }
  }

  // Normal number encoding
  const biasedExp = exponent + format.bias;

  // Calculate mantissa: remove the implicit leading 1
  const mantissaValue = absNum / Math.pow(2, exponent) - 1.0;
  const maxMantissa = Math.pow(2, format.mantissaBits);
  const mantissaBitsValue = Math.round(mantissaValue * maxMantissa);

  // Check if rounding caused mantissa overflow
  if (mantissaBitsValue >= maxMantissa) {
    // Mantissa overflowed, increment exponent
    const newBiasedExp = biasedExp + 1;
    if (newBiasedExp >= maxExpValue) {
      return null; // Overflow to infinity
    }
    const signBits = BigInt(sign) << BigInt(format.exponentBits + format.mantissaBits);
    const expBits = BigInt(newBiasedExp) << BigInt(format.mantissaBits);
    return signBits | expBits; // Mantissa is 0
  }

  // Assemble the float
  const signBits = BigInt(sign) << BigInt(format.exponentBits + format.mantissaBits);
  const expBits = BigInt(biasedExp) << BigInt(format.mantissaBits);
  const mantBits = BigInt(mantissaBitsValue);

  return signBits | expBits | mantBits;
}
