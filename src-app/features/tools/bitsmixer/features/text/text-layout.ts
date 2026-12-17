/**
 * The text monitor's layout (UI.md, "The text monitor"): one 64 KiB block of the value at a time,
 * laid out into rows on its own, so the view never needs more than the windows around it.
 *
 * - **A block's characters:** a character that starts in a block and ends in the next belongs to
 *   the block it starts in (`carryBytes`): the block reads the few bytes it needs of the next one,
 *   and the next block starts after them. So a UTF-8 sequence or a UTF-16 surrogate pair split by
 *   the windows decodes whole, once.
 * - **The CJK encodings** can't tell where a character starts from a few bytes (a trail
 *   byte is also a lead; ISO-2022-JP has a state): a block decodes after its context, the previous
 *   block's bytes from where a decoder starts afresh (after its last byte below 0x30; ISO-2022-JP:
 *   its last escape sequence), and keeps what starts in it. A character's bytes come from the
 *   decoder (1, 2 or 4; an escape sequence's bytes go with the character after it). A previous
 *   block with no such byte is read from its start, and an ISO-2022-JP block whose previous one has
 *   no escape is read from ASCII: the one case a CJK block can read differently from the whole.
 * - **Rows:** a newline (LF; a CR before it is drawn as nothing) ends a row; a row longer than the
 *   view's columns wraps; and a block's end ends its last row, which goes on in the next block's
 *   first row (a long line is cut at each block's edge: its next row starts there). Wrapping keeps
 *   every byte reachable by scrolling down, with no sideways scroll, a minified megabyte line
 *   included.
 * - **Line numbers:** a row that starts a line is numbered `1 + newlines before its block (the
 *   engine's line index) + newlines before it in the block`; a row that continues a line has none.
 * - **Cells:** a character is 1 column (2 for East Asian wide characters and emoji), a tab goes to
 *   the next multiple of 4, a control shows as its Unicode picture, and each byte of an invalid
 *   sequence is a `\xNN` cell, marked.
 *
 * Pure: the view draws what this returns, and Jest tests it.
 */
import {
  carryBytes,
  type Decoded,
  type TextEncoding,
} from '@shared/tools/bitsmixer/encodings/encodings';
import { BLOCK } from '@shared/tools/bitsmixer/line-index';

export const TAB = 4;

export interface Cell {
  /** What is drawn: the character, its picture, or `\xNN` */
  text: string;
  /** Its first column and its width in columns */
  col: number;
  width: number;
  /** Its bytes in the value: [start, end) */
  start: number;
  end: number;
  /** A byte that isn't valid in the encoding */
  bad?: boolean;
  /** A control's picture (drawn dimmer) */
  control?: boolean;
}

export interface TextRow {
  /** The bytes the row covers, its newline included */
  start: number;
  end: number;
  cells: Cell[];
  /** It starts a line (it's numbered); false: it continues one (a wrap, or a block's edge) */
  lineStart: boolean;
  /** Newlines in its block before it */
  newlinesBefore: number;
}

export interface BlockLayout {
  block: number;
  rows: TextRow[];
  /** The bytes its characters cover: [start, end) */
  start: number;
  end: number;
  newlines: number;
  /** Laid out without a neighbour's bytes: drawn, but laid out again when they come */
  provisional: boolean;
}

/** A newline's bytes in the encoding (the unit it is in) */
function isNewlineAt(enc: TextEncoding, b: Uint8Array, end: number): boolean {
  const u = enc.unit;
  if (end < u) return false;
  const p = end - u;
  switch (enc.kind) {
    case 'utf-16le':
      return b[p] === 0x0a && b[p + 1] === 0;
    case 'utf-16be':
      return b[p] === 0 && b[p + 1] === 0x0a;
    case 'utf-32le':
      return b[p] === 0x0a && b[p + 1] === 0 && b[p + 2] === 0 && b[p + 3] === 0;
    case 'utf-32be':
      return b[p] === 0 && b[p + 1] === 0 && b[p + 2] === 0 && b[p + 3] === 0x0a;
    default:
      return b[p] === 0x0a;
  }
}

/** A code point's bytes in the encoding, as a valid stretch has them */
function bytesOf(enc: TextEncoding, cp: number): number {
  switch (enc.kind) {
    case 'utf-8':
      return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    case 'utf-16le':
    case 'utf-16be':
      return cp < 0x10000 ? 2 : 4;
    case 'utf-32le':
    case 'utf-32be':
      return 4;
    default:
      return 1;
  }
}

/** East Asian Wide and Fullwidth (the common ranges) and emoji: two columns */
export function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/** A byte as two hex digits */
export const hex2 = (b: number) => b.toString(16).padStart(2, '0');

export interface BlockInput {
  enc: TextEncoding;
  block: number;
  /** The block's window */
  bytes: Uint8Array;
  /**
   * The previous block's bytes (the UTF encodings read its last 3; the CJK ones its context); null
   * for block 0, undefined when not here yet
   */
  prevTail: Uint8Array | null | undefined;
  /** The next block's first bytes (up to 3); null after the value's last block, undefined when not here yet */
  nextHead: Uint8Array | null | undefined;
  cols: number;
}

export function layoutBlock({
  enc,
  block,
  bytes,
  prevTail,
  nextHead,
  cols,
}: BlockInput): BlockLayout {
  const base = block * BLOCK;
  const width = Math.max(8, cols);
  const head = bytes.subarray(0, 3);
  let skip = 0;
  let lineStart = block === 0;
  // `data` is decoded at `at`; its characters cover [at, at + dataEnd)
  let data: Uint8Array;
  let at: number;
  let decoded: Decoded;
  let dataEnd: number;
  if (enc.decodeRange && enc.contextStart) {
    // A CJK encoding: the block after its context, with the next block's first bytes
    const ctx = prevTail ? prevTail.subarray(enc.contextStart(prevTail)) : new Uint8Array(0);
    const next = nextHead ?? new Uint8Array(0);
    const joined = new Uint8Array(ctx.length + bytes.length + next.length);
    joined.set(ctx);
    joined.set(bytes, ctx.length);
    joined.set(next, ctx.length + bytes.length);
    const r = enc.decodeRange(joined, ctx.length, ctx.length + bytes.length);
    skip = r.skip;
    if (prevTail) lineStart = skip === 0 && isNewlineAt(enc, prevTail, prevTail.length);
    data = joined.subarray(ctx.length);
    at = base;
    decoded = r.decoded;
    dataEnd = Math.max(r.end, skip);
  } else {
    if (prevTail) {
      skip = carryBytes(enc, prevTail, head);
      lineStart = skip === 0 && isNewlineAt(enc, prevTail, prevTail.length);
    } else if (prevTail === undefined && block > 0 && enc.kind === 'utf-8') {
      // Not here yet: continuation bytes at the start most likely end the last block's character
      while (skip < 3 && skip < bytes.length && (bytes[skip] & 0xc0) === 0x80) skip++;
    }
    const extra = nextHead
      ? carryBytes(enc, bytes.subarray(Math.max(0, bytes.length - 3)), nextHead)
      : 0;
    data = bytes.subarray(skip);
    if (extra && nextHead) {
      const joined = new Uint8Array(data.length + extra);
      joined.set(data);
      joined.set(nextHead.subarray(0, extra), data.length);
      data = joined;
    }
    at = base + skip;
    decoded = enc.decode(data);
    dataEnd = data.length;
  }
  const first = base + skip;

  const rows: TextRow[] = [];
  let newlines = 0;
  let row: TextRow = { start: first, end: first, cells: [], lineStart, newlinesBefore: 0 };
  let col = 0;
  const endRow = (end: number, nextLineStart: boolean) => {
    row.end = end;
    rows.push(row);
    row = { start: end, end, cells: [], lineStart: nextLineStart, newlinesBefore: newlines };
    col = 0;
  };
  const put = (cell: Omit<Cell, 'col'>) => {
    if (col > 0 && col + cell.width > width) endRow(cell.start, false);
    row.cells.push({ ...cell, col });
    col += cell.width;
    row.end = cell.end;
  };

  for (const s of decoded.segments) {
    if (s.kind === 'bad') {
      for (let i = s.start; i < s.end; i++) {
        put({ text: `\\x${hex2(data[i])}`, width: 4, start: at + i, end: at + i + 1, bad: true });
      }
      continue;
    }
    let off = s.start;
    const chars = Array.from(s.text);
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      const cp = ch.codePointAt(0) ?? 0;
      let start: number;
      let end: number;
      if (s.starts && s.ends) {
        // The decoder's own bytes for it (a CJK encoding)
        start = at + s.starts[k];
        end = at + s.ends[k];
      } else {
        const n = bytesOf(enc, cp);
        start = at + off;
        off += n;
        end = at + off;
      }
      if (cp === 0x0a) {
        newlines++;
        endRow(end, true);
        continue;
      }
      if (cp === 0x0d && chars[k + 1] === '\n') {
        // A CRLF's CR: in the row's bytes, drawn as nothing
        row.end = end;
        continue;
      }
      if (cp === 0x09) {
        const w = TAB - (col % TAB);
        if (col > 0 && col + w > width) endRow(start, false);
        row.cells.push({ text: '', col, width: w, start, end });
        col += w;
        row.end = end;
        continue;
      }
      if (cp < 0x20 || cp === 0x7f) {
        put({
          text: String.fromCodePoint(cp === 0x7f ? 0x2421 : 0x2400 + cp),
          width: 1,
          start,
          end,
          control: true,
        });
        continue;
      }
      put({ text: ch, width: isWide(cp) ? 2 : 1, start, end });
    }
  }
  const end = at + dataEnd;
  // The block's last row: it goes on in the next block, or it's the value's last line (an empty
  // one after a final newline included)
  const lastLine = nextHead === null && row.lineStart;
  if (row.cells.length > 0 || lastLine || rows.length === 0) {
    row.end = end;
    rows.push(row);
  }
  return {
    block,
    rows,
    start: first,
    end,
    newlines,
    provisional: prevTail === undefined || nextHead === undefined,
  };
}

/** The row of a layout that holds a byte offset (the first one at or after it) */
export function rowAt(layout: BlockLayout, offset: number): number {
  for (let i = 0; i < layout.rows.length; i++) if (layout.rows[i].end > offset) return i;
  return Math.max(0, layout.rows.length - 1);
}

/** The cell boundary nearest a column in a row: the byte offset a click or a drag lands on */
export function offsetAtColumn(row: TextRow, col: number): number {
  for (const c of row.cells) {
    if (col < c.col + c.width / 2) return c.start;
  }
  return row.cells.length ? row.cells[row.cells.length - 1].end : row.start;
}
