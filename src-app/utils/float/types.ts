import { FloatFormat, floatFormatFor } from './formats';

export type FloatValidationResult =
  | {
      isValid: true;
      /** The text of the float stored (as `floatText` shows it) */
      value: string;
      encoded: bigint;
      /** Whether the float stored is exactly the number typed */
      exact: boolean;
    }
  | {
      isValid: false;
      error: string;
    };

/**
 * How a word is read as a float: `IEEE754` (E4M3 on 8-bit words, as the `FLOAT` format), `E4M3`,
 * `E5M2` (8 bits) and `BF16` (bfloat16, 16 bits)
 */
export type FloatStandard = 'IEEE754' | 'E5M2' | 'E4M3' | 'BF16';

export interface FloatValidationOptions {
  bits: number;
  standard: FloatStandard;
}

/** The format a word of `bits` bits is read in by `standard`, or null where there is none */
export function floatFormatOf(bits: number, standard: FloatStandard): FloatFormat | null {
  switch (standard) {
    case 'E5M2':
      return floatFormatFor('E5M2', bits);
    case 'BF16':
      return floatFormatFor('BF16', bits);
    case 'E4M3':
      return bits === 8 ? floatFormatFor('FLOAT', 8) : null;
    case 'IEEE754':
      return floatFormatFor('FLOAT', bits);
  }
}
