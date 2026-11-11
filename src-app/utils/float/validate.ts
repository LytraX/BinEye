import { parseFloatText } from './parse';
import { floatText } from './text';
import { FloatFormat } from './formats';
import { FloatValidationOptions, FloatValidationResult, floatFormatOf } from './types';

/**
 * Reads a typed float for a word of `bits` bits: the nearest float, ties to even (`exact` says
 * whether it is the number typed). Errors: not a number, beyond the largest finite value, or
 * infinity in a format without one.
 */
export function validateFloatNumber(
  input: string,
  { bits, standard }: FloatValidationOptions
): FloatValidationResult {
  const format = floatFormatOf(bits, standard);

  if (!format) {
    return { isValid: false, error: `No ${standard} float format has ${bits} bits` };
  }

  return validateFloatText(input, format);
}

/** Reads a typed float in `format`, as `validateFloatNumber` */
export function validateFloatText(input: string, format: FloatFormat): FloatValidationResult {
  const parsed = parseFloatText(input, format);

  if (!parsed.ok) {
    switch (parsed.error) {
      case 'syntax':
        return { isValid: false, error: 'Input is not a valid number' };
      case 'overflow':
        return {
          isValid: false,
          error: `${input.trim()} is beyond the largest ${format.label} value`,
        };
      case 'no-infinity':
        return { isValid: false, error: `${format.label} has no infinity` };
    }
  }

  return {
    isValid: true,
    value: floatText(parsed.pattern, format).shortest,
    encoded: parsed.pattern,
    exact: parsed.exact,
  };
}
