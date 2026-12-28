/**
 * The Image view's model (UI.md, "The Image view"): what kind of image the bytes are, from their
 * signature alone; the size their header gives, so a picture too large to decode is refused before
 * the browser decodes it; the limits; the header's words; and the zoom (Fit, or a whole number of
 * screen pixels per image pixel).
 */
import type { Point } from '@shared/domain/geometry';
import {
  FILE_ZOOM_MAX,
  PIXEL_ZOOM_MAX,
  type ImageZoom,
} from '@shared/tools/bitsmixer/projection/sheet';

/** The most bytes the view reads: more are refused in words, never decoded */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
/** The most pixels a decoded picture may have (width × height) */
export const MAX_IMAGE_PIXELS = 100_000_000;
/** The bytes detection and the header sizes look at */
export const HEAD_BYTES = 64 * 1024;
/** The first bytes shown in hex when the value isn't an image */
export const SHOWN_HEAD = 16;

export type ImageType = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp' | 'ico' | 'svg';

/** The bytes one request reads */
export const IMAGE_CHUNK = 1024 * 1024;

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

const be32 = (b: Uint8Array, i: number) =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const le32 = (b: Uint8Array, i: number) =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** The bytes as Latin-1 text, one character a byte: only ASCII markup is matched in it */
function latin1(b: Uint8Array, most: number): string {
  let s = '';
  const n = Math.min(b.length, most);
  for (let i = 0; i < n; i += 8192)
    s += String.fromCharCode(...b.subarray(i, Math.min(n, i + 8192)));
  return s;
}

/**
 * Where an SVG's root `<svg` starts in its text, or -1. Before it may come a byte-order mark,
 * white space, an XML declaration and other processing instructions (`<?xml-stylesheet …?>`),
 * comments and a DOCTYPE, with an internal subset too (`<!DOCTYPE svg … [ <!ENTITY …> ]>`, as
 * Illustrator writes); anything else first is not an SVG to this view
 */
function svgRootAt(s: string): number {
  let at = s.startsWith('\xEF\xBB\xBF') ? 3 : 0;
  const skipSpace = () => {
    while (at < s.length && ' \t\r\n'.includes(s[at])) at++;
  };
  for (;;) {
    skipSpace();
    if (s.startsWith('<?', at)) {
      const end = s.indexOf('?>', at + 2);
      if (end < 0) return -1;
      at = end + 2;
    } else if (s.startsWith('<!--', at)) {
      const end = s.indexOf('-->', at + 4);
      if (end < 0) return -1;
      at = end + 3;
    } else if (s.startsWith('<!DOCTYPE', at)) {
      // An internal subset ([ … ]) may hold '>' in its declarations: its end is the ']' then '>'
      const close = s.indexOf('>', at);
      const open = s.indexOf('[', at);
      if (close < 0) return -1;
      if (open >= 0 && open < close) {
        const subsetEnd = s.indexOf(']', open + 1);
        if (subsetEnd < 0) return -1;
        const end = s.indexOf('>', subsetEnd + 1);
        if (end < 0) return -1;
        at = end + 1;
      } else at = close + 1;
    } else break;
  }
  if (!s.startsWith('<svg', at)) return -1;
  const next = s[at + 4];
  return next === undefined || ' \t\r\n>/'.includes(next) ? at : -1;
}

function isSvg(b: Uint8Array): boolean {
  return svgRootAt(latin1(b, HEAD_BYTES)) >= 0;
}

/**
 * The DIB header sizes a BMP has: CORE (OS/2 1), OS/2 2's short form (16) and full one (64), INFO,
 * the V2 and V3 INFO forms, V4 and V5
 */
const BMP_HEADERS = new Set([12, 16, 40, 52, 56, 64, 108, 124]);

/**
 * A BMP: "BM", a known DIB header size at offset 14, and a file size field of 0 (allowed for an
 * uncompressed bitmap) or no smaller than its headers. Text that happens to start "BM" ("BMW 320i
 * …") is none of these
 */
function isBmp(b: Uint8Array): boolean {
  if (!startsWith(b, ascii('BM')) || b.length < 26) return false;
  const header = le32(b, 14);
  const fileSize = le32(b, 2);
  return BMP_HEADERS.has(header) && (fileSize === 0 || fileSize >= 14 + header);
}

/**
 * An icon directory: reserved 0, type 1, a count of 1 to 255, and its first entry inside the
 * value with a size other than 0 and its data after the directory
 */
function isIco(b: Uint8Array): boolean {
  if (!startsWith(b, [0, 0, 1, 0]) || b.length < 22) return false;
  const count = le16(b, 4);
  if (count < 1 || count > 255) return false;
  return le32(b, 14) > 0 && le32(b, 18) >= 6 + 16 * count;
}

/** The image type the bytes' signature names, or null */
export function detectImageType(b: Uint8Array): ImageType | null {
  if (startsWith(b, PNG_SIG)) return 'png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, GIF87) || startsWith(b, GIF89)) return 'gif';
  if (startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)) return 'webp';
  if (isBmp(b)) return 'bmp';
  if (isIco(b)) return 'ico';
  if (isSvg(b)) return 'svg';
  return null;
}

export interface Dimensions {
  width: number;
  height: number;
  /**
   * An SVG's size from its viewBox alone (no width or height of its own): not held to the pixel
   * limit, as a map's or a drawing's coordinates can be large; drawn no larger than the limit
   */
  boxOnly?: boolean;
}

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

/** CSS's absolute units in px, at 96 px per inch */
const SVG_UNITS: Record<string, number> = {
  '': 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};

/**
 * A length of the root's width or height in px: a number with an absolute unit or none; 'relative'
 * for a unit the text alone can't size (em, ex, %, ...); null when it's missing or not a length
 */
function svgLength(v: string | undefined): number | 'relative' | null {
  if (v === undefined) return null;
  const m = v.trim().match(/^(\d+(?:\.\d+)?|\.\d+)([A-Za-z%]*)$/);
  if (!m) return null;
  const unit = SVG_UNITS[m[2].toLowerCase()];
  if (unit === undefined) return 'relative';
  const n = Number(m[1]) * unit;
  return n > 0 ? n : null;
}

/**
 * An SVG's size from its root element's text: its width and height (absolute units converted at
 * 96 px per inch), or what its `viewBox` gives for those missing (the other one scaled by the box's
 * aspect, or both from the box). A relative width or height (em, ex, %, as exports' "100%") sizes
 * nothing on its own: with a viewBox the picture is the box's size, as one sized by its box alone;
 * without one the text can't say (null), so the decoded picture's own size stands
 */
export function svgDimensions(b: Uint8Array): Dimensions | null {
  const s = latin1(b, HEAD_BYTES);
  const at = svgRootAt(s);
  if (at < 0) return null;
  const end = s.indexOf('>', at);
  if (end < 0) return null;
  const attrs: Record<string, string> = {};
  for (const m of s
    .slice(at + 4, end)
    .matchAll(/([A-Za-z_:][-\w.:]*)\s*=\s*("([^"]*)"|'([^']*)')/g))
    attrs[m[1]] = m[3] ?? m[4];
  const width = svgLength(attrs.width);
  const height = svgLength(attrs.height);
  const relative = width === 'relative' || height === 'relative';
  const box = attrs.viewBox
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const vb =
    box && box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
      ? { width: box[2], height: box[3] }
      : null;
  const round = (n: number) => Math.max(1, Math.round(n));
  if (relative)
    return vb ? { width: round(vb.width), height: round(vb.height), boxOnly: true } : null;
  if (width && height) return { width: round(width), height: round(height) };
  if (!vb) return null;
  if (width) return { width: round(width), height: round((width * vb.height) / vb.width) };
  if (height) return { width: round((height * vb.width) / vb.height), height: round(height) };
  return { width: round(vb.width), height: round(vb.height), boxOnly: true };
}

/**
 * The size the image's header gives, before any decoding: null when the header doesn't say (an SVG
 * sized in percentages, or bytes cut short), so the check waits for the decoded picture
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
      return svgDimensions(b);
  }
}

export type ImageLimit =
  | { kind: 'bytes'; size: number }
  | { kind: 'pixels'; width: number; height: number };

/** The limit the value is over, or null */
export function overLimit(size: number | null, dims: Dimensions | null): ImageLimit | null {
  if (size !== null && size > MAX_IMAGE_BYTES) return { kind: 'bytes', size };
  if (dims && !dims.boxOnly && dims.width * dims.height > MAX_IMAGE_PIXELS)
    return { kind: 'pixels', width: dims.width, height: dims.height };
  return null;
}

/**
 * The size an SVG sized by its viewBox alone is drawn at: its own, or scaled down (its aspect kept)
 * to the pixel limit
 */
export function drawnSize(dims: Dimensions): Dimensions {
  const pixels = dims.width * dims.height;
  if (!dims.boxOnly || pixels <= MAX_IMAGE_PIXELS) return dims;
  const k = Math.sqrt(MAX_IMAGE_PIXELS / pixels);
  return {
    width: Math.max(1, Math.floor(dims.width * k)),
    height: Math.max(1, Math.floor(dims.height * k)),
  };
}

/** The header's line: `PNG · 296 × 296 · 1.2 KiB` */
export function imageHeader(
  type: ImageType,
  dims: Dimensions | null,
  size: string,
  number: (n: number) => string,
  /** Its words for a picture drawn smaller than its own size ("drawn at 10,000 × 10,000") */
  drawnAt: ((d: Dimensions) => string) | null = null,
  own: Dimensions | null = null
): string {
  const parts = [IMAGE_LABEL[type]];
  const shown = own ?? dims;
  if (shown) parts.push(`${number(shown.width)} × ${number(shown.height)}`);
  if (own && dims && drawnAt && (own.width !== dims.width || own.height !== dims.height))
    parts.push(drawnAt(dims));
  parts.push(size);
  return parts.join(' · ');
}

/**
 * The scale Fit draws at: the whole picture in the view. Enlarged, a whole number of screen
 * pixels per image pixel (the largest that fits, at least 1), so every pixel (a QR's module) is
 * as wide as the next; shrunk, the fraction that fits, smoothed
 */
export function fitScale(image: Dimensions, view: Dimensions): number {
  if (image.width <= 0 || image.height <= 0 || view.width <= 0 || view.height <= 0) return 1;
  const fit = Math.min(view.width / image.width, view.height / image.height);
  return fit >= 1 ? Math.floor(fit) : fit;
}

/** Screen pixels (CSS px) per image pixel */
export function scaleOf(zoom: ImageZoom, fit: number): number {
  return zoom === 'fit' ? fit : zoom;
}

/** The scales that Zoom in and Zoom out go through: by one, then by about a fifth */
export const FILE_ZOOMS: readonly number[] = Array.from({ length: FILE_ZOOM_MAX }, (_, i) => i + 1);
export const PIXEL_ZOOMS: readonly number[] = [
  ...FILE_ZOOMS,
  20,
  24,
  28,
  32,
  40,
  48,
  56,
  PIXEL_ZOOM_MAX,
];

/** One step closer: from Fit, the next one above Fit's scale */
export function zoomIn(zoom: ImageZoom, fit: number, steps = FILE_ZOOMS): ImageZoom {
  const from = scaleOf(zoom, fit);
  return steps.find(step => step > from) ?? steps[steps.length - 1];
}

/** One step back: 1:1 goes back to Fit */
export function zoomOut(zoom: ImageZoom, steps = FILE_ZOOMS): ImageZoom {
  return (zoom !== 'fit' && steps.filter(step => step < zoom).at(-1)) || 'fit';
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

/**
 * The pan that has a pixel in sight, `pan` itself when it is: a pixel just past an edge moves the
 * picture as far as it takes, one further away comes to the middle
 */
export function panShowing(
  image: Dimensions,
  view: Dimensions,
  scale: number,
  pan: Point,
  pixel: Point
): Point {
  const place = placement(image, view, scale, pan);
  const axis = (at: number, shown: number, now: number, wanted: number) => {
    const before = -at / scale - wanted;
    const after = wanted + 1 - (shown - at) / scale;
    const out = Math.max(before, after);
    if (out <= 0) return now;
    if (out > 1.5) return wanted + 0.5;
    return now + (before > 0 ? -before : after);
  };
  return {
    x: axis(place.x, view.width, place.pan.x, pixel.x),
    y: axis(place.y, view.height, place.pan.y, pixel.y),
  };
}
