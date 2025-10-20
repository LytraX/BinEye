import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  FloatFormats,
  FloatValidationOptions,
  FloatValidationResult,
  getFloatFormatKey,
} from './types';
import { encodeToFloat } from './utils';
import { printToFloat } from './convert';

export function validateFloatNumber(
  input: string,
  options: FloatValidationOptions
): FloatValidationResult {
  const { bits, standard } = options;

  if (bits === 8 && standard === 'IEEE754') {
    return {
      isValid: false,
      error: '8-bit floats require E5M2 or E4M3 standard',
    };
  }

  if (bits !== 8 && (standard === 'E5M2' || standard === 'E4M3')) {
    return {
      isValid: false,
      error: 'E5M2 and E4M3 standards are only valid for 8-bit floats',
    };
  }

  const validBits: BitIntResolution[] = [8, 16, 32, 64, 128, 256];
  if (!validBits.includes(bits)) {
    return {
      isValid: false,
      error: `Invalid bit resolution. Must be one of: ${validBits.join(', ')}`,
    };
  }

  // Disable validation for 128/256-bit (JavaScript can't handle these sizes)
  if (bits > 64) {
    return {
      isValid: false,
      error: `Input validation not supported for ${bits}-bit floats (JavaScript limitation). Use printToFloat with hex bit patterns instead.`,
    };
  }

  const formatKey = getFloatFormatKey(bits, standard);
  const format = FloatFormats[formatKey];

  if (!format) {
    return {
      isValid: false,
      error: `Unsupported format: ${formatKey}`,
    };
  }

  const trimmed = input.trim().toLocaleLowerCase();

  if (trimmed === 'infinity' || trimmed === '+infinity' || trimmed === '-infinity') {
    return { isValid: false, error: 'Cannot assign Infinity value' };
  }

  if (trimmed === 'nan') {
    return { isValid: false, error: 'Cannot assign NaN value' };
  }

  const num = parseFloat(trimmed);

  if (isNaN(num)) {
    return {
      isValid: false,
      error: 'Input is not a valid number',
    };
  }

  // Try to encode the number
  const encoded = encodeToFloat(num, format);

  if (encoded === null) {
    return {
      isValid: false,
      error: `Value ${num} cannot be represented in ${bits}-bit ${standard} format (overflow)`,
    };
  }

  // Decode back and compare
  const decoded = printToFloat(encoded, bits, standard);

  // Handle special case of zero
  if (num === 0) {
    if (decoded === '0.0') {
      return { isValid: true, value: '0', encoded: 0n };
    }
  }

  // Parse the decoded value and compare
  const decodedNum = parseFloat(decoded);

  // For the comparison, we need to check if they're "close enough"
  // due to the round-trip through the format
  const epsilon = Math.abs(num) * 1e-10;
  const diff = Math.abs(decodedNum - num);

  if (diff > epsilon && decodedNum !== num) {
    return {
      isValid: false,
      error: `Value ${num} cannot be precisely represented in ${bits}-bit ${standard} (closest: ${decoded})`,
    };
  }

  return {
    isValid: true,
    value: num.toString(),
    encoded,
  };
}
