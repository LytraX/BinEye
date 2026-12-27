/**
 * Text encodings at BitsMixer's edges (bitsmixer-nodes.md 1.1): what bytes a text is in, and back.
 * The Input node's Text mode, the text monitor and the encoding control use them; the engine's
 * Decode text and Encode text ops have the same table (both are generated from the standards' data
 * files: gen-tables.ts, tables.gen.ts), and both run the same vectors (src-shared/encodings/
 * vectors.json), so the page and the engine can't read a byte differently.
 *
 * - **Decode** never fails: it gives the text it can read, and the byte ranges that aren't valid in
 *   the encoding, as segments in order (`bad` segments hold their bytes, side-by-side units joined),
 *   so a view marks them. `units` are WHATWG's error units, one U+FFFD each in the engine's output.
 * - **Encode** gives the bytes, or the characters the encoding can't hold.
 * - **Window edges** (the text monitor): `carryBytes` says how many bytes at a window's start
 *   belong to the character the window before it started, so each window decodes on its own. The
 *   CJK encodings can't tell that from a few bytes (a trail byte is also a lead, and ISO-2022-JP
 *   has a state): their window decodes after a context (`contextStart`), `decodeRange`.
 * - **The CJK encodings** are a chunk of their own (cjk.ts and its tables): their rows
 *   are in the table, but decoding or encoding with one needs `loadEncoding` first (the page's
 *   first load doesn't carry their tables). Before that, `ready` is false and decode and encode
 *   throw.
 *
 * Plain TypeScript: no app imports, so the app, the hosts and the tests share it.
 */
import type { EncodingTableRow } from './table-types';
import { ENCODING_TABLE } from './tables.gen';

export type EncodingId = 'utf-8' | 'utf-16le' | 'utf-16be' | 'iso-8859-1' | (string & {});
export type EncodingGroup = EncodingTableRow['group'];
export type EncodingKind = EncodingTableRow['kind'];
export type CjkKind =
  | 'shift_jis'
  | 'euc-jp'
  | 'iso-2022-jp'
  | 'gbk'
  | 'gb18030'
  | 'big5'
  | 'euc-kr';

const CJK_KINDS: ReadonlySet<string> = new Set<CjkKind>([
  'shift_jis',
  'euc-jp',
  'iso-2022-jp',
  'gbk',
  'gb18030',
  'big5',
  'euc-kr',
]);

export function isCjkKind(kind: string): kind is CjkKind {
  return CJK_KINDS.has(kind);
}

/** A stretch of decoded bytes: text, or bytes that aren't valid in the encoding */
export type DecodedSegment =
  | {
      kind: 'text';
      text: string;
      start: number;
      end: number;
      /**
       * Each code point's bytes, where its width isn't the UTF one (the CJK encodings): [starts[i],
       * ends[i]) for the text's i-th code point
       */
      starts?: number[];
      ends?: number[];
    }
  | { kind: 'bad'; bytes: Uint8Array; start: number; end: number };

export interface Decoded {
  /** The text read, with U+FFFD for each bad stretch */
  text: string;
  segments: DecodedSegment[];
  /** How many bytes aren't valid */
  badBytes: number;
  /** WHATWG's error units: [start, end) byte ranges, one U+FFFD each in the engine's output */
  units: [number, number][];
}

export type Encoded =
  | { ok: true; bytes: Uint8Array }
  /** Characters the encoding can't hold: their indexes in the string (UTF-16 code units) */
  | { ok: false; unencodable: { index: number; char: string }[] };

export interface TextEncoding {
  id: EncodingId;
  /** Its name in menus: `UTF-8`, `UTF-16 LE`, `Latin-1 (ISO-8859-1)` */
  name: string;
  /** Its name on a chip: `UTF-8`, `UTF-16LE`, `LATIN-1` */
  short: string;
  group: EncodingGroup;
  kind: EncodingKind;
  /** The byte a newline is in this encoding starts with, and its width (UTF-16: 2, UTF-32: 4) */
  unit: 1 | 2 | 4;
  /** Its WHATWG labels (the picker's search) */
  labels: readonly string[];
  /** Its codec is here: false for a CJK encoding until `loadEncoding` (decode and encode throw) */
  readonly ready: boolean;
  decode(bytes: Uint8Array): Decoded;
  encode(text: string): Encoded;
  /**
   * The CJK encodings: where in the bytes before a window a decoder starts afresh (after the last
   * byte below 0x30, which no CJK decoder takes as part of a character; ISO-2022-JP: its last
   * escape sequence), and the window decoded after them (`decodeCjkRange`, cjk.ts)
   */
  contextStart?(prev: Uint8Array): number;
  decodeRange?(
    bytes: Uint8Array,
    from: number,
    to: number
  ): { decoded: Decoded; skip: number; end: number };
}

/** Builds the segments as a decoder finds text and bad bytes */
class SegmentWriter {
  readonly segments: DecodedSegment[] = [];
  readonly units: [number, number][] = [];
  private parts: string[] = [];
  private codes: number[] = [];
  private textStart = -1;
  badBytes = 0;
  private all: string[] = [];

  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  /** A run of text at [start, end) */
  text(s: string, start: number): void {
    if (this.textStart < 0) this.textStart = start;
    this.flushCodes();
    this.parts.push(s);
  }

  /** One code point at `start` */
  code(cp: number, start: number): void {
    if (this.textStart < 0) this.textStart = start;
    if (cp > 0xffff) {
      cp -= 0x10000;
      this.codes.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      this.codes.push(cp);
    }
    if (this.codes.length >= 4096) this.flushCodes();
  }

  bad(start: number, end: number): void {
    this.flushText(start);
    this.units.push([start, end]);
    const prev = this.segments[this.segments.length - 1];
    if (prev && prev.kind === 'bad' && prev.end === start) {
      this.segments[this.segments.length - 1] = {
        kind: 'bad',
        bytes: this.bytes.slice(prev.start, end),
        start: prev.start,
        end,
      };
    } else {
      this.segments.push({ kind: 'bad', bytes: this.bytes.slice(start, end), start, end });
      this.all.push('�');
    }
    this.badBytes += end - start;
  }

  private flushCodes(): void {
    if (!this.codes.length) return;
    let s = '';
    for (let i = 0; i < this.codes.length; i += 8192) {
      s += String.fromCharCode(...this.codes.slice(i, i + 8192));
    }
    this.parts.push(s);
    this.codes = [];
  }

  private flushText(end: number): void {
    this.flushCodes();
    if (this.textStart < 0) return;
    const text = this.parts.join('');
    this.parts = [];
    this.segments.push({ kind: 'text', text, start: this.textStart, end });
    this.all.push(text);
    this.textStart = -1;
  }

  done(): Decoded {
    this.flushText(this.bytes.length);
    return {
      text: this.all.join(''),
      segments: this.segments,
      badBytes: this.badBytes,
      units: this.units,
    };
  }
}

// ---- UTF-8 (WHATWG's decoder: maximal subparts) --------------------------------------------------

/**
 * The length of the UTF-8 unit at i: [n, true] for a character of n bytes, [n, false] for an error
 * unit of n bytes (WHATWG: the bytes before the first one out of bounds, or what's left)
 */
function utf8Unit(b: Uint8Array, i: number): [number, boolean] {
  const c = b[i];
  if (c < 0x80) return [1, true];
  let needed: number;
  let lower = 0x80;
  let upper = 0xbf;
  if (c >= 0xc2 && c <= 0xdf) needed = 1;
  else if (c >= 0xe0 && c <= 0xef) {
    needed = 2;
    if (c === 0xe0) lower = 0xa0;
    if (c === 0xed) upper = 0x9f;
  } else if (c >= 0xf0 && c <= 0xf4) {
    needed = 3;
    if (c === 0xf0) lower = 0x90;
    if (c === 0xf4) upper = 0x8f;
  } else return [1, false];
  for (let k = 1; k <= needed; k++) {
    const d = i + k < b.length ? b[i + k] : -1;
    if (d < lower || d > upper) return [k, false];
    lower = 0x80;
    upper = 0xbf;
  }
  return [needed + 1, true];
}

const utf8Decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function decodeUtf8(bytes: Uint8Array): Decoded {
  const w = new SegmentWriter(bytes);
  let i = 0;
  let runStart = 0;
  // Valid runs are decoded in one call; an error unit ends a run
  const flushRun = (end: number) => {
    if (end > runStart) w.text(utf8Decoder.decode(bytes.subarray(runStart, end)), runStart);
  };
  while (i < bytes.length) {
    const [n, ok] = utf8Unit(bytes, i);
    if (!ok) {
      flushRun(i);
      w.bad(i, i + n);
      i += n;
      runStart = i;
    } else {
      i += n;
    }
  }
  flushRun(bytes.length);
  return w.done();
}

function loneSurrogates(text: string): { index: number; char: string }[] {
  const out: { index: number; char: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        i++;
        continue;
      }
      out.push({ index: i, char: text[i] });
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out.push({ index: i, char: text[i] });
    }
  }
  return out;
}

// ---- UTF-16 (WHATWG's shared UTF-16 decoder) ---------------------------------------------------

function decodeUtf16(bytes: Uint8Array, le: boolean): Decoded {
  const w = new SegmentWriter(bytes);
  const unit = (i: number) =>
    le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
  let i = 0;
  while (i + 1 < bytes.length) {
    const u = unit(i);
    if (u >= 0xd800 && u <= 0xdbff) {
      if (i + 3 < bytes.length) {
        const v = unit(i + 2);
        if (v >= 0xdc00 && v <= 0xdfff) {
          w.code(0x10000 + ((u - 0xd800) << 10) + (v - 0xdc00), i);
          i += 4;
          continue;
        }
        w.bad(i, i + 2);
        i += 2;
        continue;
      }
      // A high surrogate with no unit after it: one unit with what's left (an odd byte too)
      w.bad(i, bytes.length);
      i = bytes.length;
      break;
    }
    if (u >= 0xdc00 && u <= 0xdfff) w.bad(i, i + 2);
    else w.code(u, i);
    i += 2;
  }
  // An odd last byte is half a code unit
  if (i < bytes.length) w.bad(i, bytes.length);
  return w.done();
}

// ---- UTF-32 (as Python reads it: past U+10FFFF and surrogates are errors) ----------------------

function decodeUtf32(bytes: Uint8Array, le: boolean): Decoded {
  const w = new SegmentWriter(bytes);
  let i = 0;
  for (; i + 3 < bytes.length; i += 4) {
    const v = le
      ? (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0
      : ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    if (v > 0x10ffff || (v >= 0xd800 && v <= 0xdfff)) w.bad(i, i + 4);
    else w.code(v, i);
  }
  if (i < bytes.length) w.bad(i, bytes.length);
  return w.done();
}

function encodeUtf16or32(text: string, width: 2 | 4, le: boolean): Encoded {
  const unencodable = loneSurrogates(text);
  if (unencodable.length) return { ok: false, unencodable };
  if (width === 2) {
    const out = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      out[i * 2 + (le ? 0 : 1)] = c & 0xff;
      out[i * 2 + (le ? 1 : 0)] = c >> 8;
    }
    return { ok: true, bytes: out };
  }
  const cps = Array.from(text, ch => ch.codePointAt(0) ?? 0);
  const out = new Uint8Array(cps.length * 4);
  const view = new DataView(out.buffer);
  cps.forEach((cp, i) => view.setUint32(i * 4, cp, le));
  return { ok: true, bytes: out };
}

// ---- single-byte code pages ---------------------------------------------------------------------

/** A table's upper half as code points (the generated table holds them as hex) */
function upperOf(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < 128; i++) out.push(parseInt(hex.slice(i * 4, i * 4 + 4), 16));
  return out;
}

/**
 * A single-byte encoding: bytes 0x00 to 0x7F are ASCII, and `upper[b - 0x80]` is byte b's code
 * point above that (0xFFFD where the code page has none: such a byte is bad). `null` for `upper`
 * means the bytes are their own code points (Latin-1).
 */
export function singleByte(
  id: EncodingId,
  name: string,
  short: string,
  upper: readonly number[] | null,
  group: EncodingGroup = 'iso-8859',
  labels: readonly string[] = []
): TextEncoding {
  // The first byte wins where two bytes map to one code point (WHATWG's index pointer)
  const back = new Map<number, number>();
  if (upper) upper.forEach((cp, i) => cp !== 0xfffd && !back.has(cp) && back.set(cp, 0x80 + i));
  const chars: string[] = [];
  for (let b = 0; b < 256; b++) {
    const cp = b < 0x80 || !upper ? b : upper[b - 0x80];
    chars.push(cp === 0xfffd ? '' : String.fromCharCode(cp));
  }
  return {
    id,
    name,
    short,
    group,
    kind: 'single',
    unit: 1,
    labels,
    ready: true,
    decode(bytes) {
      const w = new SegmentWriter(bytes);
      let runStart = 0;
      let run: string[] = [];
      const flush = (end: number) => {
        if (end > runStart) w.text(run.join(''), runStart);
        run = [];
      };
      for (let i = 0; i < bytes.length; i++) {
        const ch = chars[bytes[i]];
        if (!ch) {
          flush(i);
          w.bad(i, i + 1);
          runStart = i + 1;
        } else {
          run.push(ch);
        }
      }
      flush(bytes.length);
      return w.done();
    },
    encode(text) {
      const out = new Uint8Array(text.length);
      const unencodable: { index: number; char: string }[] = [];
      let n = 0;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        let b: number | undefined;
        if (c < 0x80) b = c;
        else if (!upper) b = c <= 0xff ? c : undefined;
        else b = back.get(c);
        if (b === undefined) {
          // A surrogate pair is one character the code page can't hold
          const pair = c >= 0xd800 && c <= 0xdbff && i + 1 < text.length;
          unencodable.push({ index: i, char: pair ? text.slice(i, i + 2) : text[i] });
          if (pair) i++;
          continue;
        }
        out[n++] = b;
      }
      return unencodable.length ? { ok: false, unencodable } : { ok: true, bytes: out.slice(0, n) };
    },
  };
}

// ---- the CJK encodings: a chunk of their own ----------------------------------------------------

type CjkModule = typeof import('./cjk');
let cjkModule: CjkModule | null = null;
let cjkLoading: Promise<CjkModule> | null = null;

function loadCjk(): Promise<CjkModule> {
  cjkLoading ??= import('./cjk').then(
    m => (cjkModule = m),
    (error: unknown) => {
      // A page that was offline for a moment gets them at the next call
      cjkLoading = null;
      throw error;
    }
  );
  return cjkLoading;
}

/** Where a decoder starts afresh in the bytes before a window (TextEncoding.contextStart) */
function cjkContextStart(kind: CjkKind, prev: Uint8Array): number {
  if (kind === 'iso-2022-jp') {
    // Its last escape sequence sets the state the window starts in
    for (let i = prev.length - 3; i >= 0; i--) {
      if (prev[i] !== 0x1b) continue;
      const a = prev[i + 1];
      const b = prev[i + 2];
      if (
        (a === 0x28 && (b === 0x42 || b === 0x4a || b === 0x49)) ||
        (a === 0x24 && (b === 0x40 || b === 0x42))
      )
        return i;
    }
    return 0;
  }
  // A byte below 0x30 is never part of a character: after it, the decoder is as at the start
  for (let i = prev.length - 1; i >= 0; i--) if (prev[i] < 0x30) return i + 1;
  return 0;
}

function cjkEncoding(row: EncodingTableRow, kind: CjkKind): TextEncoding {
  const need = (): CjkModule => {
    if (!cjkModule) throw new Error(`${row.name}: its tables aren't loaded (loadEncoding first)`);
    return cjkModule;
  };
  return {
    id: row.id,
    name: row.name,
    short: row.short,
    group: row.group,
    kind,
    unit: 1,
    labels: row.labels ?? [],
    get ready() {
      return cjkModule !== null;
    },
    decode: bytes => need().decodeCjk(kind, bytes),
    encode: text => need().encodeCjk(kind, text),
    contextStart: prev => cjkContextStart(kind, prev),
    decodeRange: (bytes, from, to) => need().decodeCjkRange(kind, bytes, from, to),
  };
}

/**
 * An encoding with its codec here: a CJK encoding's chunk is loaded first (once). Null for an id
 * this build doesn't have
 */
export async function loadEncoding(id: string | null | undefined): Promise<TextEncoding | null> {
  const e = encodingOf(id);
  if (e && !e.ready) await loadCjk();
  return e;
}

// ---- the table ----------------------------------------------------------------------------------

function fromRow(row: EncodingTableRow): TextEncoding {
  const base = {
    id: row.id,
    name: row.name,
    short: row.short,
    group: row.group,
    labels: row.labels ?? [],
    ready: true,
  };
  if (isCjkKind(row.kind)) return cjkEncoding(row, row.kind);
  switch (row.kind) {
    case 'utf-8':
      return {
        ...base,
        kind: row.kind,
        unit: 1,
        decode: decodeUtf8,
        encode(text) {
          // A lone surrogate isn't a character UTF-8 can hold (TextEncoder would write U+FFFD)
          const unencodable = loneSurrogates(text);
          if (unencodable.length) return { ok: false, unencodable };
          return { ok: true, bytes: new TextEncoder().encode(text) };
        },
      };
    case 'utf-16le':
    case 'utf-16be': {
      const le = row.kind === 'utf-16le';
      return {
        ...base,
        kind: row.kind,
        unit: 2,
        decode: bytes => decodeUtf16(bytes, le),
        encode: text => encodeUtf16or32(text, 2, le),
      };
    }
    case 'utf-32le':
    case 'utf-32be': {
      const le = row.kind === 'utf-32le';
      return {
        ...base,
        kind: row.kind,
        unit: 4,
        decode: bytes => decodeUtf32(bytes, le),
        encode: text => encodeUtf16or32(text, 4, le),
      };
    }
    case 'single': {
      const upper = row.upper ? upperOf(row.upper) : null;
      // Latin-1's table is the identity: it keeps the fast path of `null`
      const identity = upper?.every((cp, i) => cp === 0x80 + i) ?? true;
      return singleByte(
        row.id,
        row.name,
        row.short,
        identity ? null : upper,
        row.group,
        row.labels ?? []
      );
    }
    default:
      throw new Error(`${row.id}: a kind this page has no codec for`);
  }
}

/** Every encoding, in the table's order (UTF-8 first: the default) */
export const ENCODINGS: readonly TextEncoding[] = ENCODING_TABLE.map(fromRow);

export const DEFAULT_ENCODING: EncodingId = 'utf-8';

/** The groups in the picker's order, as the table has them */
export const ENCODING_GROUPS: readonly EncodingGroup[] = [
  ...new Set(ENCODING_TABLE.map(r => r.group)),
];

/** An encoding by its id; null for one this build doesn't have */
export function encodingOf(id: string | null | undefined): TextEncoding | null {
  const key = (id ?? DEFAULT_ENCODING).toLowerCase();
  return ENCODINGS.find(e => e.id === key) ?? null;
}

/** An encoding by its id, or UTF-8 for one this build doesn't have */
export function encodingOrDefault(id: string | null | undefined): TextEncoding {
  return encodingOf(id) ?? ENCODINGS[0];
}

/** The text with one U+FFFD per error unit, as the engine's Decode text writes it */
export function replacedText(d: Decoded): string {
  let out = '';
  let u = 0;
  for (const s of d.segments) {
    if (s.kind === 'text') {
      out += s.text;
      continue;
    }
    while (u < d.units.length && d.units[u][0] < s.end) {
      out += '�';
      u++;
    }
  }
  return out;
}

/**
 * How many bytes at a window's head belong to the last character of the window before it, given
 * that window's last bytes (`tail`, up to 3) and this one's first (`head`, up to 3): the decoder
 * of the window before reads them, and this window's text starts after them. Windows start at
 * multiples of 64 KiB, so a UTF-16 or UTF-32 window starts on a unit.
 * - UTF-8: a sequence started in the last 3 bytes and still incomplete at the edge takes the head
 *   bytes that continue it in bounds (WHATWG's decoder; a byte out of bounds ends it, and stays).
 * - UTF-16: a high surrogate as the last unit takes a low surrogate as the first.
 * - UTF-32 and single-byte: nothing crosses.
 * - The CJK encodings: not from these bytes (`contextStart` and `decodeRange` instead): 0.
 */
export function carryBytes(enc: TextEncoding, tail: Uint8Array, head: Uint8Array): number {
  if (enc.kind === 'utf-8') {
    // The last lead byte within the tail, and the bytes after it
    for (let back = 1; back <= Math.min(3, tail.length); back++) {
      const c = tail[tail.length - back];
      if (c >= 0x80 && c <= 0xbf) continue;
      if (c < 0xc2 || c > 0xf4) return 0;
      const seq = new Uint8Array([...tail.subarray(tail.length - back), ...head.subarray(0, 3)]);
      const [n] = utf8Unit(seq, 0);
      // Complete within the tail, or broken there: nothing of the head is its. Otherwise the unit
      // (a character, or an error unit of bytes in bounds) takes the head bytes up to its end
      return Math.max(0, n - back);
    }
    return 0;
  }
  if (enc.kind === 'utf-16le' || enc.kind === 'utf-16be') {
    if (tail.length < 2 || head.length < 2) return 0;
    const le = enc.kind === 'utf-16le';
    const unit = (b: Uint8Array, i: number) =>
      le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
    const last = unit(tail, tail.length - 2);
    const first = unit(head, 0);
    return last >= 0xd800 && last <= 0xdbff && first >= 0xdc00 && first <= 0xdfff ? 2 : 0;
  }
  return 0;
}
