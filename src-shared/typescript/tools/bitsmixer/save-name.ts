/**
 * The name a value is saved under: an extension from the bytes' type (an image's own, `.json` for
 * UTF-8 that starts as JSON does, `.txt` for other valid UTF-8 without control bytes except tab, CR
 * and LF, else `.bin`), and a base name every file system takes. The app's Save the data as a file…
 * and the MCP server's results written into a folder both name files so
 */
import { detectImageType, type ImageType } from './image-model';

const IMAGE_EXT: Record<ImageType, string> = {
  png: '.png',
  svg: '.svg',
  jpeg: '.jpg',
  gif: '.gif',
  webp: '.webp',
  bmp: '.bmp',
  ico: '.ico',
};

/**
 * Whether the bytes are valid UTF-8; `cut` lets the last sequence end early (the bytes are a
 * value's first window, its next bytes not read)
 */
export function isUtf8(b: Uint8Array, cut: boolean): boolean {
  for (let i = 0; i < b.length; ) {
    const c = b[i];
    let n: number;
    let min: number;
    if (c < 0x80) {
      i++;
      continue;
    } else if (c >= 0xc2 && c <= 0xdf) {
      n = 1;
      min = 0x80;
    } else if (c >= 0xe0 && c <= 0xef) {
      n = 2;
      min = 0x800;
    } else if (c >= 0xf0 && c <= 0xf4) {
      n = 3;
      min = 0x10000;
    } else return false;
    if (i + n >= b.length) {
      // A sequence past the end: allowed only when the window is cut there
      if (!cut) return false;
      for (let k = 1; i + k < b.length; k++) if ((b[i + k] & 0xc0) !== 0x80) return false;
      return true;
    }
    let cp = c & (0x3f >> n);
    for (let k = 1; k <= n; k++) {
      const d = b[i + k];
      if ((d & 0xc0) !== 0x80) return false;
      cp = (cp << 6) | (d & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    i += n + 1;
  }
  return true;
}

/** JSON's start: after white space (and a byte-order mark), an object or an array */
function startsAsJson(b: Uint8Array): boolean {
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  return b[i] === 0x7b || b[i] === 0x5b;
}

/**
 * The extension for a value from its first bytes (`head`, the whole value when `whole`): a whole
 * value that starts as JSON must parse as JSON; a longer one is judged by its start
 */
export function extensionOf(head: Uint8Array, whole: boolean): string {
  const image = detectImageType(head);
  if (image) return IMAGE_EXT[image];
  if (head.length === 0) return '.bin';
  if (!isUtf8(head, !whole)) return '.bin';
  if (head.some(b => b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d)) return '.bin';
  if (startsAsJson(head)) {
    if (!whole) return '.json';
    try {
      JSON.parse(new TextDecoder().decode(head));
      return '.json';
    } catch {
      return '.txt';
    }
  }
  return '.txt';
}

/** Characters no file system takes in a name, and the controls */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]+/g;

/** A name a save dialog takes: unsafe characters as `-`, no dots or spaces at the ends */
export function safeBaseName(name: string): string {
  const s = name
    .replace(UNSAFE, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return s.slice(0, 120) || 'data';
}

/**
 * The suggested name: the monitor's name when it has one, else the node upstream's, with the
 * extension. A name that already ends in it isn't given it twice
 */
export function suggestedName(
  monitorName: string | null | undefined,
  upstreamName: string | null | undefined,
  extension: string
): string {
  const base = safeBaseName(monitorName?.trim() || upstreamName?.trim() || 'data');
  return base.toLowerCase().endsWith(extension) ? base : `${base}${extension}`;
}

const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i;

/** A portable folder entry name, checked again by the host that opens it. */
export function isSaveEntryName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 240 &&
    name === name.trim() &&
    name === name.replace(UNSAFE, '') &&
    name.length > 0 &&
    !name.endsWith('.') &&
    !DEVICE_NAME.test(name)
  );
}

export function listSaveName(
  own: string | undefined,
  upstream: string | undefined,
  extension: string,
  index: number,
  count: number
): { stem: string; name: string } {
  const suggested = suggestedName(own, upstream, extension);
  const base = safeBaseName(suggested.slice(0, -extension.length));
  const stem = DEVICE_NAME.test(base) ? `_${base}` : base;
  const number = String(index + 1).padStart(String(count).length, '0');
  return { stem, name: `${stem}-${number}${extension}` };
}
