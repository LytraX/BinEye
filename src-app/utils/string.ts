import { BitIntResolution, BlockType } from '@shared/domain/blocks';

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
