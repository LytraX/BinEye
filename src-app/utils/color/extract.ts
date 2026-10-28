import { ColorKeyToByteIndexBE, ColorRGBAByteIndexBE, ColorRGBAKey } from '@shared/domain/colors';

export function extractRGBAColorPart(
  value: number | bigint,
  part: ColorRGBAByteIndexBE,
  index = 0
): number {
  return Number((BigInt(value) >> BigInt(index * 32 + part * 8)) & 0xffn);
}

export function extractRGBAColorPartFromKey(
  value: number | bigint,
  part: ColorRGBAKey,
  index = 0
): number {
  const partIndex = ColorKeyToByteIndexBE[part];
  return extractRGBAColorPart(value, partIndex, index);
}
