import { pixelAt, pixelNumbers, pixelRange, type PixelNumbers } from './image-pixel';
import { PIXEL_FORMATS, readImageTrailer, type ImageInfo, type PixelFormat } from './image-value';

/** Rows of 5 pixels and what fills them up, 3 of them */
const image = (
  format: PixelFormat,
  rowBytes: number,
  more: Partial<ImageInfo> = {}
): ImageInfo => ({
  width: 5,
  height: 3,
  format,
  alpha: false,
  bottomUp: false,
  clear: false,
  rowBytes,
  colours: 0,
  paletteAt: 0,
  leftOut: 0,
  ...more,
});

/** Pixel 3, 2: its place in rows of that many bytes, the bytes there, and the numbers they are */
const CASES: Record<PixelFormat, [row: number, at: number, bytes: string, PixelNumbers]> = {
  grey1: [1, 2, '10', { grey: 1 }],
  grey8: [8, 19, 'c8', { grey: 200 }],
  grey16: [12, 30, '3412', { grey: 0x1234 }],
  grey16be: [12, 30, '1234', { grey: 0x1234 }],
  index8: [5, 13, '01', { index: 1, colour: [4, 5, 6] }],
  rgb8: [16, 41, 'c86432', { colour: [200, 100, 50] }],
  bgr8: [16, 41, '3264c8', { colour: [200, 100, 50] }],
  rgb565: [12, 30, '5fbd', { colour: [23, 42, 31] }],
  rgb555: [12, 30, 'ff83', { colour: [0, 31, 31] }],
  rgba8: [20, 52, 'c86432ff', { colour: [200, 100, 50, 255] }],
  bgra8: [20, 52, '3264c880', { colour: [200, 100, 50, 128] }],
  rgba16: [40, 104, '0100ffff00800200', { colour: [1, 65535, 32768, 2] }],
};
const PALETTE = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]);
const hex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], byte => parseInt(byte, 16));

describe.each(PIXEL_FORMATS)('a pixel of %s', format => {
  const [rowBytes, offset, bytes, numbers] = CASES[format];
  const alpha = numbers.colour?.length === 4;
  const rows = image(format, rowBytes, { alpha });
  const length = bytes.length / 2;

  it('is at its offset', () => {
    expect(pixelRange(rows, { x: 3, y: 2 })).toEqual({ offset, length });
  });
  it('is the one its bytes hold', () => {
    const first = format === 'grey1' ? 0 : 3;
    for (let at = offset; at < offset + length; at++)
      expect(pixelAt(rows, at)).toEqual({ x: first, y: 2 });
  });
  it('says the numbers it stores', () => {
    expect(pixelNumbers(rows, 3, hex(bytes), PALETTE)).toEqual(numbers);
  });
});

it('counts rows from the last one stored where the bottom row is first', () => {
  const rows = image('bgr8', 16, { bottomUp: true });
  expect(pixelRange(rows, { x: 3, y: 2 })).toEqual({ offset: 9, length: 3 });
  expect(pixelRange(rows, { x: 0, y: 0 })).toEqual({ offset: 32, length: 3 });
  expect(pixelAt(rows, 11)).toEqual({ x: 3, y: 2 });
});

it('has no pixel for the bytes that fill up a row, nor for those after the last', () => {
  const rows = image('bgr8', 16);
  expect(pixelAt(rows, 14)).toEqual({ x: 4, y: 0 });
  expect(pixelAt(rows, 15)).toBeNull();
  expect(pixelAt(rows, 48)).toBeNull();
});

it('reads the bits of a byte from the left', () => {
  const bits = [...'10110001'].map((_, x) => pixelNumbers(image('grey1', 1), x, hex('b1')).grey);
  expect(bits.join('')).toBe('10110001');
  expect(pixelRange(image('grey1', 2, { width: 12 }), { x: 9, y: 1 }).offset).toBe(3);
});

it('leaves out a fourth channel that says nothing', () => {
  expect(pixelNumbers(image('bgra8', 20), 0, hex('0102037f'))).toEqual({ colour: [3, 2, 1] });
});

it('says the alpha of a palette with a colour that isn’t opaque, and no colour past its end', () => {
  const clear = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 0]);
  const rows = image('index8', 5);
  expect(pixelNumbers(rows, 0, hex('00'), clear)).toEqual({ index: 0, colour: [1, 2, 3, 255] });
  expect(pixelNumbers(rows, 0, hex('02'), clear)).toEqual({ index: 2 });
});

it('reads where the palette is from the trailer', () => {
  const trailer = new Uint8Array(64);
  trailer.set([0x42, 0x4d, 0x49, 0x31, 1, 0, 6, 0, 5, 0, 0, 0, 3, 0, 0, 0, 5]);
  trailer.set([15, 0, 0, 0, 0, 0, 0, 0, 2], 32);
  expect(readImageTrailer(trailer)).toMatchObject({ format: 'index8', colours: 2, paletteAt: 15 });
});
