import { floatText } from './text';
import { FloatStandard, floatFormatOf } from './types';

/**
 * The text the float `value` (a word of `bits` bits) shows in `standard`: its exact decimal when
 * short, else the shortest text that reads back to it:
 * `0.1`, `1.0`, `-0.0`, `1e+21`, `Infinity`, `NaN`. `NaN` for a width without a float format.
 */
export function printToFloat(value: bigint, bits: number, standard: FloatStandard): string {
  const format = floatFormatOf(bits, standard);

  return format ? floatText(value, format).text : 'NaN';
}
