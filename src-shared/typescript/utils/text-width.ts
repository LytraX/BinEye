/**
 * How wide a text is in the interface's font (Inter) where nothing can draw it: each character's
 * advance in hundredths of the font's size, from the space to `~`, as Chrome measures them
 */
// prettier-ignore
const ADVANCES = [
  28, 29, 47, 63, 64, 98, 64, 30, 36, 36, 50, 66, 29, 46, 29, 36, 63, 41, 61, 62, 65, 59, 62, 57,
  62, 62, 29, 30, 66, 66, 66, 51, 97, 69, 65, 73, 72, 60, 59, 75, 74, 27, 57, 67, 57, 90, 75, 76,
  64, 76, 64, 64, 65, 74, 69, 99, 68, 68, 63, 36, 36, 36, 47, 46, 32, 56, 61, 57, 61, 58, 37, 61,
  59, 24, 24, 55, 24, 88, 59, 60, 61, 61, 38, 53, 33, 59, 56, 82, 55, 56, 55, 43, 33, 43, 66,
];
/** A character the table hasn't: a Latin or Greek letter's, and one drawn in a square */
const OTHER = 63;
const SQUARE = 100;

/** The width of a text's line at a font size, in px */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    width += ADVANCES[code - 32] ?? (code < 0x1100 ? OTHER : SQUARE);
  }
  return (width * size) / 100;
}

/** The lines a text takes in a width: a word goes to the next line whole, unless it fills more */
export function wrappedLines(text: string, size: number, width: number): number {
  let lines = 1;
  let at = 0;
  for (const word of text.split(' ')) {
    const wide = textWidth(word, size);
    if (at > 0 && at + wide > width) {
      lines++;
      at = 0;
    }
    lines += Math.max(0, Math.ceil((at + wide) / width) - 1);
    at = ((at + wide) % width) + textWidth(' ', size);
  }
  return lines;
}
