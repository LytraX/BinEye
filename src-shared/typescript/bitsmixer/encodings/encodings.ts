/**
 * Text encodings at BitsMixer's edges (bitsmixer-nodes.md 1.1): what bytes a text is in, and back.
 * The Input node's Text mode uses them (task 114); the text monitor and the Decode text and Encode
 * text ops will use the same table, with the encodings 1.1 lists added to it.
 *
 * - **Decode** never fails: it gives the text it can read, and the byte ranges that aren't valid in
 *   the encoding, as segments in order (`bad` segments hold their bytes), so a view marks them.
 * - **Encode** gives the bytes, or the characters the encoding can't hold.
 *
 * A single-byte code page (Windows-1253, ISO-8859-7, the DOS pages) is `singleByte(id, name,
 * table)` with its 128 upper code points from the WHATWG index; nothing else changes. The
 * multi-byte CJK ones will be their own codecs here, loaded when used.
 *
 * Plain TypeScript: no app imports, so the app, the hosts and the tests share it.
 */

export type EncodingId = 'utf-8' | 'utf-16le' | 'utf-16be' | 'iso-8859-1' | (string & {});

/** A stretch of decoded bytes: text, or bytes that aren't valid in the encoding */
export type DecodedSegment =
  | { kind: 'text'; text: string; start: number; end: number }
  | { kind: 'bad'; bytes: Uint8Array; start: number; end: number };

export interface Decoded {
  /** The text read, with U+FFFD for each bad stretch */
  text: string;
  segments: DecodedSegment[];
  /** How many bytes aren't valid */
  badBytes: number;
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
  decode(bytes: Uint8Array): Decoded;
  encode(text: string): Encoded;
}

/** Builds the segments as a decoder finds text and bad bytes */
class SegmentWriter {
  readonly segments: DecodedSegment[] = [];
  private text = '';
  private textStart = 0;
  badBytes = 0;
  all = '';

  constructor(private readonly bytes: Uint8Array) {}

  char(s: string, start: number, end: number): void {
    if (!this.text) this.textStart = start;
    this.text += s;
    this.all += s;
    void end;
  }

  bad(start: number, end: number): void {
    this.flushText(start);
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
      this.all += '�';
    }
    this.badBytes += end - start;
  }

  private flushText(end: number): void {
    if (!this.text) return;
    this.segments.push({ kind: 'text', text: this.text, start: this.textStart, end });
    this.text = '';
  }

  done(): Decoded {
    this.flushText(this.bytes.length);
    return { text: this.all, segments: this.segments, badBytes: this.badBytes };
  }
}

// ---- UTF-8 ------------------------------------------------------------------------------------

/** The length of a valid UTF-8 sequence at i, or 0 (overlongs, surrogates, past U+10FFFF: 0) */
function utf8Length(b: Uint8Array, i: number): number {
  const c = b[i];
  if (c < 0x80) return 1;
  const cont = (k: number) => i + k < b.length && (b[i + k] & 0xc0) === 0x80;
  if (c >= 0xc2 && c <= 0xdf) return cont(1) ? 2 : 0;
  if (c >= 0xe0 && c <= 0xef) {
    if (!cont(1) || !cont(2)) return 0;
    const c1 = b[i + 1];
    if (c === 0xe0 && c1 < 0xa0) return 0; // overlong
    if (c === 0xed && c1 >= 0xa0) return 0; // a surrogate
    return 3;
  }
  if (c >= 0xf0 && c <= 0xf4) {
    if (!cont(1) || !cont(2) || !cont(3)) return 0;
    const c1 = b[i + 1];
    if (c === 0xf0 && c1 < 0x90) return 0; // overlong
    if (c === 0xf4 && c1 >= 0x90) return 0; // past U+10FFFF
    return 4;
  }
  return 0;
}

const utf8Decoder = new TextDecoder('utf-8');
const utf8: TextEncoding = {
  id: 'utf-8',
  name: 'UTF-8',
  short: 'UTF-8',
  decode(bytes) {
    const w = new SegmentWriter(bytes);
    let i = 0;
    let runStart = 0;
    // Valid runs are decoded in one call; a bad byte ends a run
    const flushRun = (end: number) => {
      if (end > runStart) w.char(utf8Decoder.decode(bytes.subarray(runStart, end)), runStart, end);
    };
    while (i < bytes.length) {
      const n = utf8Length(bytes, i);
      if (n === 0) {
        flushRun(i);
        w.bad(i, i + 1);
        i++;
        runStart = i;
      } else {
        i += n;
      }
    }
    flushRun(bytes.length);
    return w.done();
  },
  encode(text) {
    // A lone surrogate isn't a character UTF-8 can hold (TextEncoder would write U+FFFD)
    const unencodable = loneSurrogates(text);
    if (unencodable.length) return { ok: false, unencodable };
    return { ok: true, bytes: new TextEncoder().encode(text) };
  },
};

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

// ---- UTF-16 -----------------------------------------------------------------------------------

function utf16(littleEndian: boolean): TextEncoding {
  const unit = (b: Uint8Array, i: number) =>
    littleEndian ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
  return {
    id: littleEndian ? 'utf-16le' : 'utf-16be',
    name: littleEndian ? 'UTF-16 LE' : 'UTF-16 BE',
    short: littleEndian ? 'UTF-16LE' : 'UTF-16BE',
    decode(bytes) {
      const w = new SegmentWriter(bytes);
      let i = 0;
      while (i + 1 < bytes.length) {
        const u = unit(bytes, i);
        if (u >= 0xd800 && u <= 0xdbff) {
          const v = i + 3 < bytes.length ? unit(bytes, i + 2) : -1;
          if (v >= 0xdc00 && v <= 0xdfff) {
            w.char(String.fromCharCode(u, v), i, i + 4);
            i += 4;
          } else {
            w.bad(i, i + 2);
            i += 2;
          }
        } else if (u >= 0xdc00 && u <= 0xdfff) {
          w.bad(i, i + 2);
          i += 2;
        } else {
          w.char(String.fromCharCode(u), i, i + 2);
          i += 2;
        }
      }
      // An odd last byte is half a code unit
      if (i < bytes.length) w.bad(i, bytes.length);
      return w.done();
    },
    encode(text) {
      const unencodable = loneSurrogates(text);
      if (unencodable.length) return { ok: false, unencodable };
      const out = new Uint8Array(text.length * 2);
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        out[i * 2 + (littleEndian ? 0 : 1)] = c & 0xff;
        out[i * 2 + (littleEndian ? 1 : 0)] = c >> 8;
      }
      return { ok: true, bytes: out };
    },
  };
}

// ---- single-byte code pages ---------------------------------------------------------------------

/**
 * A single-byte encoding: bytes 0x00 to 0x7F are ASCII, and `upper[b - 0x80]` is byte b's code
 * point above that (0xFFFD where the code page has none: such a byte is bad). `null` for `upper`
 * means the bytes are their own code points (Latin-1).
 */
export function singleByte(
  id: EncodingId,
  name: string,
  short: string,
  upper: readonly number[] | null
): TextEncoding {
  const back = new Map<number, number>();
  if (upper) upper.forEach((cp, i) => cp !== 0xfffd && back.set(cp, 0x80 + i));
  const codePoint = (b: number) => (b < 0x80 || !upper ? b : upper[b - 0x80]);
  return {
    id,
    name,
    short,
    decode(bytes) {
      const w = new SegmentWriter(bytes);
      for (let i = 0; i < bytes.length; i++) {
        const cp = codePoint(bytes[i]);
        if (cp === 0xfffd) w.bad(i, i + 1);
        else w.char(String.fromCharCode(cp), i, i + 1);
      }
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

// ---- the table ----------------------------------------------------------------------------------

export const ENCODINGS: readonly TextEncoding[] = [
  utf8,
  utf16(true),
  utf16(false),
  singleByte('iso-8859-1', 'Latin-1 (ISO-8859-1)', 'LATIN-1', null),
];

export const DEFAULT_ENCODING: EncodingId = 'utf-8';

/** An encoding by its id; null for one this build doesn't have */
export function encodingOf(id: string | null | undefined): TextEncoding | null {
  const key = (id ?? DEFAULT_ENCODING).toLowerCase();
  return ENCODINGS.find(e => e.id === key) ?? null;
}

/** An encoding by its id, or UTF-8 for one this build doesn't have */
export function encodingOrDefault(id: string | null | undefined): TextEncoding {
  return encodingOf(id) ?? ENCODINGS[0];
}
