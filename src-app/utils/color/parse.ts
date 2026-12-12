/** A colour's red, green and blue, 0-255 */
export type Rgb = readonly [r: number, g: number, b: number];

const HASH = 35;
const RGB = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*1(?:\.0*)?\s*)?\)$/i;

/** The hex digit at `i`, 0-15; -1 for anything else */
function digit(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c >= 48 && c <= 57) return c - 48;
  const letter = c | 32;
  return letter >= 97 && letter <= 102 ? letter - 87 : -1;
}

/**
 * An opaque colour's red, green and blue: `#rgb`, `#rrggbb` or `rgb()`; null for anything else (a
 * CSS variable, a name, a see-through colour). For code that draws: a canvas asks for each node of
 * each frame, so a hex colour is read digit by digit, with no pattern. What a user types goes
 * through `validateCssColor`, which takes every notation and says what's wrong.
 */
export function parseRgb(color: string): Rgb | null {
  const c = color.trim();
  if (c.charCodeAt(0) !== HASH) {
    const m = RGB.exec(c);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  if (c.length === 7) {
    const r = (digit(c, 1) << 4) | digit(c, 2);
    const g = (digit(c, 3) << 4) | digit(c, 4);
    const b = (digit(c, 5) << 4) | digit(c, 6);
    // A digit that isn't one is -1, and makes its whole channel negative
    return (r | g | b) < 0 ? null : [r, g, b];
  }
  if (c.length === 4) {
    const r = digit(c, 1);
    const g = digit(c, 2);
    const b = digit(c, 3);
    return (r | g | b) < 0 ? null : [r * 17, g * 17, b * 17];
  }
  return null;
}
