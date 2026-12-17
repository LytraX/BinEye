import i18n from 'i18next';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import { printToBase } from '@utils/integer/convert';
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

/** Base width for 8-bit (1 byte) representation */
export const BYTE_WIDTH = 80;

/** Calculate width in pixels based on bit resolution */
export function getWidthFromBits(bits: BitIntResolution): number {
  if (bits <= 16) return BYTE_WIDTH * 2;
  return BYTE_WIDTH * 4; // 32bit and above
}

/**
 * The font of a compact number's value (`.input` and `.view` in compact-number-input.module.scss):
 * the generic `monospace`, which is a different font on each OS (Consolas on Windows, DejaVu Sans
 * Mono on Ubuntu)
 */
export const COMPACT_NUMBER_FONT = { family: 'monospace', weight: 'bold' } as const;

/** The glyph width of a monospace font, in em, where nothing can be measured (jsdom) */
export const FALLBACK_CHAR_WIDTH_RATIO = 0.6;

const charWidthRatios = new Map<string, number>();

/**
 * The advance width of one glyph of a monospace font, in em, measured once per font in the
 * document (a hidden span at 100px, laid out by the same CSS font matching as the rows) and
 * cached; `undefined` where nothing can be measured (jsdom: no layout, so a width of 0).
 */
export function measureCharWidthRatio(
  family: string = COMPACT_NUMBER_FONT.family,
  weight: string = COMPACT_NUMBER_FONT.weight
): number | undefined {
  const key = `${weight} ${family}`;
  const cached = charWidthRatios.get(key);
  if (cached !== undefined) return cached;
  if (typeof document === 'undefined' || !document.body) return undefined;

  const sample = '0123456789ABCDEF-.'.repeat(4);
  const span = document.createElement('span');
  span.textContent = sample;
  span.style.cssText =
    'position:absolute;left:-100000px;top:0;visibility:hidden;white-space:pre;' +
    'letter-spacing:normal;font-size:100px;line-height:normal;';
  span.style.fontFamily = family;
  span.style.fontWeight = weight;
  document.body.appendChild(span);
  const width = span.offsetWidth;
  span.remove();
  if (!(width > 0)) return undefined;

  const ratio = width / (sample.length * 100);
  charWidthRatios.set(key, ratio);
  return ratio;
}

/** The measurements cached by `measureCharWidthRatio`, cleared (for tests) */
export function clearCharWidthRatios(): void {
  charWidthRatios.clear();
}

/**
 * The font size (rem) of a compact number's value: as large as fits the row's fixed width on one
 * line, clamped to 0.9 - 1.5 rem (text that doesn't fit at 0.9 rem still wraps).
 *
 * The 4.1.0 size assumed every glyph is 0.6 em, and so fits rows whose real font is narrower
 * (Consolas, 0.55 em) but overflows where it is wider (DejaVu Sans Mono, 0.602 em), and the row
 * wrapped before its last digit. With the measured glyph width (`charWidthRatio`), the size is the
 * one at which the real glyphs fit the content box, but never larger than the 4.1.0 size: where the
 * font is narrower, the rows look as they did. Without a measurement, the 4.1.0 size.
 */
export function getFontSize(
  str: string,
  containerWidth: number,
  charWidthRatio: number | undefined = measureCharWidthRatio()
): number {
  if (str.length === 0) return 1.5; // Max size for empty string

  // The row's horizontal padding (8px on each side) and border (1px on each side)
  const padding = 16;
  const border = 2;
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);

  // The 4.1.0 size: availableWidth = str.length * fontSize(rem) * rootFontSize * 0.6
  let fontSize =
    (containerWidth - padding) / (str.length * rootFontSize * FALLBACK_CHAR_WIDTH_RATIO);

  if (charWidthRatio !== undefined && charWidthRatio > 0) {
    // The size at which the real glyphs fit the content box, with 1px to spare for rounding
    const contentWidth = containerWidth - padding - border - 1;
    fontSize = Math.min(fontSize, contentWidth / (str.length * rootFontSize * charWidthRatio));
  }

  return Math.max(0.9, Math.min(1.5, fontSize));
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
