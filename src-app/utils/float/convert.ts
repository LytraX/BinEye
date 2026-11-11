import { floatText } from './text';
import { FloatStandard, floatFormatOf } from './types';

/**
 * The shortest text that reads back to the float `value` (a word of `bits` bits) in `standard`:
 * `0.1`, `1.0`, `-0.0`, `1e+21`, `Infinity`, `NaN`. `NaN` for a width without a float format.
 */
export function printToFloat(value: bigint, bits: number, standard: FloatStandard): string {
  const format = floatFormatOf(bits, standard);

  return format ? floatText(value, format).shortest : 'NaN';
}
