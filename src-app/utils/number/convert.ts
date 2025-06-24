export function fastBaseAny(value: bigint, base: number): string {
  if (value === 0n) return '0';

  const chars =
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+/';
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
  let displayValue = value;

  // Only handle signed conversion for base 10
  if (base === 10 && signed) {
    // Check if MSB is set (negative in two's complement)
    const signBit = 1n << BigInt(bits - 1);
    if (value & signBit) {
      // Negative: subtract 2^resolution to get signed value
      const maxValue = 1n << BigInt(bits);
      displayValue = value - maxValue;
    }
  }

  // Use built-in for bases 2-36
  if (base <= 36) {
    return displayValue.toString(base).toUpperCase();
  }

  // Use custom function for bases 37-64
  return fastBaseAny(displayValue, base);
}
