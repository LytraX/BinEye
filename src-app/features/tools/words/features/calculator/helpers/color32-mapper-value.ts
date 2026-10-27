import { BitInt } from '@shared/data-access/bitint';
import type { ColorRGBAKey } from '@shared/domain/colors';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '../hooks/use-node-values';

/** Receiver port of each Color32 mapper channel (R = bits 0-7 ... A = bits 24-31) */
export const COLOR32_MAPPER_CHANNEL_INPUTS: Record<ColorRGBAKey, string> = {
  r: 'input-r',
  g: 'input-g',
  b: 'input-b',
  a: 'input-a',
};

/**
 * The 32-bit color a Color32 mapper shows. Shared by computeNodeValues and the mapper's UI hook so
 * the two can't disagree.
 *
 * - C32 connected: the source's value when it is exactly 32-bit, otherwise `null` (the channels
 *   conflict with C32 and are ignored).
 * - Otherwise: composed from the channel sources that are exactly 8-bit; missing (or invalid)
 *   channels are 0. With no valid channel source the mapper has no value (`null`).
 *
 * @param resolveSource - Value of a connection ("nodeId:pointId") feeding one of the mapper's inputs
 */
export function computeColor32MapperValue(
  node: CalculatorNode,
  resolveSource: (connectionRef: string) => ComputedValue
): ComputedValue {
  const sourceOf = (pointId: string): ComputedValue => {
    const connection = node.connections?.[pointId];
    return typeof connection === 'string' ? resolveSource(connection) : null;
  };

  if (node.connections?.['input-color32']) {
    const source = sourceOf('input-color32');
    return source && source.bits === 32 ? { value: source.value, bits: 32 } : null;
  }

  const color = { r: 0, g: 0, b: 0, a: 0 };
  let hasSource = false;

  for (const key of Object.keys(COLOR32_MAPPER_CHANNEL_INPUTS) as ColorRGBAKey[]) {
    const source = sourceOf(COLOR32_MAPPER_CHANNEL_INPUTS[key]);
    if (source && source.bits === 8) {
      color[key] = Number(source.value & 0xffn);
      hasSource = true;
    }
  }

  return hasSource ? { value: BitInt.fromRBGAColor(color).getValue(), bits: 32 } : null;
}
