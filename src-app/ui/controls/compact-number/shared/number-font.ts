import type { BitIntResolution } from '@shared/domain/blocks';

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

// eslint-disable-next-line no-restricted-properties -- measured in the page, the same in each window
const pageBody = (): HTMLElement | null => document.body;

/**
 * The advance width of one glyph of a monospace font, in em, measured once per font in the page's
 * document, whose fonts every window's are (a hidden span at 100px, laid out by the same CSS font
 * matching as the rows), and cached; `undefined` where nothing can be measured (jsdom: no layout, so a
 * width of 0).
 */
export function measureCharWidthRatio(
  family: string = COMPACT_NUMBER_FONT.family,
  weight: string = COMPACT_NUMBER_FONT.weight
): number | undefined {
  const key = `${weight} ${family}`;
  const cached = charWidthRatios.get(key);
  if (cached !== undefined) return cached;
  const body = typeof document === 'undefined' ? null : pageBody();
  if (!body) return undefined;

  const sample = '0123456789ABCDEF-.'.repeat(4);
  const span = document.createElement('span');
  span.textContent = sample;
  span.style.cssText =
    'position:absolute;left:-100000px;top:0;visibility:hidden;white-space:pre;' +
    'letter-spacing:normal;font-size:100px;line-height:normal;';
  span.style.fontFamily = family;
  span.style.fontWeight = weight;
  body.appendChild(span);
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
  // eslint-disable-next-line no-restricted-globals -- the page's root size is every window's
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
