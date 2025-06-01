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
