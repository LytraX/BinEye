/**
 * The deepest row that holds a byte (bitsmixer-nodes.md 5.4: "a walk down the tree by range"):
 * from the root, a binary search of each container's children, which are in document order, for
 * the one whose bytes (its name's included) hold the offset; a few item reads per level, so a
 * million-item array costs about 20. A Fields record's struct is read in turn instead: its
 * computed values' ranges are in the record's block and a field read at an offset may be anywhere,
 * so its children aren't in the input's order (a struct's fields are few; an array's items are in
 * order, and searched as above).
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
import type { RecordView } from './use-record';

async function itemAt(record: RecordView, index: number): Promise<RecordItem | null> {
  const t = record.trailer;
  if (!t || index >= t.itemCount) return null;
  const b = await record.read(t.itemsOffset + index * ITEM_SIZE, ITEM_SIZE);
  return b.byteLength === ITEM_SIZE ? recordItemOf(b, 0, t) : null;
}

// Items as written: a YAML alias is its own bytes (`*name`), and the walk stops at it. A name
// before the value (a member's, an XML attribute's) starts the item; an XML element's name is
// inside it
const startOf = (it: RecordItem) =>
  it.keyLength > 0 && it.keyOffset < it.offset ? it.keyOffset : it.offset;

/** The path of positions to the deepest item holding `offset`, or null outside the root */
export async function deepestPath(record: RecordView, offset: number): Promise<number[] | null> {
  const t = record.trailer;
  if (!t) return null;
  let item: RecordItem | null = await itemAt(record, t.root);
  if (!item) return null;
  const path: number[] = [];
  // A query's list of matches has no bytes of its own, and its matches are in the
  // query's order, not the source's: the first of them (up to 256) that holds the offset
  if ((item.flags & FLAG.synthetic) !== 0) {
    let found: RecordItem | null = null;
    for (let k = 0; k < Math.min(item.count, 256) && !found; k++) {
      const c = await itemAt(record, item.first + k);
      if (c && offset >= c.offset && offset < c.offset + c.length) {
        found = c;
        path.push(k);
      }
    }
    if (!found) return null;
    item = found;
  } else if (offset < item.offset || offset >= item.offset + item.length) return null;
  const fields = t.format === FORMAT.fields;
  for (let depth = 0; depth < 4096 && item && isContainer(item) && item.count > 0; depth++) {
    if (fields && item.kind === 'object') {
      // The first field, in the struct's order, whose bytes in the input hold the offset
      let next: { k: number; it: RecordItem } | null = null;
      for (let k = 0; k < item.count && !next; k++) {
        const c = await itemAt(record, item.first + k);
        if (!c) return path;
        if (!isComputedField(c) && offset >= c.offset && offset < c.offset + c.length)
          next = { k, it: c };
      }
      if (!next) return path;
      path.push(next.k);
      item = next.it;
      continue;
    }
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
