/**
 * The hex rows' renderer (UI.md, "The hex monitor" and "The Input node's editor"): offsets, the
 * bytes in groups of 8 and their text, drawn on a canvas in the bits sheet's manner. The hex view
 * (a monitor) and the Input node's hex editor both draw with it, so the two look the same; the
 * editor adds its caret and selection, the view its hovered byte.
 *
 * Pure drawing on a 2D context the caller prepared (`prepareCanvas`); positions are CSS px.
 */
import type { DrawingContext } from '@utils/graphics/draw-context';
import { themeColor } from '@shared/theme/theme';
import { asciiOf } from '@shared/tools/bitsmixer/byte-text';
import { hexOffset } from '@shared/utils/hex';

/** A row's height and the column header's, in CSS px */
export const ROW_HEIGHT = 17;
export const HEADER_HEIGHT = 20;
export const HEX_FONT = '12px ui-monospace, "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace';
export const PAD_X = 10;
export const SCROLLBAR_WIDTH = 10;

export const HEX_COLORS = {
  offset: themeColor('tools.bitsmixer.hex.offset'),
  byte: themeColor('tools.bitsmixer.hex.byte'),
  zero: themeColor('tools.bitsmixer.hex.zero'),
  ascii: themeColor('tools.bitsmixer.hex.ascii'),
  pending: themeColor('tools.bitsmixer.hex.pending'),
  rule: themeColor('tools.bitsmixer.hex.rule'),
  // The view's own ground, darker than the node's: a screen the bytes are shown on
  view: themeColor('tools.bitsmixer.hex.view'),
  hover: 'rgba(245, 158, 11, 0.22)',
  hoverText: '#fbbf24',
  // The editor's selection: amber in the column being typed in, quieter in the other one
  selection: 'rgba(245, 158, 11, 0.32)',
  selectionOther: 'rgba(245, 158, 11, 0.16)',
  caret: '#fbbf24',
};

/** A row as drawn: its offset and its bytes as hex (`??` for a byte not here yet) */
export interface DrawnRow {
  offset: number;
  hex: string;
}

/** Column positions in characters (the font is monospace): the hex column, the text column */
export interface HexLayout {
  hex: number;
  ascii: number;
  chars: number;
  rowBytes: number;
}

export function hexLayout(digits: number, rowBytes = 16): HexLayout {
  const hex = digits + 2;
  const ascii = hex + rowBytes * 3 + (rowBytes > 8 ? 1 : 0) + 1;
  return { hex, ascii, chars: ascii + rowBytes, rowBytes };
}

/** The x of byte i's hex digits and of its character, in CSS px */
export function xHexOf(l: HexLayout, cw: number, i: number): number {
  return PAD_X + (l.hex + i * 3 + (i >= 8 ? 1 : 0)) * cw;
}
export function xAsciiOf(l: HexLayout, cw: number, i: number): number {
  return PAD_X + l.ascii * cw + i * cw;
}

/** The width a layout needs, in CSS px */
export function hexWidth(l: HexLayout, cw: number): number {
  return PAD_X * 2 + l.chars * cw;
}

let measuredCw = 0;
/** The font's character width in CSS px, measured once (`HEX_FONT` is monospace) */
export function hexCharWidth(): number {
  if (measuredCw) return measuredCw;
  const ctx =
    typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return HEX_CHAR_WIDTH;
  ctx.font = HEX_FONT;
  measuredCw = ctx.measureText('0').width || HEX_CHAR_WIDTH;
  return measuredCw;
}

/**
 * The character width the node sizes are worked out with: `HEX_FONT`'s at 100 %,
 * Cascadia Mono 12 px, measured in Chrome Beta and WebView2 on Windows (Consolas, SF Mono and Menlo
 * are as wide or narrower)
 */
export const HEX_CHAR_WIDTH = 7.23;

/**
 * The rows' width rule, the Input's editor's and the Hex view's: 16 bytes a row
 * when the 16-byte layout (offset, bytes, text) fits `width` (the canvas's, CSS px), else 8. With
 * `narrowest` 4 (a view whose width the page sets, not the user: the sidebar's), 4 when 8 doesn't
 * fit either
 */
export function fitHexLayout(
  width: number,
  digits: number,
  cw = hexCharWidth(),
  narrowest: 4 | 8 = 8
): HexLayout {
  const wide = hexLayout(digits, 16);
  if (hexWidth(wide, cw) <= width) return wide;
  const eight = hexLayout(digits, 8);
  return narrowest === 8 || hexWidth(eight, cw) <= width ? eight : hexLayout(digits, 4);
}

export interface HexCaret {
  offset: number;
  nibble: 0 | 1;
  column: 'hex' | 'text';
  /** Insert draws a bar before the digit; overwrite a box around it */
  insert: boolean;
}

export interface HexRowsSpec {
  width: number;
  height: number;
  /** Where the first row starts (under the header, when there is one) */
  top: number;
  /** Draw the column header (byte numbers) over the rows */
  header: boolean;
  firstRow: number;
  rows: number;
  /** The value's extent in bytes */
  bytes: number;
  digits: number;
  layout: HexLayout;
  /** A byte, or undefined while its window isn't here (drawn as a dim `··`) */
  byteAt: (offset: number) => number | undefined;
  hover?: number | null;
  selection?: { start: number; end: number; column: 'hex' | 'text' } | null;
  caret?: HexCaret | null;
}

/** Draws the rows (and the header and the rule between the columns); returns what it drew */
export function drawHexRows(ctx: DrawingContext, spec: HexRowsSpec, cw: number): DrawnRow[] {
  ctx.font = HEX_FONT;
  ctx.textBaseline = 'middle';
  const { layout: l, top, digits, bytes, rows, firstRow } = spec;
  const xHex = (i: number) => xHexOf(l, cw, i);
  const xAscii = (i: number) => xAsciiOf(l, cw, i);
  const C = HEX_COLORS;
  const rowBytes = l.rowBytes;

  if (spec.header) {
    // The column header: byte numbers over the hex, the rule under it
    ctx.fillStyle = C.offset;
    for (let i = 0; i < rowBytes; i++)
      ctx.fillText(i.toString(16).padStart(2, '0'), xHex(i), HEADER_HEIGHT / 2);
    ctx.fillStyle = C.rule;
    ctx.fillRect(PAD_X, HEADER_HEIGHT - 1, spec.width - PAD_X * 2, 1);
  }
  // The rule between the hex and the text
  ctx.fillStyle = C.rule;
  ctx.fillRect(PAD_X + (l.ascii - 1) * cw, top, 1, spec.height - top);

  const totalRows = Math.ceil(bytes / rowBytes);
  const sel = spec.selection ?? null;
  const drawn: DrawnRow[] = [];
  for (let r = 0; r < rows; r++) {
    const row = firstRow + r;
    if (row >= totalRows) break;
    const y = top + r * ROW_HEIGHT + ROW_HEIGHT / 2;
    const yTop = y - ROW_HEIGHT / 2 + 1;
    const start = row * rowBytes;
    ctx.fillStyle = C.offset;
    ctx.fillText(hexOffset(start, digits), PAD_X, y);
    let rowHex = '';
    for (let i = 0; i < rowBytes; i++) {
      const offset = start + i;
      if (offset >= bytes) break;
      // The selection: one band per run of selected bytes, joined across the group gap
      if (sel && offset >= sel.start && offset < sel.end) {
        const joined = offset + 1 < sel.end && i + 1 < rowBytes && offset + 1 < bytes;
        const x0 = xHex(i) - cw * 0.3;
        const x1 = joined ? xHex(i + 1) - cw * 0.3 : xHex(i) + cw * 2.3;
        ctx.fillStyle = sel.column === 'hex' ? C.selection : C.selectionOther;
        ctx.fillRect(x0, yTop, x1 - x0, ROW_HEIGHT - 2);
        ctx.fillStyle = sel.column === 'text' ? C.selection : C.selectionOther;
        ctx.fillRect(xAscii(i), yTop, cw, ROW_HEIGHT - 2);
      }
      const hovered = spec.hover === offset;
      if (hovered) {
        ctx.fillStyle = C.hover;
        ctx.fillRect(xHex(i) - cw * 0.3, yTop, cw * 2.6, ROW_HEIGHT - 2);
        ctx.fillRect(xAscii(i), yTop, cw, ROW_HEIGHT - 2);
      }
      const b = spec.byteAt(offset);
      if (b === undefined) {
        ctx.fillStyle = C.pending;
        ctx.fillText('··', xHex(i), y);
        rowHex += '??';
        continue;
      }
      ctx.fillStyle = hovered ? C.hoverText : b === 0 ? C.zero : C.byte;
      ctx.fillText(b.toString(16).padStart(2, '0'), xHex(i), y);
      ctx.fillStyle = hovered ? C.hoverText : C.ascii;
      ctx.fillText(asciiOf(b), xAscii(i), y);
      rowHex += b.toString(16).padStart(2, '0');
    }
    drawn.push({ offset: start, hex: rowHex });
  }

  // The caret: on its digit (hex) or character (text); a box in overwrite, a bar in insert. The
  // other column shows where it is with a quiet underline
  const caret = spec.caret;
  if (caret) {
    // At the end of a full row the caret stands after its last byte, not on a row of its own
    const wrapped = caret.offset >= bytes && bytes > 0 && bytes % rowBytes === 0;
    const at = wrapped ? bytes - 1 : caret.offset;
    const row = Math.floor(at / rowBytes) - firstRow;
    if (row >= 0 && row < rows) {
      const i = at % rowBytes;
      const yTop = top + row * ROW_HEIGHT + 1;
      const xh = wrapped ? xHex(i) + cw * 2.15 : xHex(i) + caret.nibble * cw;
      const xa = wrapped ? xAscii(i) + cw : xAscii(i);
      ctx.fillStyle = C.caret;
      const [x, w] = caret.column === 'hex' ? [xh, cw] : [xa, cw];
      if (caret.insert || caret.offset >= bytes) {
        ctx.fillRect(Math.round(x) - 1, yTop, 2, ROW_HEIGHT - 2);
      } else {
        ctx.strokeStyle = C.caret;
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x) - 0.5, yTop + 0.5, Math.round(w) + 1, ROW_HEIGHT - 3);
      }
      ctx.globalAlpha = 0.5;
      const [ox, ow] = caret.column === 'hex' ? [xa, cw] : [xHex(i), cw * 2];
      ctx.fillRect(ox, yTop + ROW_HEIGHT - 3, ow, 1);
      ctx.globalAlpha = 1;
    }
  }
  return drawn;
}

export interface HexHit {
  offset: number;
  nibble: 0 | 1;
  column: 'hex' | 'text';
}

/**
 * The byte at a point (CSS px in the canvas). `nearest`: a point beside the columns or past a
 * row's last byte gives the nearest byte (the editor's click); else null there (the view's hover)
 */
export function hexHitTest(
  x: number,
  y: number,
  o: { top: number; firstRow: number; rows: number; layout: HexLayout; bytes: number },
  cw: number,
  nearest: boolean
): HexHit | null {
  const l = o.layout;
  const r = Math.floor((y - o.top) / ROW_HEIGHT);
  if (!nearest && (r < 0 || r >= o.rows)) return null;
  const row = o.firstRow + Math.min(Math.max(r, 0), Math.max(0, o.rows - 1));
  const cx = (x - PAD_X) / cw;
  const hexEnd = l.ascii - 2;
  let col = -1;
  let nibble: 0 | 1 = 0;
  let column: 'hex' | 'text' = 'hex';
  if (cx >= l.hex && cx < hexEnd) {
    const rel = cx - l.hex;
    const i = l.rowBytes > 8 && rel >= 8 * 3 + 1 ? Math.floor((rel - 1) / 3) : Math.floor(rel / 3);
    const within = l.rowBytes > 8 && rel >= 8 * 3 + 1 ? rel - 1 - i * 3 : rel - i * 3;
    col = i >= 0 && i < l.rowBytes ? i : -1;
    nibble = within >= 1 ? 1 : 0;
  } else if (cx >= l.ascii && cx < l.ascii + l.rowBytes) {
    col = Math.floor(cx - l.ascii);
    column = 'text';
  } else if (nearest) {
    if (cx < l.hex) col = 0;
    else if (cx < l.ascii) col = l.rowBytes - 1;
    else {
      col = l.rowBytes - 1;
      column = 'text';
    }
    if (cx >= hexEnd && cx < l.ascii) nibble = 1;
  }
  if (col < 0) return null;
  let offset = row * l.rowBytes + col;
  if (offset >= o.bytes) {
    if (!nearest) return null;
    // Past the last byte: the end, where typing appends
    offset = o.bytes;
    nibble = 0;
  }
  return { offset, nibble, column };
}
