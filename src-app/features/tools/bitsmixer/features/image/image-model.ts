/**
 * The Image view's model (UI.md, "The Image view"): what kind of image the bytes are, from their
 * signature alone; the size their header gives, so a picture too large to decode is refused before
 * the browser decodes it; the limits; the header's words; and the zoom (Fit, or a whole number of
 * screen pixels per image pixel).
 */
import { IMAGE_ZOOM_MAX, type ImageZoom } from '@shared/tools/bitsmixer/projection/sheet';

/** The most bytes the view reads: more are refused in words, never decoded */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
/** The most pixels a decoded picture may have (width × height) */
export const MAX_IMAGE_PIXELS = 100_000_000;
/** The bytes detection and the header sizes look at */
export const HEAD_BYTES = 64 * 1024;
/** The first bytes shown in hex when the value isn't an image */
export const SHOWN_HEAD = 16;

export type ImageType = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp' | 'ico' | 'svg';

export const IMAGE_MIME: Record<ImageType, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

/** The header's name of each type */
export const IMAGE_LABEL: Record<ImageType, string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  gif: 'GIF',
  webp: 'WebP',
  bmp: 'BMP',
  ico: 'ICO',
  svg: 'SVG',
};

function startsWith(b: Uint8Array, sig: readonly number[], at = 0): boolean {
  if (b.length < at + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig[i]) return false;
  return true;
}

function ascii(s: string): number[] {
  return [...s].map(c => c.charCodeAt(0));
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GIF87 = ascii('GIF87a');
const GIF89 = ascii('GIF89a');

/**
 * SVG: text whose first markup is `<svg`, or an XML declaration and then `<svg`. A byte-order
 * mark, white space, comments and a DOCTYPE may come before it (editors write them); anything
 * else first is not an SVG to this view
 */
function isSvg(b: Uint8Array): boolean {
  // Latin-1 keeps one character a byte: only ASCII markup is matched
  let s = '';
  const n = Math.min(b.length, 4096);
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[i]);
  let at = s.startsWith('\xEF\xBB\xBF') ? 3 : 0;
  const skipSpace = () => {
    while (at < s.length && ' \t\r\n'.includes(s[at])) at++;
  };
  skipSpace();
  if (s.startsWith('<?xml', at)) {
    const end = s.indexOf('?>', at);
    if (end < 0) return false;
    at = end + 2;
  }
  for (;;) {
    skipSpace();
    if (s.startsWith('<!--', at)) {
      const end = s.indexOf('-->', at + 4);
      if (end < 0) return false;
      at = end + 3;
    } else if (s.startsWith('<!DOCTYPE', at)) {
      const end = s.indexOf('>', at);
      if (end < 0) return false;
      at = end + 1;
    } else break;
  }
  if (!s.startsWith('<svg', at)) return false;
  const next = s[at + 4];
  return next === undefined || ' \t\r\n>/'.includes(next);
}

/** The image type the bytes' signature names, or null */
export function detectImageType(b: Uint8Array): ImageType | null {
  if (startsWith(b, PNG_SIG)) return 'png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, GIF87) || startsWith(b, GIF89)) return 'gif';
  if (startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)) return 'webp';
  if (startsWith(b, ascii('BM')) && b.length >= 26) return 'bmp';
  // An icon directory: reserved 0, type 1, at least one image
  if (startsWith(b, [0, 0, 1, 0]) && b.length >= 6 && (b[4] | (b[5] << 8)) > 0) return 'ico';
  if (isSvg(b)) return 'svg';
  return null;
}

export interface Dimensions {
  width: number;
  height: number;
}

const be32 = (b: Uint8Array, i: number) =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const le32 = (b: Uint8Array, i: number) =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** A JPEG's size from its first start-of-frame marker */
function jpegSize(b: Uint8Array): Dimensions | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    // Fill bytes, and markers with no length
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const length = (b[i + 2] << 8) | b[i + 3];
    // SOF0–SOF15, not DHT (C4), JPG (C8) or DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function webpSize(b: Uint8Array): Dimensions | null {
  if (b.length < 30) return null;
  const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (chunk === 'VP8X') return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  if (chunk === 'VP8L' && b[20] === 0x2f) {
    const bits = le32(b, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ' && startsWith(b, [0x9d, 0x01, 0x2a], 23))
    return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  return null;
}

/** An icon's largest image (the one the browser shows); 0 in its directory means 256 */
function icoSize(b: Uint8Array): Dimensions | null {
  const count = le16(b, 4);
  let best: Dimensions | null = null;
  for (let k = 0; k < count && 6 + 16 * (k + 1) <= b.length; k++) {
    const e = 6 + 16 * k;
    const d = { width: b[e] || 256, height: b[e + 1] || 256 };
    if (!best || d.width * d.height > best.width * best.height) best = d;
  }
  return best;
}

/**
 * The size the image's header gives, before any decoding: null when the header doesn't say (an SVG,
 * or bytes cut short), so the check waits for the decoded picture
 */
export function headerDimensions(type: ImageType, b: Uint8Array): Dimensions | null {
  switch (type) {
    case 'png':
      return b.length >= 24 ? { width: be32(b, 16), height: be32(b, 20) } : null;
    case 'gif':
      return b.length >= 10 ? { width: le16(b, 6), height: le16(b, 8) } : null;
    case 'bmp': {
      if (b.length < 26) return null;
      // A BITMAPCOREHEADER has 16-bit sizes; the others 32-bit, the height negative top-down
      if (le32(b, 14) === 12) return { width: le16(b, 18), height: le16(b, 20) };
      return { width: Math.abs(le32(b, 18) | 0), height: Math.abs(le32(b, 22) | 0) };
    }
    case 'jpeg':
      return jpegSize(b);
    case 'webp':
      return webpSize(b);
    case 'ico':
      return icoSize(b);
    case 'svg':
      return null;
  }
}

export type ImageLimit =
  | { kind: 'bytes'; size: number }
  | { kind: 'pixels'; width: number; height: number };

/** The limit the value is over, or null */
export function overLimit(size: number | null, dims: Dimensions | null): ImageLimit | null {
  if (size !== null && size > MAX_IMAGE_BYTES) return { kind: 'bytes', size };
  if (dims && dims.width * dims.height > MAX_IMAGE_PIXELS)
    return { kind: 'pixels', width: dims.width, height: dims.height };
  return null;
}

/** The header's line: `PNG · 296 × 296 · 1.2 KiB` */
export function imageHeader(
  type: ImageType,
  dims: Dimensions | null,
  size: string,
  number: (n: number) => string
): string {
  const parts = [IMAGE_LABEL[type]];
  if (dims) parts.push(`${number(dims.width)} × ${number(dims.height)}`);
  parts.push(size);
  return parts.join(' · ');
}

/** The scale Fit draws at: the whole picture in the view, up or down */
export function fitScale(image: Dimensions, view: Dimensions): number {
  if (image.width <= 0 || image.height <= 0 || view.width <= 0 || view.height <= 0) return 1;
  return Math.min(view.width / image.width, view.height / image.height);
}

/** Screen pixels (CSS px) per image pixel */
export function scaleOf(zoom: ImageZoom, fit: number): number {
  return zoom === 'fit' ? fit : zoom;
}

/** One step closer: from Fit, the next whole number above Fit's scale */
export function zoomIn(zoom: ImageZoom, fit: number): ImageZoom {
  const from = zoom === 'fit' ? Math.floor(fit) : zoom;
  return Math.min(IMAGE_ZOOM_MAX, Math.max(1, from + 1));
}

/** One step back: 1:1 goes back to Fit */
export function zoomOut(zoom: ImageZoom): ImageZoom {
  if (zoom === 'fit' || zoom <= 1) return 'fit';
  return zoom - 1;
}

/** Upscaled pictures keep their pixels square; downscaled ones are smoothed */
export function smoothed(scale: number): boolean {
  return scale < 1;
}

/**
 * Where the picture is drawn: centred when it's smaller than the view, else at the pan (clamped
 * so no gap opens past its edges). `pan` is the view's centre in image pixels
 */
export function placement(
  image: Dimensions,
  view: Dimensions,
  scale: number,
  pan: { x: number; y: number } | null
): { x: number; y: number; width: number; height: number; pan: { x: number; y: number } } {
  const w = image.width * scale;
  const h = image.height * scale;
  const centre = { x: image.width / 2, y: image.height / 2 };
  const p = pan ?? centre;
  const axis = (size: number, viewSize: number, at: number, mid: number) => {
    if (size <= viewSize) return { offset: (viewSize - size) / 2, at: mid };
    const half = viewSize / 2 / scale;
    const clamped = Math.min(Math.max(at, half), size / scale - half);
    return { offset: viewSize / 2 - clamped * scale, at: clamped };
  };
  const ax = axis(w, view.width, p.x, centre.x);
  const ay = axis(h, view.height, p.y, centre.y);
  return {
    x: Math.round(ax.offset),
    y: Math.round(ay.offset),
    width: w,
    height: h,
    pan: { x: ax.at, y: ay.at },
  };
}
