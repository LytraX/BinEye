/**
 * Save the data as a file… on a monitor (UI.md, "Saving a monitor's data"): the value wired into
 * the monitor, as bytes, into a file the user chooses, through the same save paths as an embedded
 * source's entry (links.ts, `saveBytesAs`). The value is read from the engine a window at a time
 * and each window written at its offset before the next is read, so it's never held whole.
 *
 * Its suggested name is the monitor's name, else the name of the node upstream, with an extension
 * from the bytes' type: an image's own, `.json` for UTF-8 that starts as JSON does, `.txt` for
 * other valid UTF-8 without control bytes except tab, CR and LF, else `.bin`.
 */
import { detectImageType, type ImageType } from '@/bitsmixer/features/image/image-model';

/** The bytes one window carries, read and written */
export const SAVE_CHUNK = 1024 * 1024;
/** The bytes the extension is chosen from: the whole value when it's no larger */
export const SNIFF_BYTES = 1024 * 1024;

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

/** Why Save the data as a file… is greyed, or null when it isn't */
export type SaveBlocked = 'noValue' | 'failed' | 'cancelled' | null;

export function saveBlocked(facts: {
  wired: boolean;
  missingInput: boolean;
  cancelled: boolean;
  failed: boolean;
}): SaveBlocked {
  if (!facts.wired || facts.missingInput) return 'noValue';
  if (facts.cancelled) return 'cancelled';
  if (facts.failed) return 'failed';
  return null;
}

/** A save the user stopped (its notice's Cancel) */
export class SaveCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SaveCancelled';
  }
}

/** The value being saved changed (an edit upstream) after its first bytes were written */
export class SaveValueChanged extends Error {
  constructor() {
    super('the value changed while it was being saved');
    this.name = 'SaveValueChanged';
  }
}

/** A window of the value: shorter than asked at its end */
export type ReadWindow = (offset: number, length: number) => Promise<Uint8Array>;
/** Bytes written at an offset; `last` ends the file (it's flushed) */
export type WriteAt = (at: number, bytes: Uint8Array, last: boolean) => Promise<void>;

/**
 * Copies the value a window at a time: each window is written before the next is read, and the
 * last write (empty, at the end) ends the file. A value whose size is known stops at it; one whose
 * size isn't, at its first short window. `first` is a window already read (the one the name came
 * from), written first and not read again. The bytes written
 */
export async function copyInChunks(
  read: ReadWindow,
  write: WriteAt,
  size: number | null,
  first: Uint8Array | null = null,
  chunk = SAVE_CHUNK,
  cancelled: () => boolean = () => false
): Promise<number> {
  let at = 0;
  let pending = first;
  for (;;) {
    if (cancelled()) throw new SaveCancelled();
    const want = size === null ? chunk : Math.min(chunk, size - at);
    if (want <= 0) break;
    // The first window was read `chunk` long, so it stands for a read of `want`
    const bytes = pending ? pending.subarray(0, want) : await read(at, want);
    pending = null;
    if (bytes.length > 0) await write(at, bytes, false);
    at += bytes.length;
    if (bytes.length < want) break;
  }
  await write(at, new Uint8Array(0), true);
  return at;
}
