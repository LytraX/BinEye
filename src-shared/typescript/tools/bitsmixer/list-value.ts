/**
 * The list value's layout (task 131; the engine's bitsmixer/engine/list.h), read in the page through ordinary
 * windows: the payload (the items' bytes), the index (16 bytes an item: its offset and length in
 * the value; none when the items are a stride), then a 64-byte trailer:
 *
 *   0..3 "BML1"   4..5 version (1)   6 item type (1 bytes, 2 text, 3 number, 4 bool)   7 flags
 *   8..15 count   16..23 the index's offset   24..31 stride (0: indexed)   32..39 the stride's base
 *   40..47 the last item's length   48..55 skipped   56..63 the first skipped (from 1; 0: none)
 *
 * Flag 1 (`source`): the payload is a source value's bytes (Split's input, a record's source), so
 * an item's offset is its offset there. A trailer of another version or item type is refused.
 */

export const LIST_TRAILER = 64;
export const LIST_ENTRY = 16;

export type ListItemType = 'bytes' | 'text' | 'number' | 'bool';

export interface ListInfo {
  item: ListItemType;
  /** Its items' offsets are a source's (Split's input, a record's source) */
  source: boolean;
  count: number;
  indexOffset: number;
  stride: number;
  base: number;
  lastLength: number;
  skipped: number;
  firstSkipped: number;
  /** The value's size (the trailer is at size - 64) */
  size: number;
}

const ITEMS: ListItemType[] = ['bytes', 'text', 'number', 'bool'];

function u64(v: DataView, at: number): number {
  return Number(v.getBigUint64(at, true));
}

/** A list's facts from its last 64 bytes and its size; null when it isn't a list this BinEye reads */
export function readListTrailer(t: Uint8Array, size: number): ListInfo | null {
  if (t.byteLength < LIST_TRAILER || size < LIST_TRAILER) return null;
  if (t[0] !== 0x42 || t[1] !== 0x4d || t[2] !== 0x4c || t[3] !== 0x31) return null;
  const v = new DataView(t.buffer, t.byteOffset, LIST_TRAILER);
  if (v.getUint16(4, true) !== 1) return null;
  const item = ITEMS[t[6] - 1];
  if (!item) return null;
  const info: ListInfo = {
    item,
    source: (t[7] & 1) !== 0,
    count: u64(v, 8),
    indexOffset: u64(v, 16),
    stride: u64(v, 24),
    base: u64(v, 32),
    lastLength: u64(v, 40),
    skipped: u64(v, 48),
    firstSkipped: u64(v, 56),
    size,
  };
  const index = size - LIST_TRAILER - info.indexOffset;
  if (info.indexOffset > size - LIST_TRAILER) return null;
  if (info.stride ? index !== 0 : index !== info.count * LIST_ENTRY) return null;
  return info;
}

/** Item i's range in the value: from the stride, or from its index entry (`entry`, its 16 bytes) */
export function itemRange(
  info: ListInfo,
  i: number,
  entry?: Uint8Array
): { offset: number; length: number } | null {
  if (i < 0 || i >= info.count) return null;
  if (info.stride) {
    return {
      offset: info.base + i * info.stride,
      length: i + 1 === info.count ? info.lastLength : info.stride,
    };
  }
  if (!entry || entry.byteLength < LIST_ENTRY) return null;
  const v = new DataView(entry.buffer, entry.byteOffset, LIST_ENTRY);
  return { offset: u64(v, 0), length: u64(v, 8) };
}

/** Where item i's index entry is (null for a stride: it has none) */
export function entryOffset(info: ListInfo, i: number): number | null {
  return info.stride ? null : info.indexOffset + i * LIST_ENTRY;
}
