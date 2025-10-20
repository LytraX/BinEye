import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { FloatFormats, FloatStandard, getFloatFormatKey } from './types';
import { formatScientific, formatScientificFromString } from './utils';

export function printToFloat(value: bigint, bits: number, standard: FloatStandard): string {
  const formatKey = getFloatFormatKey(bits as BitIntResolution, standard);
  const format = FloatFormats[formatKey];

  if (!format) {
    return 'NaN';
  }

  const signBit = Number((value >> BigInt(bits - 1)) & BigInt(1));
  const exponentMask = (BigInt(1) << BigInt(format.exponentBits)) - BigInt(1);
  const exponent = Number((value >> BigInt(format.mantissaBits)) & exponentMask);
  const mantissaMask = (BigInt(1) << BigInt(format.mantissaBits)) - BigInt(1);
  const mantissaBigInt = value & mantissaMask;

  const maxExponent = (1 << format.exponentBits) - 1;
  const allMantissaZero = mantissaBigInt === BigInt(0);

  if (exponent === 0 && allMantissaZero) {
    return '0.0';
  }

  if (exponent === 0) {
    const actualExponent = 1 - format.bias;
    const sign = signBit === 0 ? 1 : -1;
    const totalExp = actualExponent - format.mantissaBits;

    if (totalExp >= 0) {
      const result = mantissaBigInt << BigInt(totalExp);
      const resultStr = result.toString();
      if (resultStr.length > 20) {
        return formatScientific(sign < 0, result);
      }
      return (sign < 0 ? '-' : '') + resultStr + '.0';
    } else {
      const divisor = BigInt(1) << BigInt(-totalExp);
      const quotient = mantissaBigInt / divisor;
      const remainder = mantissaBigInt % divisor;

      if (remainder === BigInt(0)) {
        return (sign < 0 ? '-' : '') + quotient.toString() + '.0';
      }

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

  if (exponent === maxExponent) {
    if (allMantissaZero) {
      return signBit === 0 ? 'Infinity' : '-Infinity';
    }
    return 'NaN';
  }

  const actualExponent = exponent - format.bias;
  const sign = signBit === 0 ? 1 : -1;
  const numerator = (BigInt(1) << BigInt(format.mantissaBits)) + mantissaBigInt;
  const totalExp = actualExponent - format.mantissaBits;

  if (totalExp >= 0) {
    const result = numerator << BigInt(totalExp);
    const resultStr = result.toString();

    if (resultStr.length > 20) {
      return formatScientific(sign < 0, result);
    }

    return (sign < 0 ? '-' : '') + resultStr + '.0';
  } else {
    const divisor = BigInt(1) << BigInt(-totalExp);
    const quotient = numerator / divisor;
    const remainder = numerator % divisor;

    if (remainder === BigInt(0)) {
      const resultStr = quotient.toString();
      if (resultStr.length > 20) {
        return formatScientific(sign < 0, quotient);
      }
      return (sign < 0 ? '-' : '') + resultStr + '.0';
    }

    let fracStr = '.';
    let r = remainder * BigInt(10);
    let digitCount = 0;
    for (let i = 0; i < 20 && r > BigInt(0); i++) {
      const digit = r / divisor;
      fracStr += digit.toString();
      r = (r % divisor) * BigInt(10);
      digitCount++;
    }

    const wholePart = quotient.toString();

    if (wholePart.length > 20 || wholePart.length + digitCount > 25) {
      const fullStr = wholePart + fracStr.replace('.', '');
      return formatScientificFromString(sign < 0, fullStr, wholePart.length);
    }

    return (sign < 0 ? '-' : '') + wholePart + fracStr;
  }
}
