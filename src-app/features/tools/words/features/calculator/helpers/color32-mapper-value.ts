import { BitInt } from '@shared/data-access/bitint';
import type { ColorRGBAKey } from '@shared/domain/colors';
import type { ComputedValue, PortValues } from '../hooks/use-node-values';

/** Receiver port of each Color32 mapper channel (R = bits 0-7 ... A = bits 24-31) */
export const COLOR32_MAPPER_CHANNEL_INPUTS: Record<ColorRGBAKey, string> = {
  r: 'input-r',
  g: 'input-g',
  b: 'input-b',
  a: 'input-a',
};

/**
 * The 32-bit color a Color32 mapper shows, from the values at its receivers (connected receivers
 * only, as computeNodeValues gives them). The mapper's node value, so the UI and export agree.
 *
 * - C32 connected: the source's value when it is exactly 32-bit, otherwise `null` (the channels
 *   conflict with C32 and are ignored).
 * - Otherwise: composed from the channel sources that are exactly 8-bit; missing (or invalid)
 *   channels are 0. With no valid channel source the mapper has no value (`null`).
 */
export function computeColor32MapperValue(inputs: PortValues): ComputedValue {
  if (inputs.has('input-color32')) {
    const source = inputs.get('input-color32');
    return source && source.bits === 32 ? { value: source.value, bits: 32 } : null;
  }

  const color = { r: 0, g: 0, b: 0, a: 0 };
  let hasSource = false;

  for (const key of Object.keys(COLOR32_MAPPER_CHANNEL_INPUTS) as ColorRGBAKey[]) {
    const source = inputs.get(COLOR32_MAPPER_CHANNEL_INPUTS[key]);
    if (source && source.bits === 8) {
      color[key] = Number(source.value & 0xffn);
      hasSource = true;
    }
  }

  return hasSource ? { value: BitInt.fromRBGAColor(color).getValue(), bits: 32 } : null;
}
