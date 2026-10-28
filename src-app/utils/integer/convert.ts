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
}

export function expandConverterOption(option: string): Converter | null {
  const expanded = option.match(/(.*?)(\d*)$/);
  if (!expanded) return null;

  const [, prefix, baseStr] = expanded;
  const name = prefix.toUpperCase();
  const base = parseInt(baseStr || '10', 10);

  if (name === 'A' || name === 'ASCII') {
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

export function fastBaseAny(value: bigint, base: number): string {
  if (value === 0n) return '0';

  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+/';
  const baseBigInt = BigInt(base);
  const digits: string[] = [];
  let num = value;

  while (num > 0n) {
    digits.push(chars[Number(num % baseBigInt)]);
    num = num / baseBigInt;
  }

  return digits.reverse().join('');
}

export function convertToBase(value: bigint, base: number): string {
  // Use built-in for bases 2-36
  if (base <= 36) {
    return value.toString(base).toUpperCase();
  }

  // Use custom function for bases 37-64
  return fastBaseAny(value, base);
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
  const displayValue = base === 10 ? integerSignAdjust({ value, bits, signed }) : value;

  // Use built-in for bases 2-36
  if (base <= 36) {
    return displayValue.toString(base).toUpperCase();
  }

  // Use custom function for bases 37-64
  return fastBaseAny(displayValue, base);
}
