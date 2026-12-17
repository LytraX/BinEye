import type { FloatVariant } from '@shared/utils/float/formats';

export type ConverterType = 'integer' | 'float';
export type ConverterAlphabet =
  | {
      name: 'standard';
      base: 10;
    }
  | {
      name: 'ascii';
      base: number;
    }
  | {
      name: 'custom';
      chars: string;
    };

export interface Converter {
  type: ConverterType;
  alphabet: ConverterAlphabet;
  /** A float converter's format other than `FLOAT`'s: `BF16` or `E5M2` (absent for `FLOAT`) */
  float?: Exclude<FloatVariant, 'FLOAT'>;
}

/** A float converter's format: `FLOAT` unless it names another */
export function converterFloatVariant(converter: Converter): FloatVariant {
  return converter.float ?? 'FLOAT';
}

/** Digits of bases up to 64: base 64 uses all of them */
const BASE_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+/';

export const MIN_BASE = 2;
export const MAX_BASE = BASE_DIGITS.length;

/** The names a document has for the bases: `A2` to `A64` */
export const BASE_FORMATS: readonly string[] = Array.from(
  { length: MAX_BASE - MIN_BASE + 1 },
  (_, i) => `A${MIN_BASE + i}`
);

/** Whether integers can be printed in `base`: an integer from 2 to 64 */
export function isSupportedBase(base: number): boolean {
  return Number.isInteger(base) && base >= MIN_BASE && base <= MAX_BASE;
}

/**
 * The converter an entry of `converters` names, or null for an entry that isn't shown: an unknown
 * name, or an `A`/`ASCII` base outside 2–64. The stored entries aren't changed either way.
 */
export function expandConverterOption(option: string): Converter | null {
  const upper = option.toUpperCase();

  if (upper === 'BF16' || upper === 'E5M2') {
    return { type: 'float', alphabet: { name: 'standard', base: 10 }, float: upper };
  }

  const expanded = option.match(/(.*?)(\d*)$/);
  if (!expanded) return null;

  const [, prefix, baseStr] = expanded;
  const name = prefix.toUpperCase();
  const base = parseInt(baseStr || '10', 10);

  if (name === 'A' || name === 'ASCII') {
    if (!isSupportedBase(base)) return null;

    return {
      type: 'integer',
      alphabet: {
        name: 'ascii',
        base,
      },
    };
  }

  if (name === 'F' || name === 'FLOAT') {
    return {
      type: 'float',
      alphabet: {
        name: 'standard',
        base: 10,
      },
    };
  }

  return null;
}

/**
 * The converters `options` name, in order, each once: entries naming the same converter (`A16`
 * and `a16`, `F` and `FLOAT`, `bf16` and `BF16`) give one, and entries that aren't shown none
 */
export function expandConverterOptions(options: readonly string[]): Converter[] {
  const seen = new Set<string>();
  const converters: Converter[] = [];

  for (const option of options) {
    const converter = expandConverterOption(option);
    const key = converter && JSON.stringify(converter);

    if (converter && key && !seen.has(key)) {
      seen.add(key);
      converters.push(converter);
    }
  }

  return converters;
}

/** `value` in `base` (2–64) with the `0-9A-Za-z+/` digits; empty for an unsupported base */
export function fastBaseAny(value: bigint, base: number): string {
  if (!isSupportedBase(base)) return '';
  if (value === 0n) return '0';
  if (value < 0n) return `-${fastBaseAny(-value, base)}`;

  const baseBigInt = BigInt(base);
  const digits: string[] = [];
  let num = value;

  while (num > 0n) {
    digits.push(BASE_DIGITS[Number(num % baseBigInt)]);
    num = num / baseBigInt;
  }

  return digits.reverse().join('');
}

/** `value` in `base` (2–64), uppercase up to base 36; empty for an unsupported base */
export function convertToBase(value: bigint, base: number): string {
  if (!isSupportedBase(base)) return '';

  // Use built-in for bases 2-36
  if (base <= 36) {
    return value.toString(base).toUpperCase();
  }

  // Use custom function for bases 37-64
  return fastBaseAny(value, base);
}

/** All ones in `bits` bits: the largest unsigned value (exact at any size, unlike `2 ** bits`) */
export function maxUnsigned(bits: number): bigint {
  return (1n << BigInt(bits)) - 1n;
}

export function integerSignAdjust({
  value,
  bits,
  signed,
}: {
  value: bigint;
  bits: number;
  signed?: boolean;
}): bigint {
  if (signed) {
    // Check if MSB is set (negative in two's complement)
    const signBit = 1n << BigInt(bits - 1);
    if (value & signBit) {
      // Negative: subtract 2^resolution to get signed value
      const maxValue = 1n << BigInt(bits);
      return value - maxValue;
    }
  }

  return value;
}

/**
 * `value` as an input shows it in `base` (2–64): two's complement in base 10 when `signed`,
 * uppercase up to base 36. Empty for an unsupported base (never throws: it runs in render).
 */
export function printToBase({
  value,
  base,
  signed,
  bits,
}: {
  value: bigint;
  base: number;
  signed?: boolean;
  bits: number;
}): string {
  if (!isSupportedBase(base)) return '';

  const displayValue = base === 10 ? integerSignAdjust({ value, bits, signed }) : value;

  // Use built-in for bases 2-36
  if (base <= 36) {
    return displayValue.toString(base).toUpperCase();
  }

  // Use custom function for bases 37-64
  return fastBaseAny(displayValue, base);
}
