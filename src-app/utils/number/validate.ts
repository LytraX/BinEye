import { BitIntResolution, NumberBase, SignMode } from '@domain/types';
import { printToBase } from './convert';

export interface ValidationResult {
  isValid: boolean;
  value?: bigint;
  error?: string;
  min: bigint;
  max: bigint;
}

export interface ValidationOptions {
  bits: BitIntResolution;
  base: NumberBase;
  signed?: SignMode;
  allowNegativeForNonDecimal?: boolean;
}

/**
 * Validates a multibase number string against BigInt min/max values for given bit resolution
 * Supports bases 2-64 and up to 1024 bits resolution
 */
export function validateMultibaseNumber(
  input: string,
  options: ValidationOptions
): ValidationResult {
  const {
    bits,
    base,
    signed = 'unsigned',
    allowNegativeForNonDecimal = false,
  } = options;

  // Validate base range
  if (base < 2 || base > 64 || !Number.isInteger(base)) {
    return {
      isValid: false,
      error: `Base must be an integer between 2 and 64, got: ${base}`,
      min: 0n,
      max: 0n,
    };
  }

  // Calculate min/max values for the given bit resolution
  const { min, max } = getMinMaxValues(bits, signed);

  try {
    // Clean and validate input format
    const cleanInput = input.trim();
    if (!cleanInput) {
      return {
        isValid: false,
        error: 'Empty or invalid input',
        min,
        max,
      };
    }

    // Check for negative sign
    const isNegative = cleanInput.startsWith('-');
    const positiveInput = isNegative ? cleanInput.slice(1) : cleanInput;

    // For non-decimal bases, negative is only allowed if explicitly enabled or if signed decimal
    if (isNegative && base !== 10 && !allowNegativeForNonDecimal) {
      return {
        isValid: false,
        error: `Negative numbers not supported for base ${base}`,
        min,
        max,
      };
    }

    // Validate input format for the specific base
    const formatValidation = validateInputFormat(positiveInput, base);
    if (!formatValidation.isValid) {
      return {
        isValid: false,
        error: formatValidation.error,
        min,
        max,
      };
    }

    // Parse the number based on the base
    let value: bigint;
    try {
      value = parseMultibaseNumber(positiveInput, base);
      if (isNegative) {
        value = -value;
      }
    } catch (error) {
      return {
        isValid: false,
        error: `Failed to parse number: ${error instanceof Error ? error.message : 'Unknown error'}`,
        min,
        max,
      };
    }

    // Check if value is within range
    if (value < min || value > max) {
      const valueInBase = printToBase({
        value,
        base,
        signed: signed === 'signed',
        bits,
      });
      const minInBase = printToBase({
        value: min,
        base,
        signed: signed === 'signed',
        bits,
      });
      const maxInBase = printToBase({
        value: max,
        base,
        signed: signed === 'signed',
        bits,
      });

      return {
        isValid: false,
        error: `Value ${valueInBase} is out of range. Must be between ${minInBase} and ${maxInBase}`,
        min,
        max,
        value,
      };
    }

    return {
      isValid: true,
      value,
      min,
      max,
    };
  } catch (error) {
    return {
      isValid: false,
      error: `Validation error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      min,
      max,
    };
  }
}

/**
 * Calculate min/max values for given bit resolution and sign mode
 */
function getMinMaxValues(
  bits: BitIntResolution,
  signed: SignMode
): { min: bigint; max: bigint } {
  if (signed === 'unsigned') {
    return {
      min: 0n,
      max: (1n << BigInt(bits)) - 1n, // 2^bits - 1
    };
  } else {
    const maxPositive = (1n << BigInt(bits - 1)) - 1n; // 2^(bits-1) - 1
    return {
      min: -(1n << BigInt(bits - 1)), // -2^(bits-1)
      max: maxPositive,
    };
  }
}

/**
 * Get valid characters for a given base (2-64)
 */
function getValidCharsForBase(base: number): string {
  const digits = '0123456789';
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const symbols = '+/'; // For base 63-64

  if (base <= 10) {
    return digits.slice(0, base);
  } else if (base <= 36) {
    return digits + lowercase.slice(0, base - 10);
  } else if (base <= 62) {
    return digits + lowercase + uppercase.slice(0, base - 36);
  } else if (base <= 64) {
    return digits + lowercase + uppercase + symbols.slice(0, base - 62);
  }

  return '';
}

/**
 * Validate input format for any base (2-64)
 */
function validateInputFormat(
  input: string,
  base: number
): { isValid: boolean; error?: string } {
  if (!input) {
    return { isValid: false, error: 'Empty input' };
  }

  let cleanedInput = input;

  // Handle common prefixes for standard bases
  if (base === 2 && input.toLowerCase().startsWith('0b')) {
    cleanedInput = input.slice(2);
  } else if (base === 8 && input.toLowerCase().startsWith('0o')) {
    cleanedInput = input.slice(2);
  } else if (base === 16 && input.toLowerCase().startsWith('0x')) {
    cleanedInput = input.slice(2);
  }

  if (!cleanedInput) {
    return { isValid: false, error: 'Empty input after removing prefix' };
  }

  const validChars = getValidCharsForBase(base);

  // Check each character individually
  // For bases <= 36: case insensitive
  // For bases > 36: case sensitive
  for (const char of cleanedInput) {
    if (base <= 36) {
      // Case insensitive for bases <= 36
      const lowerChar = char.toLowerCase();
      if (!validChars.toLowerCase().includes(lowerChar)) {
        return {
          isValid: false,
          error: `Invalid character '${char}' for base ${base}. Valid characters: ${validChars} (case insensitive)`,
        };
      }
    } else {
      // Case sensitive for bases > 36
      if (!validChars.includes(char)) {
        return {
          isValid: false,
          error: `Invalid character '${char}' for base ${base}. Valid characters: ${validChars} (case sensitive)`,
        };
      }
    }
  }

  return { isValid: true };
}

/**
 * Parse multibase number to BigInt for any base (2-64)
 */
function parseMultibaseNumber(input: string, base: NumberBase): bigint {
  let cleanedInput = input;

  // Remove common base prefixes
  const lowerInput = input.toLowerCase();
  if (base === 2 && lowerInput.startsWith('0b')) {
    cleanedInput = input.slice(2);
  } else if (base === 8 && lowerInput.startsWith('0o')) {
    cleanedInput = input.slice(2);
  } else if (base === 16 && lowerInput.startsWith('0x')) {
    cleanedInput = input.slice(2);
  }

  // Use custom parser for all bases to ensure consistency
  return parseCustomBase(cleanedInput, base);
}

/**
 * Custom parser for any base (2-64)
 */
function parseCustomBase(input: string, base: number): bigint {
  const digits = '0123456789';
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const symbols = '+/';

  let result = 0n;
  const baseBigInt = BigInt(base);

  for (const char of input) {
    let value = -1;

    if (base <= 36) {
      // Case insensitive for bases <= 36
      const lowerChar = char.toLowerCase();
      if (digits.includes(lowerChar)) {
        value = digits.indexOf(lowerChar);
      } else if (lowercase.includes(lowerChar)) {
        value = 10 + lowercase.indexOf(lowerChar);
      }
    } else {
      // Case sensitive for bases > 36
      if (digits.includes(char)) {
        value = digits.indexOf(char);
      } else if (lowercase.includes(char)) {
        value = 10 + lowercase.indexOf(char);
      } else if (uppercase.includes(char)) {
        value = 36 + uppercase.indexOf(char);
      } else if (symbols.includes(char)) {
        value = 62 + symbols.indexOf(char);
      }
    }

    if (value === -1 || value >= base) {
      throw new Error(`Invalid character '${char}' for base ${base}`);
    }

    result = result * baseBigInt + BigInt(value);
  }

  return result;
}

/**
 * Helper function to get bit resolution limits as strings for display
 */
export function getBitResolutionLimits(
  bits: BitIntResolution,
  signed: SignMode
) {
  const { min, max } = getMinMaxValues(bits, signed);
  return {
    min: min.toString(),
    max: max.toString(),
    minHex: '0x' + min.toString(16),
    maxHex: '0x' + max.toString(16),
    minBin: '0b' + min.toString(2),
    maxBin: '0b' + max.toString(2),
  };
}

/**
 * Helper function to validate multiple common bases at once
 */
export function validateCommonBases(
  input: string,
  bits: BitIntResolution,
  signed: SignMode = 'unsigned'
): Record<string, ValidationResult> {
  const commonBases = [2, 8, 10, 16, 32, 36, 64];
  const results: Record<string, ValidationResult> = {};

  for (const base of commonBases) {
    results[`base${base}`] = validateMultibaseNumber(input, {
      bits,
      base,
      signed,
    });
  }

  return results;
}
