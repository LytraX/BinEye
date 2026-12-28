/**
 * One pixel of an `image` value: the bytes that hold it, the pixel a byte holds, and the numbers
 * those bytes store. The offsets are in the value's rows as they are stored, which is what a Hex
 * view of it shows (the op Pixels to bytes); after Make image they are also those in its input.
 */
import type { Point } from '@shared/domain/geometry';
import type { ImageInfo, PixelFormat } from './image-value';

interface Layout {
  bits: number;
  /** The digits its largest number has */
  digits: number;
}

const LAYOUT: Record<PixelFormat, Layout> = {
  grey8: { bits: 8, digits: 3 },
  grey16: { bits: 16, digits: 5 },
  grey16be: { bits: 16, digits: 5 },
  rgba8: { bits: 32, digits: 3 },
  rgba16: { bits: 64, digits: 5 },
  index8: { bits: 8, digits: 3 },
  bgra8: { bits: 32, digits: 3 },
  rgb8: { bits: 24, digits: 3 },
  bgr8: { bits: 24, digits: 3 },
  rgb565: { bits: 16, digits: 2 },
  rgb555: { bits: 16, digits: 2 },
  grey1: { bits: 1, digits: 1 },
};

/** The digits that the largest number of a pixel format has */
export const pixelDigits = (format: PixelFormat): number => LAYOUT[format].digits;

/** The bytes a palette's colour takes: R, G, B, A */
export const COLOUR_BYTES = 4;

type Rows = Pick<ImageInfo, 'width' | 'height' | 'format' | 'bottomUp' | 'rowBytes'>;

export const hasPixel = ({ width, height }: Pick<Rows, 'width' | 'height'>, { x, y }: Point) =>
  x >= 0 && y >= 0 && x < width && y < height;

/** The bytes that hold a pixel: of one smaller than a byte, the byte it shares */
export function pixelRange(image: Rows, { x, y }: Point): { offset: number; length: number } {
  const { bits } = LAYOUT[image.format];
  const row = image.bottomUp ? image.height - 1 - y : y;
  return {
    offset: row * image.rowBytes + Math.floor((x * bits) / 8),
    length: Math.max(1, bits / 8),
  };
}

/** The pixel that a byte holds, the leftmost of several; null for a byte that fills up a row */
export function pixelAt(image: Rows, offset: number): Point | null {
  const row = Math.floor(offset / image.rowBytes);
  const at = offset - row * image.rowBytes;
  const pixel = {
    x: Math.floor((at * 8) / LAYOUT[image.format].bits),
    y: image.bottomUp ? image.height - 1 - row : row,
  };
  return hasPixel(image, pixel) ? pixel : null;
}

export interface PixelNumbers {
  /** The colour's place in the palette */
  index?: number;
  grey?: number;
  /** Red, green, blue, and alpha where the picture has it; none for an index past the palette */
  colour?: number[];
}

/** Whether a colour of the palette isn't opaque */
const seeThrough = (palette: Uint8Array) =>
  palette.some((value, at) => at % 4 === 3 && value < 255);

/**
 * The numbers a pixel stores, as they are: 5 and 6 bits of a colour aren't widened to 8. `bytes`:
 * those `pixelRange` gives; `palette`: its colours, as the value holds them
 */
export function pixelNumbers(
  { format, alpha }: Pick<ImageInfo, 'format' | 'alpha'>,
  x: number,
  bytes: Uint8Array,
  palette?: Uint8Array
): PixelNumbers {
  const [a, b, c, d] = bytes;
  const words = () => a | (b << 8);
  const withAlpha = (...colour: number[]) => ({ colour: alpha ? colour : colour.slice(0, 3) });
  switch (format) {
    case 'grey1':
      return { grey: (a >> (7 - (x % 8))) & 1 };
    case 'grey8':
      return { grey: a };
    case 'grey16':
      return { grey: words() };
    case 'grey16be':
      return { grey: (a << 8) | b };
    case 'rgb8':
      return { colour: [a, b, c] };
    case 'bgr8':
      return { colour: [c, b, a] };
    case 'rgba8':
      return withAlpha(a, b, c, d);
    case 'bgra8':
      return withAlpha(c, b, a, d);
    case 'rgba16':
      return withAlpha(...[0, 2, 4, 6].map(at => bytes[at] | (bytes[at + 1] << 8)));
    case 'rgb565':
      return { colour: [words() >> 11, (words() >> 5) & 63, words() & 31] };
    case 'rgb555':
      return { colour: [(words() >> 10) & 31, (words() >> 5) & 31, words() & 31] };
    case 'index8': {
      const colour = palette?.subarray(a * COLOUR_BYTES, (a + 1) * COLOUR_BYTES);
      if (!palette || colour?.length !== COLOUR_BYTES) return { index: a };
      return { index: a, colour: [...colour.subarray(0, seeThrough(palette) ? 4 : 3)] };
    }
  }
}
