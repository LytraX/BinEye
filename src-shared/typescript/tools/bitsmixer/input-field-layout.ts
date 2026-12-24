/**
 * The Input's field in px: its rows, their height and the padding round them. The editors
 * (features/input-editor/) draw by these, and a node's size before it's drawn is worked out with
 * them. input-editor.module.scss has the text's padding and line height too
 */
import { textColumns } from '@shared/docs/text-format';
import {
  HEX_CHAR_WIDTH,
  fitRowBytes,
  ROW_HEIGHT,
  SCROLLBAR_WIDTH,
  type HexLayout,
} from './hex-layout';

/** The bar above the field: the views' */
export const FIELD_BAR_HEIGHT = 30;
/** The padding above the rows and below them, and the text's at its sides */
export const FIELD_PAD_TOP = 3;
export const FIELD_PAD_BOTTOM = 3;
export const FIELD_TEXT_PAD_X = 8;
const PAD_Y = FIELD_PAD_TOP + FIELD_PAD_BOTTOM;
/** One row: the least the field is given, and what an empty one shows */
export const FIELD_LEAST = ROW_HEIGHT + PAD_Y;

/** Where a tab goes to in a text area: the browser's */
const TAB = 8;

/** Offsets in the hex editor: at least 4 digits (a key's rows read `0000`, `0010`) */
export function editorDigits(size: number): number {
  let d = 4;
  while (d < 16 && size >= 16 ** d) d++;
  return d;
}

/**
 * The hex editor's rows of `size` bytes in a field this wide, and its height up to `maxHeight`;
 * `narrowest` as `fitRowBytes` takes it
 */
export function hexFieldLayout(
  size: number,
  width: number,
  maxHeight: number,
  charWidth = HEX_CHAR_WIDTH,
  narrowest: 4 | 8 = 8
): { layout: HexLayout; totalRows: number; rows: number; height: number } {
  const layout = fitRowBytes(width - SCROLLBAR_WIDTH, editorDigits(size), charWidth, narrowest);
  const totalRows = Math.max(1, Math.ceil(size / layout.rowBytes));
  const rows = Math.min(totalRows, Math.max(1, Math.floor((maxHeight - PAD_Y) / ROW_HEIGHT)));
  return { layout, totalRows, rows, height: rows * ROW_HEIGHT + PAD_Y };
}

/** The text editor's height for a text as high as `content`, its padding included */
export function textFieldHeight(content: number, maxHeight: number): number {
  return Math.min(maxHeight, Math.max(FIELD_LEAST, content));
}

/**
 * The rows a text takes wrapped between words, a longer word anywhere, counted up to `most`. A
 * browser also breaks after some marks, so a text may take a row less than this
 */
export function wrappedRows(text: string, columns: number, most: number): number {
  let rows = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    let at = 0;
    rows++;
    for (const part of line.match(/\s+|\S+/g) ?? []) {
      if (/\s/.test(part)) {
        // Spaces hang past the end of their row
        for (const char of part) at += char === '\t' ? TAB - (at % TAB) : 1;
        continue;
      }
      const wide = textColumns(part);
      if (at > 0 && at + wide > columns) {
        rows++;
        at = 0;
      }
      at += wide;
      if (at > columns) {
        rows += Math.ceil(at / columns) - 1;
        at = at % columns || columns;
      }
    }
    if (rows >= most) return most;
  }
  return rows;
}

/** The text editor's height for a text not drawn yet, in a field this wide */
export function textHeightIn(text: string, width: number, maxHeight: number): number {
  // Measured by the editor with its scrollbar there
  const columns = Math.max(
    1,
    Math.floor((width - 2 * FIELD_TEXT_PAD_X - SCROLLBAR_WIDTH) / HEX_CHAR_WIDTH)
  );
  const most = Math.ceil(maxHeight / ROW_HEIGHT);
  // The text may be megabytes long. Twice what fills the field: spaces can hang past a row's end
  const rows = wrappedRows(text.slice(0, 2 * columns * most), columns, most);
  return textFieldHeight(rows * ROW_HEIGHT + PAD_Y, maxHeight);
}
