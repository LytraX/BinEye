import i18n from 'i18next';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import { printToBase } from '@shared/utils/integer/convert';
import { printToFloat } from '@shared/utils/float/convert';
import { FLOAT_FORMATS, FloatFormat, FloatFormatName } from '@shared/utils/float/formats';
import { floatText } from '@shared/utils/float/text';
import { FloatStandard } from '@shared/utils/float/types';

/** Get number of bits required to represent the value */
export function getBitLength(value: bigint): number {
  if (value === 0n) return 1;
  let bits = 0;
  let v = value < 0n ? -value : value;
  while (v > 0n) {
    v >>= 1n;
    bits++;
  }
  return bits;
}

/**
 * Pick smallest supported resolution that can hold bitLength bits. The floor at 8 is deliberate:
 * 1 is a value width (OPERATION.md, "1-bit values"), but a value that passes through here comes
 * back 8 bits with its pattern unchanged, which keeps 1-bit widths out of stored widths.
 */
export function pickResolution(bits: number): BitIntResolution {
  if (bits <= 8) return 8;
  if (bits <= 16) return 16;
  if (bits <= 32) return 32;
  if (bits <= 64) return 64;
  if (bits <= 128) return 128;
  if (bits <= 256) return 256;
  if (bits <= 512) return 512;
  return 1024;
}

/** Get max value for a given resolution and signedness */
export function getMaxValue(resolution: BitIntResolution, signed: boolean): bigint {
  if (signed) {
    return (1n << BigInt(resolution - 1)) - 1n; // 2^(n-1) - 1
  } else {
    return (1n << BigInt(resolution)) - 1n; // 2^n - 1
  }
}

/** Get min value for a given resolution and signedness */
export function getMinValue(resolution: BitIntResolution, signed: boolean): bigint {
  if (signed) {
    return -(1n << BigInt(resolution - 1)); // -2^(n-1)
  } else {
    return 0n;
  }
}

/** Get required bits for signed integer representation */
export function getRequiredBitsForSigned(value: bigint): number {
  if (value === 0n) return 1;

  if (value > 0n) {
    // Positive: need bitLength + 1 for sign bit
    return getBitLength(value) + 1;
  } else {
    // Negative: check if it's exactly -2^n (like -128, -32768, etc.)
    const absValue = -value;
    const bitLength = getBitLength(absValue);

    // Check if absValue is a power of 2
    if ((absValue & (absValue - 1n)) === 0n) {
      // It's -2^n, fits in bitLength bits (e.g., -128 fits in 8 bits)
      return bitLength;
    } else {
      // Needs extra sign bit
      return bitLength + 1;
    }
  }
}

/**
 * Determine optimal sign and resolution for a value.
 * Returns { signed, resolution } based on the auto-adapt logic.
 */
export function determineOptimalSignAndResolution(
  value: bigint,
  fixedSigned?: boolean,
  fixedResolution?: BitIntResolution
): { signed: boolean; resolution: BitIntResolution } {
  // If both are fixed, just return them
  if (fixedSigned !== undefined && fixedResolution !== undefined) {
    return { signed: fixedSigned, resolution: fixedResolution };
  }

  // If only resolution is fixed, determine sign
  if (fixedResolution !== undefined) {
    // If signed is not fixed, determine it
    if (fixedSigned === undefined) {
      // Negative always needs signed
      if (value < 0n) {
        return { signed: true, resolution: fixedResolution };
      }
      // Positive: use unsigned if possible
      const maxUnsigned = getMaxValue(fixedResolution, false);
      if (value <= maxUnsigned) {
        return { signed: false, resolution: fixedResolution };
      }
      // Doesn't fit unsigned, use signed
      return { signed: true, resolution: fixedResolution };
    }
    return { signed: fixedSigned, resolution: fixedResolution };
  }

  // If only signed is fixed, determine resolution
  if (fixedSigned !== undefined) {
    const requiredBits = fixedSigned ? getRequiredBitsForSigned(value) : getBitLength(value);
    return { signed: fixedSigned, resolution: pickResolution(requiredBits) };
  }

  // Both are auto-adapt
  // Start with signed by default, but switch to unsigned for positive numbers when beneficial
  if (value < 0n) {
    // Negative: must be signed
    const requiredBits = getRequiredBitsForSigned(value);
    return { signed: true, resolution: pickResolution(requiredBits) };
  }

  // Positive: try to find smallest representation
  // First try current signed at minimal resolution
  const requiredBitsSigned = getRequiredBitsForSigned(value);
  const resolutionForSigned = pickResolution(requiredBitsSigned);

  // Try unsigned
  const requiredBitsUnsigned = getBitLength(value);
  const resolutionForUnsigned = pickResolution(requiredBitsUnsigned);

  // If unsigned uses smaller or equal resolution, prefer unsigned
  if (resolutionForUnsigned <= resolutionForSigned) {
    return { signed: false, resolution: resolutionForUnsigned };
  }

  // Otherwise use signed
  return { signed: true, resolution: resolutionForSigned };
}

/**
 * The width an auto-adapting integer input shows when it isn't editing: `displayBits` when given
 * (a Number node's stored resolution), but never narrower than the value needs (`autoBits`);
 * `autoBits` without it. Unlike `bits`, it doesn't lock validation or typing.
 */
export function compactNumberDisplayBits(
  autoBits: BitIntResolution,
  displayBits?: BitIntResolution
): BitIntResolution {
  return displayBits !== undefined && displayBits > autoBits ? displayBits : autoBits;
}

/** Auto-detect resolution for float values - 32 for smaller values, 64 for larger */
export function pickFloatResolution(value: bigint): BitIntResolution {
  // For floats, check if the value fits in 32 bits
  const maxFloat32 = 0xffffffffn;
  if (value <= maxFloat32) return 32;
  return 64;
}

/** Get sign label text */
export function getSignLabel(signed: boolean): string {
  return i18n.t(signed ? 'controls.signed' : 'controls.unsigned');
}

/** What a compact number view shows: its type, base, value and (fixed or auto) bits and sign */
export interface CompactNumberDisplayOptions {
  type: BlockType;
  base: number;
  intValue: bigint;
  bits?: BitIntResolution;
  signed?: boolean;
  /**
   * A float view's format, when the value says which (a float result's tag, FLOAT_OPERATION.md
   * "The format tag"); without it a float reads in its width's default, E4M3 at 8 bits
   */
  floatFormat?: FloatFormatName;
}

/**
 * The chip naming a float format (FLOAT_OPERATION.md, "The node body"): `FLOAT 32` for the IEEE
 * binary formats (the FLOAT chip), and `BF16`, `E4M3`, `E5M2` for the others, as the bits sheet's
 * line labels name them
 */
export function floatFormatChip(format: FloatFormat): string {
  switch (format.name) {
    case 'bfloat16':
      return 'BF16';
    case 'e4m3':
      return 'E4M3';
    case 'e5m2':
      return 'E5M2';
    default:
      return `FLOAT ${format.bits}`;
  }
}

/** The bits and sign a compact number view shows: the given ones, or picked for the value */
export function compactNumberState({ type, intValue, bits, signed }: CompactNumberDisplayOptions): {
  bits: BitIntResolution;
  signed: boolean;
} {
  if (type === 'float') {
    return { bits: bits ?? pickFloatResolution(intValue), signed: true };
  }
  const optimal = determineOptimalSignAndResolution(intValue, signed, bits);
  return { bits: bits ?? optimal.resolution, signed: signed ?? optimal.signed };
}

/** The value text of a compact number view (`bits` and `signed` from `compactNumberState`) */
export function compactNumberText({
  type,
  base,
  intValue,
  bits,
  signed,
  floatFormat,
}: Omit<CompactNumberDisplayOptions, 'bits' | 'signed'> & {
  bits: BitIntResolution;
  signed: boolean;
}): string {
  if (type === 'float') {
    if (floatFormat !== undefined && FLOAT_FORMATS[floatFormat].bits === bits) {
      return floatText(intValue & ((1n << BigInt(bits)) - 1n), FLOAT_FORMATS[floatFormat]).text;
    }
    const floatMode: FloatStandard = bits === 8 ? 'E4M3' : 'IEEE754';
    return printToFloat(intValue, bits, floatMode);
  }
  const mask = (1n << BigInt(bits)) - 1n;
  return printToBase({ value: intValue & mask, base, signed, bits });
}

/** The labels a compact number view shows above its value (`undefined` for a hidden one) */
export function compactNumberLabels({
  type,
  base,
  bits,
  signed,
  showBits,
  showBase,
  showSign,
  floatFormat,
}: {
  type: BlockType;
  base: number;
  bits: BitIntResolution;
  signed: boolean;
  showBits: boolean;
  showBase: boolean;
  showSign: boolean;
  floatFormat?: FloatFormatName;
}): { bits?: string; base?: string; sign?: string } {
  const floatChip =
    floatFormat !== undefined && FLOAT_FORMATS[floatFormat].bits === bits
      ? floatFormatChip(FLOAT_FORMATS[floatFormat])
      : `FLOAT ${bits}`;
  return {
    bits: showBits ? `${bits} BIT` : undefined,
    base: showBase ? (type === 'integer' ? `BASE ${base}` : floatChip) : undefined,
    sign: showSign && type !== 'float' ? getSignLabel(signed) : undefined,
  };
}
