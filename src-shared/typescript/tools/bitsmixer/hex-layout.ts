/**
 * The hex rows' layout in characters and pixels, which the Hex view, the Input's editor and the
 * nodes' estimated sizes share (features/hex/hex-render.ts draws them)
 */
export const PAD_X = 10;
export const SCROLLBAR_WIDTH = 10;

/**
 * The character width the node sizes are worked out with: `HEX_FONT`'s at 100 %,
 * Cascadia Mono 12 px, measured in Chrome Beta and WebView2 on Windows (Consolas, SF Mono and Menlo
 * are as wide or narrower)
 */
export const HEX_CHAR_WIDTH = 7.23;

/** Column positions in characters (the font is monospace): the hex column, the text column */
export interface HexLayout {
  hex: number;
  ascii: number;
  chars: number;
  rowBytes: number;
}

export function hexLayout(digits: number, rowBytes = 16): HexLayout {
  const hex = digits + 2;
  const ascii = hex + rowBytes * 3 + (rowBytes > 8 ? 1 : 0) + 1;
  return { hex, ascii, chars: ascii + rowBytes, rowBytes };
}

/** The width a layout needs, in CSS px */
export function hexWidth(l: HexLayout, cw: number): number {
  return PAD_X * 2 + l.chars * cw;
}
