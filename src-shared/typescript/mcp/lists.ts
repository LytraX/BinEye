/**
 * A list read as its items, a piece at a time, through the windows of the value that ran last: the
 * engine keeps a list as its items' bytes, an index and a trailer, which are no reader's business
 */
import { itemValue, printedPart } from '../headless/bitsmixer/engine-value';
import type { OpenDocument } from '../headless/document';
import {
  entryOffset,
  itemRange,
  LIST_ENTRY,
  LIST_TRAILER,
  readListTrailer,
} from '../tools/bitsmixer/list-value';
import { wholeCharacters } from '../utils/utf8';

/** An item larger than this is given by its start: as `read_value` gives a value, a piece a call */
const ITEM_MOST = 12 * 1024;

/** One item too large for a piece: its start and its whole size in bytes */
interface ItemStart {
  start: unknown;
  size: number;
  cut: true;
}

/**
 * Items of the list that ran last from `from`, as many as `fits` takes, at least one; null where
 * its bytes aren't a list the engine made. `count` is how many items it has
 */
export function listPiece(
  opened: OpenDocument,
  size: number,
  from: number,
  fits: (items: readonly unknown[]) => boolean
): { count: number; items: unknown[] } | null {
  const read = (at: number, length: number) => {
    const window = opened.readWindow(at, length);
    return window && !('key' in window) ? window.bytes : null;
  };
  const trailer = read(Math.max(0, size - LIST_TRAILER), LIST_TRAILER);
  const info = trailer && readListTrailer(trailer, size);
  if (!info) return null;
  const items: unknown[] = [];
  for (let i = from; i < info.count; i++) {
    const at = entryOffset(info, i);
    const entry = at === null ? undefined : (read(at, LIST_ENTRY) ?? undefined);
    const item = itemRange(info, i, entry);
    if (!item) break;
    const range = printedPart(info.item, item);
    const whole = range.length <= ITEM_MOST;
    const bytes = range.length ? read(range.offset, whole ? range.length : ITEM_MOST) : null;
    const value = bytes ?? new Uint8Array();
    const shown: unknown = whole
      ? itemValue(info.item, value)
      : ({
          start: itemValue(
            info.item,
            info.item === 'text' ? value.subarray(0, wholeCharacters(value)) : value
          ),
          size: range.length,
          cut: true,
        } satisfies ItemStart);
    if (items.length && !fits([...items, shown])) break;
    items.push(shown);
  }
  return { count: info.count, items };
}
