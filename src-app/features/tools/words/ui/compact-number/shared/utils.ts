import { BitIntResolution } from '@shared/tools/words/domain/blocks';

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

/** Pick smallest supported resolution that can hold bitLength bits */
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

/** Auto-detect resolution for float values - 32 for smaller values, 64 for larger */
export function pickFloatResolution(value: bigint): BitIntResolution {
  // For floats, check if the value fits in 32 bits
  const maxFloat32 = 0xffffffffn;
  if (value <= maxFloat32) return 32;
  return 64;
}

/** Base width for 8-bit (1 byte) representation */
export const BYTE_WIDTH = 90;

/** Calculate width in pixels based on bit resolution */
export function getWidthFromBits(bits: BitIntResolution): number {
  // if (bits === 8) return BYTE_WIDTH;
  if (bits <= 16) return BYTE_WIDTH * 2;
  return BYTE_WIDTH * 4; // 32bit and above
}

/** Calculate optimal font size based on available width */
export function getFontSize(str: string, containerWidth: number): number {
  if (str.length === 0) return 1.7; // Max size for empty string

  // Constants
  const padding = 16; // 8px on each side
  const charWidthRatio = 0.6; // Monospace character width is ~60% of font size
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);

  // Available width for text
  const availableWidth = containerWidth - padding;

  // Calculate optimal font size in rem
  // availableWidth = str.length * fontSize(rem) * rootFontSize * charWidthRatio
  // fontSize(rem) = availableWidth / (str.length * rootFontSize * charWidthRatio)
  const optimalFontSize = availableWidth / (str.length * rootFontSize * charWidthRatio);

  // Clamp between 0.9rem and 1.7rem
  return Math.max(0.9, Math.min(1.7, optimalFontSize));
}

/** Get sign label text */
export function getSignLabel(signed: boolean): string {
  return signed ? 'Signed' : 'Unsigned';
}
