/**
 * The image value's layout (the engine's bineye/image/pixels.h), read in the page through ordinary
 * windows: the pixels, row after row, a palette when it has one, then a 64-byte trailer:
 *
 *   0..3 "BMI1"   4..5 version (1)   6 pixel format   7 flags (1 the bottom row first, 2 opaque,
 *   4 no pixel shows)
 *   8..11 width   12..15 height   16..23 bytes a row   24..31 the first stored row's offset
 *   32..39 the palette's offset   40..43 its colours   48..55 bytes left out after the last row
 *
 * The page reads what the trailer says of the picture and its palette: the pixels it draws and says
 * the numbers of come from the hidden ops on the value (projection/hidden-ids.ts, `imageOpId`).
 */
import type { Dimensions } from './image-model';

export const IMAGE_TRAILER = 64;

/** The pixel formats, by the trailer's number (from 1) */
export const PIXEL_FORMATS = [
  'grey8',
  'grey16',
  'grey16be',
  'rgba8',
  'rgba16',
  'index8',
  'bgra8',
  'rgb8',
  'bgr8',
  'rgb565',
  'rgb555',
  'grey1',
] as const;
export type PixelFormat = (typeof PIXEL_FORMATS)[number];

export interface ImageInfo extends Dimensions {
  format: PixelFormat;
  /** The fourth channel says how opaque a pixel is */
  alpha: boolean;
  bottomUp: boolean;
  /** Every pixel's alpha is 0: said of the picture that image.view.fit makes, by no other op */
  clear: boolean;
  rowBytes: number;
  /** The palette's colours, 0 without one */
  colours: number;
  /** Where the palette is in the value */
  paletteAt: number;
  /** Bytes after the last row that the picture doesn't have */
  leftOut: number;
}

const HAS_ALPHA = new Set<PixelFormat>(['rgba8', 'rgba16', 'bgra8']);

/** A picture's facts from its last 64 bytes; null when it isn't an image this BinEye reads */
export function readImageTrailer(t: Uint8Array): ImageInfo | null {
  if (t.byteLength < IMAGE_TRAILER) return null;
  if (t[0] !== 0x42 || t[1] !== 0x4d || t[2] !== 0x49 || t[3] !== 0x31) return null;
  const v = new DataView(t.buffer, t.byteOffset, IMAGE_TRAILER);
  const format = PIXEL_FORMATS[t[6] - 1];
  if (v.getUint16(4, true) !== 1 || !format || t[7] > 7) return null;
  return {
    width: v.getUint32(8, true),
    height: v.getUint32(12, true),
    format,
    alpha: HAS_ALPHA.has(format) && (t[7] & 2) === 0,
    bottomUp: (t[7] & 1) !== 0,
    clear: (t[7] & 4) !== 0,
    rowBytes: Number(v.getBigUint64(16, true)),
    colours: v.getUint32(40, true),
    paletteAt: Number(v.getBigUint64(32, true)),
    leftOut: Number(v.getBigUint64(48, true)),
  };
}

/** The most pixels a side of the picture the Image view draws whole has (the op image.view.fit) */
export const FIT_SIDE = 2048;

/** A tile of image.view.tiles: its side in pixels and its bytes, as RGBA */
export const TILE_SIDE = 256;
export const TILE_BYTES = TILE_SIDE * TILE_SIDE * 4;

/** Where a tile's bytes are in image.view.tiles' value */
export function tileOffset(image: Dimensions, column: number, row: number): number {
  return (row * Math.ceil(image.width / TILE_SIDE) + column) * TILE_BYTES;
}
