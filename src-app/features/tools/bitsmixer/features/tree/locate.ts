/**
 * The deepest row that holds a byte (bitsmixer-nodes.md 5.4: "a walk down the tree by range"):
 * from the root, a binary search of each container's children, which are in document order, for
 * the one whose bytes (its name's included) hold the offset; a few item reads per level, so a
 * million-item array costs about 20.
 *
 * A Fields record is walked by its fields instead: a struct's computed values' ranges are in the
 * record's block, and a field read at an offset may be anywhere, so a container's children aren't
 * in the input's order and may lie outside its range. Its children are looked through in turn:
 * the first, past the computed ones, whose range holds the offset is taken; when none does, those
 * marked as holding a field read at an offset (FIELD_STYLE.holdsAt: a ZIP's central directory,
 * whose entries' local headers are elsewhere) are looked inside, each of them. Such fields can
 * overlap (a PE section's data holds its import table, read again as the imports), so the path
 * whose deepest field is the smallest is taken, the first of those as long. Items are read a page
 * at a time, so a directory of 20,000 entries costs a few hundred reads.
 *
 * An integer's bit fields overlap too: each one's range is the whole bytes that hold its bits. The
 * one taken is the bit field with bits in the clicked byte, the one of fewest bits when several
 * have some; when none has, the integer itself.
 */
import {
  recordItemOf,
  FLAG,
  FORMAT,
  isComputedField,
  isContainer,
  ITEM_SIZE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import {
  FIELD_STYLE,
  fieldBitCount,
  fieldBitShift,
  fieldType,
  isBigField,
} from '@shared/tools/bitsmixer/record/fields-text';
import type { RecordView } from './use-record';

/** Items read at once by a Fields record's walk */
const PAGE = 512;

async function itemAt(record: RecordView, index: number): Promise<RecordItem | null> {
  const t = record.trailer;
  if (!t || index >= t.itemCount) return null;
  const b = await record.read(t.itemsOffset + index * ITEM_SIZE, ITEM_SIZE);
  return b.byteLength === ITEM_SIZE ? recordItemOf(b, 0, t) : null;
}

/** A walk's items, read a page at a time and kept for the walk */
function pagedItems(record: RecordView) {
  const pages = new Map<number, Promise<RecordItem[]>>();
  return async (index: number): Promise<RecordItem | null> => {
    const t = record.trailer;
    if (!t || index >= t.itemCount) return null;
    const p = Math.floor(index / PAGE);
    let page = pages.get(p);
    if (!page) {
      const n = Math.min(PAGE, t.itemCount - p * PAGE);
      page = record.read(t.itemsOffset + p * PAGE * ITEM_SIZE, n * ITEM_SIZE).then(b => {
        const list: RecordItem[] = [];
        for (let i = 0; i + ITEM_SIZE <= b.byteLength; i += ITEM_SIZE)
          list.push(recordItemOf(b, i, t));
        return list;
      });
      pages.set(p, page);
    }
    return (await page)[index - p * PAGE] ?? null;
  };
}

// Items as written: a YAML alias is its own bytes (`*name`), and the walk stops at it. A name
// before the value (a member's, an XML attribute's) starts the item; an XML element's name is
// inside it
const startOf = (it: RecordItem) =>
  it.keyLength > 0 && it.keyOffset < it.offset ? it.keyOffset : it.offset;

const holdsAt = (it: RecordItem) => (it.style & FIELD_STYLE.holdsAt) !== 0;

const isBitField = (it: RecordItem) => (it.style & FIELD_STYLE.bits) !== 0;

/** Whether a bit field has bits in the byte at `offset`, one of the bytes of its range */
function bitsInByte(it: RecordItem, offset: number): boolean {
  const k = offset - it.offset;
  // The byte's place in its integer, counted from the lowest
  const low = isBigField(fieldType(it.style)) ? it.length - 1 - k : k;
  const shift = fieldBitShift(it.style);
  return low * 8 < shift + fieldBitCount(it.style) && low * 8 + 8 > shift;
}

/** A walk's find: the path to a field, and that field's length */
interface Found {
  path: number[];
  length: number;
}

const under = (k: number, below: Found): Found => ({
  path: [k, ...below.path],
  length: below.length,
});

/**
 * A Fields record's walk below `item`: the path to the deepest field holding `offset` with its
 * length, [] when `item` holds it and nothing below does, null when neither
 */
async function fieldPath(
  get: (index: number) => Promise<RecordItem | null>,
  item: RecordItem,
  offset: number,
  depth: number
): Promise<Found | null> {
  const holds =
    !isComputedField(item) && offset >= item.offset && offset < item.offset + item.length;
  const self = holds ? { path: [], length: item.length } : null;
  if (!isContainer(item) || item.count === 0 || depth >= 4096) return self;
  // An array the reader read in sequence, with no field read at an offset inside: its items are
  // in the input's order, side by side, and the one holding the offset is found by a binary
  // search. A list made after the read (a synthetic one) is in its own order, and is looked
  // through in turn below
  if (item.kind === 'array' && !holdsAt(item) && (item.flags & FLAG.synthetic) === 0) {
    let lo = 0;
    let hi = item.count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = await get(item.first + mid);
      if (!c) break;
      if (offset < c.offset) hi = mid - 1;
      else if (offset >= c.offset + c.length) lo = mid + 1;
      else
        return under(
          mid,
          (await fieldPath(get, c, offset, depth + 1)) ?? { path: [], length: c.length }
        );
    }
    return self;
  }
  // A child whose own range holds the offset; among bit fields, the one of fewest bits that has
  // bits in the byte
  for (let k = 0; k < item.count; k++) {
    const c = await get(item.first + k);
    if (!c) return self;
    if (!isComputedField(c) && offset >= c.offset && offset < c.offset + c.length) {
      if (!isBitField(c)) {
        const below = await fieldPath(get, c, offset, depth + 1);
        return under(k, below ?? { path: [], length: c.length });
      }
      let pick = -1;
      let fewest = Infinity;
      for (let j = k; j < item.count; j++) {
        const b = j === k ? c : await get(item.first + j);
        if (!b) break;
        if (!isBitField(b) || offset < b.offset || offset >= b.offset + b.length) continue;
        if (bitsInByte(b, offset) && fieldBitCount(b.style) < fewest) {
          pick = j;
          fewest = fieldBitCount(b.style);
        }
      }
      if (pick < 0) return self ?? { path: [], length: c.length };
      return { path: [pick], length: (await get(item.first + pick))?.length ?? c.length };
    }
  }
  // Else inside a child that holds a field read at an offset: the smallest field any of them holds
  let best: Found | null = null;
  if (holdsAt(item)) {
    for (let k = 0; k < item.count; k++) {
      const c = await get(item.first + k);
      if (!c) break;
      if (!holdsAt(c)) continue;
      const below = await fieldPath(get, c, offset, depth + 1);
      if (below && (!best || below.length < best.length)) best = under(k, below);
    }
  }
  return best ?? self;
}

/** The path of positions to the deepest item holding `offset`, or null outside the root */
export async function deepestPath(record: RecordView, offset: number): Promise<number[] | null> {
  const t = record.trailer;
  if (!t) return null;
  let item: RecordItem | null = await itemAt(record, t.root);
  if (!item) return null;
  const path: number[] = [];
  // A list made after the read has no bytes of its own, and its items are in its own order, not
  // the source's (a query's matches, a format reader's errors in the order the parse met them):
  // the first of them that holds the offset. A query's list is looked through up to 256 matches;
  // a Fields record's list, as its errors, to its end, a page of items at a time
  const get = pagedItems(record);
  if ((item.flags & FLAG.synthetic) !== 0) {
    const fields = t.format === FORMAT.fields;
    let found: RecordItem | null = null;
    for (let k = 0; k < (fields ? item.count : Math.min(item.count, 256)) && !found; k++) {
      const c = fields ? await get(item.first + k) : await itemAt(record, item.first + k);
      if (c && offset >= c.offset && offset < c.offset + c.length) {
        found = c;
        path.push(k);
      }
    }
    if (!found) return null;
    item = found;
  } else if (
    t.format !== FORMAT.fields &&
    (offset < item.offset || offset >= item.offset + item.length)
  )
    return null;
  if (t.format === FORMAT.fields) {
    const below = await fieldPath(get, item, offset, 0);
    if (below === null) return path.length ? path : null;
    return [...path, ...below.path];
  }
  for (let depth = 0; depth < 4096 && item && isContainer(item) && item.count > 0; depth++) {
    // The last child that starts at or before the offset
    let lo = 0;
    let hi: number = item.count - 1;
    let found: { k: number; it: RecordItem } | null = null;
    while (lo <= hi) {
      const mid: number = (lo + hi) >> 1;
      const c = await itemAt(record, item.first + mid);
      if (!c) return path;
      if (startOf(c) <= offset) {
        found = { k: mid, it: c };
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (!found || offset >= found.it.offset + found.it.length) return path;
    path.push(found.k);
    item = found.it;
  }
  return path;
}
