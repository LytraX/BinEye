import { BitIntResolution, BlockType } from '@domain/types';

export function blockTypeCaption(type: BlockType, bits: BitIntResolution | number): string {
  switch (type) {
    case 'integer':
      return `${bits} Int`;
    case 'color32':
      return `Color 32`;
    default:
      return `${bits}-bit ${String(type)}`;
  }
}
