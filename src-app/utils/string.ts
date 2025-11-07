import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

export function blockTypeCaption(
  type: BlockType,
  bits: BitIntResolution | number,
  options?: { short?: boolean }
): string {
  switch (type) {
    case 'integer':
      return options?.short ? `I${bits}` : `Int ${bits}`;
    case 'color32':
      return options?.short ? `C32` : `Color 32`;
    default:
      return `${bits}-bit ${String(type)}`;
  }
}

/**
 * Converts a positive integer to A–Z uppercase base (like Excel columns)
 * Example: 1 -> A, 26 -> Z, 27 -> AA, 52 -> AZ, 53 -> BA
 */
export function numberToAZBase(num: number, options?: { letterCase?: 'upper' | 'lower' }): string {
  if (num <= 0 || !Number.isFinite(num)) {
    throw new Error('Input must be a positive finite integer');
  }

  const baseCharCode = options?.letterCase === 'lower' ? 97 : 65; // 'a' or 'A'
  let result = '';

  while (num > 0) {
    num--; // shift because A=1 not A=0
    result = String.fromCharCode((num % 26) + baseCharCode) + result;
    num = Math.floor(num / 26);
  }
  return result;
}
