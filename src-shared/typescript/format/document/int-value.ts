/**
 * Integers in documents: what the readers accept and how v2 writes them.
 */

// Decimal (optionally negative) or 0x / 0b / 0o prefixed, as accepted by BigInt()
const BIGINT_STRING = /^(-?\d+|0x[0-9a-f]+|0b[01]+|0o[0-7]+)$/i;

/**
 * An integer as found in a document: a decimal, 0x, 0b or 0o string, or a safe JSON integer.
 * Returns null for anything else. The result may be negative or wider than its resolution; see
 * `maskInt`.
 */
export function readInt(value: unknown): bigint | null {
  if (typeof value === 'string') {
    return BIGINT_STRING.test(value) ? BigInt(value) : null;
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? BigInt(value) : null;
  }
  return null;
}

/** The value as an unsigned `bits`-wide integer: negative values as two's complement, masked */
export function maskInt(value: bigint, bits: number): bigint {
  return BigInt.asUintN(bits, value);
}

/** How v2 writes an integer: "0x" + lowercase hex of the masked value, no padding */
export function intToHex(value: bigint, bits: number): string {
  return `0x${maskInt(value, bits).toString(16)}`;
}
