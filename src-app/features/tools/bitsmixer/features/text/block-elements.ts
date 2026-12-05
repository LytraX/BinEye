/**
 * Unicode's block elements (U+2580–U+259F) as rectangles of their cell, the way terminals draw
 * them: a font's glyph is shorter than the view's line and narrower than its advance, so text art
 * of half blocks and quadrants (a QR code, a progress bar) would show a seam between lines and
 * characters. Drawn as the cell's own rectangles, snapped to whole pixels, neighbours meet. The
 * shades (░ ▒ ▓) stay glyphs: they're textures, not shapes.
 */

/** A rectangle in the cell's fractions: left, top, right, bottom */
export type CellRect = readonly [number, number, number, number];

const FULL: CellRect = [0, 0, 1, 1];

/** The quadrants' bits: upper left, upper right, lower left, lower right */
const UL = 1;
const UR = 2;
const LL = 4;
const LR = 8;
/** ▖ ▗ ▘ ▙ ▚ ▛ ▜ ▝ ▞ ▟ (U+2596 to U+259F) */
const QUADRANTS = [
  LL,
  LR,
  UL,
  UL | LL | LR,
  UL | LR,
  UL | UR | LL,
  UL | UR | LR,
  UR,
  UR | LL,
  UR | LL | LR,
];

function quadrants(bits: number): CellRect[] {
  const out: CellRect[] = [];
  if (bits & UL) out.push([0, 0, 0.5, 0.5]);
  if (bits & UR) out.push([0.5, 0, 1, 0.5]);
  if (bits & LL) out.push([0, 0.5, 0.5, 1]);
  if (bits & LR) out.push([0.5, 0.5, 1, 1]);
  return out;
}

/** The rectangles a block element fills, or null for any other text */
export function blockElementRects(text: string): CellRect[] | null {
  if (text.length !== 1) return null;
  const c = text.charCodeAt(0);
  if (c < 0x2580 || c > 0x259f) return null;
  // ▀ the upper half
  if (c === 0x2580) return [[0, 0, 1, 0.5]];
  // ▁ to ▇: the lower eighths, one to seven
  if (c <= 0x2587) return [[0, 1 - (c - 0x2580) / 8, 1, 1]];
  if (c === 0x2588) return [FULL];
  // ▉ to ▏: the left eighths, seven down to one
  if (c <= 0x258f) return [[0, 0, (8 - (c - 0x2588)) / 8, 1]];
  // ▐ the right half
  if (c === 0x2590) return [[0.5, 0, 1, 1]];
  // ░ ▒ ▓: glyphs
  if (c <= 0x2593) return null;
  // ▔ the upper eighth, ▕ the right eighth
  if (c === 0x2594) return [[0, 0, 1, 1 / 8]];
  if (c === 0x2595) return [[7 / 8, 0, 1, 1]];
  return quadrants(QUADRANTS[c - 0x2596]);
}

/**
 * Fills a block element's rectangles in a cell at (x, y), `width` × `height` CSS px, each edge
 * snapped to a device pixel (`scaleX` × `scaleY` device pixels to a CSS pixel), so a cell's right
 * edge is its neighbour's left and no edge falls between pixels to blur at 125 % or 150 %. False
 * when `text` isn't one
 */
export function fillBlockElement(
  ctx: Pick<CanvasRenderingContext2D, 'fillRect'>,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  scaleX = 1,
  scaleY = scaleX
): boolean {
  const rects = blockElementRects(text);
  if (!rects) return false;
  const snapX = (v: number) => Math.round(v * scaleX) / scaleX;
  const snapY = (v: number) => Math.round(v * scaleY) / scaleY;
  for (const [a, b, c, d] of rects) {
    const left = snapX(x + a * width);
    const top = snapY(y + b * height);
    const right = snapX(x + c * width);
    const bottom = snapY(y + d * height);
    if (right > left && bottom > top) ctx.fillRect(left, top, right - left, bottom - top);
  }
  return true;
}
