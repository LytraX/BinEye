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
 * whose deepest field is the smallest is taken, the first of those as long, and the look stops at a
 * field of 1 byte, as nothing smaller holds the byte. Items are read a page at a time, so a
 * directory of 20,000 entries costs a few reads. Nothing in an item says where the fields read at
 * an offset below it lie, so a holds-at child can't be skipped without looking inside it.
 *
 * A record built by its reader (Parse media's) names its sections: a named container's own range is
 * two bytes of the record's block, after the input, so the search finds no child of the root that
 * holds a byte, though items deep in them do (a structure node, an EXIF entry). When the search
 * finds none, the container's children are looked at: those that hold the byte are walked down as
 * above, and those that are containers in the block are looked inside, as here. Children whose
 * ranges are in the input, in its order (a structure list, an IFD's entries), are searched as
 * above; others are looked through, a page of them. Several sections hold the same bytes (a
 * structure node, the EXIF entry inside it, a picture), so the path whose last item is the
 * smallest is taken; of those as small, the deeper; of those, the first.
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
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import {
  FIELD_STYLE,
  fieldBitCount,
  fieldBitShift,
  fieldType,
  isBigField,
} from '@shared/tools/bitsmixer/record/fields-text';
import type { RecordView } from './use-record';

/**
 * Items read at once by a Fields record's walk: each read is a request to the engine, so a walk
 * through a library's 50,000 symbols (400,000 items) is about 100 requests, not 800
 */
const PAGE = 4096;

async function itemAt(record: RecordView, index: number): Promise<RecordItem | null> {
  const t = record.trailer;
  if (!t || index >= t.itemCount) return null;
  const b = await record.read(t.itemsOffset + index * ITEM_SIZE, ITEM_SIZE);
  return b.byteLength === ITEM_SIZE ? recordItemOf(b, 0, t) : null;
}

/**
 * A walk's items, read a page at a time and kept for the walk. An item of a page already here is
 * given at once, not through a promise, and decoded only when the walk takes it: a walk through
 * every symbol of a library looks at hundreds of thousands of items, and most of them only for
 * their range and style (`peek`)
 */
type Get = (index: number) => RecordItem | null | Promise<RecordItem | null>;

/** What `peek` tells of an item: its range holds the offset (and it isn't computed), it's holds-at */
const HOLDS = 1;
const HOLDS_AT = 2;
/** An item's HOLDS and HOLDS_AT from its bytes; -1 past the items */
type Peek = (index: number, offset: number) => number | Promise<number>;

interface Page {
  b: Uint8Array;
  items: (RecordItem | undefined)[];
}

function u48At(b: Uint8Array, at: number): number {
  let v = 0;
  for (let i = 5; i >= 0; i--) v = v * 256 + b[at + i];
  return v;
}

function pagedItems(record: RecordView): { get: Get; peek: Peek } {
  const loaded = new Map<number, Page>();
  const loading = new Map<number, Promise<Page>>();
  const load = async (p: number, t: RecordTrailer): Promise<Page> => {
    const n = Math.min(PAGE, t.itemCount - p * PAGE);
    const b = await record.read(t.itemsOffset + p * PAGE * ITEM_SIZE, n * ITEM_SIZE);
    const page: Page = { b, items: [] };
    loaded.set(p, page);
    return page;
  };
  const pageOf = (index: number, t: RecordTrailer): Page | Promise<Page> => {
    const p = Math.floor(index / PAGE);
    const page = loaded.get(p);
    if (page) return page;
    let wait = loading.get(p);
    if (!wait) {
      wait = load(p, t);
      loading.set(p, wait);
    }
    return wait;
  };
  const itemIn = (page: Page, index: number, t: RecordTrailer): RecordItem | null => {
    const k = index % PAGE;
    if ((k + 1) * ITEM_SIZE > page.b.byteLength) return null;
    return (page.items[k] ??= recordItemOf(page.b, k * ITEM_SIZE, t));
  };
  const peekIn = (page: Page, index: number, offset: number): number => {
    const at = (index % PAGE) * ITEM_SIZE;
    const b = page.b;
    if (at + ITEM_SIZE > b.byteLength) return -1;
    const style = b[at + 14] | (b[at + 15] << 8);
    const start = u48At(b, at + 2);
    let f = (style & FIELD_STYLE.holdsAt) !== 0 ? HOLDS_AT : 0;
    if (
      (style & FIELD_STYLE.computed) === 0 &&
      offset >= start &&
      offset < start + u48At(b, at + 8)
    )
      f |= HOLDS;
    return f;
  };
  return {
    get: (index: number) => {
      const t = record.trailer;
      if (!t || index >= t.itemCount) return null;
      const page = pageOf(index, t);
      return page instanceof Promise
        ? page.then(pg => itemIn(pg, index, t))
        : itemIn(page, index, t);
    },
    peek: (index: number, offset: number) => {
      const t = record.trailer;
      if (!t || index >= t.itemCount) return -1;
      const page = pageOf(index, t);
      return page instanceof Promise
        ? page.then(pg => peekIn(pg, index, offset))
        : peekIn(page, index, offset);
    },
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
  items: { get: Get; peek: Peek },
  item: RecordItem,
  offset: number,
  depth: number
): Promise<Found | null> {
  const holds =
    !isComputedField(item) && offset >= item.offset && offset < item.offset + item.length;
  const self = holds ? { path: [], length: item.length } : null;
  if (!isContainer(item) || item.count === 0 || depth >= 4096) return self;
  const { get, peek } = items;
  // An array the reader read in sequence, with no field read at an offset inside: its items are
  // in the input's order, side by side, and the one holding the offset is found by a binary
  // search. A list made after the read (a synthetic one) is in its own order, and is looked
  // through in turn below
  if (item.kind === 'array' && !holdsAt(item) && (item.flags & FLAG.synthetic) === 0) {
    let lo = 0;
    let hi = item.count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let c = get(item.first + mid);
      if (c instanceof Promise) c = await c;
      if (!c) break;
      if (offset < c.offset) hi = mid - 1;
      else if (offset >= c.offset + c.length) lo = mid + 1;
      else
        return under(
          mid,
          (await fieldPath(items, c, offset, depth + 1)) ?? { path: [], length: c.length }
        );
    }
    return self;
  }
  // A child whose own range holds the offset; among bit fields, the one of fewest bits that has
  // bits in the byte
  for (let k = 0; k < item.count; k++) {
    let f = peek(item.first + k, offset);
    if (f instanceof Promise) f = await f;
    if (f < 0) return self;
    if (f & HOLDS) {
      let c = get(item.first + k);
      if (c instanceof Promise) c = await c;
      if (!c) return self;
      if (!isBitField(c)) {
        const below = await fieldPath(items, c, offset, depth + 1);
        return under(k, below ?? { path: [], length: c.length });
      }
      let pick = -1;
      let fewest = Infinity;
      for (let j = k; j < item.count; j++) {
        let b = j === k ? c : get(item.first + j);
        if (b instanceof Promise) b = await b;
        if (!b) break;
        if (!isBitField(b) || offset < b.offset || offset >= b.offset + b.length) continue;
        if (bitsInByte(b, offset) && fieldBitCount(b.style) < fewest) {
          pick = j;
          fewest = fieldBitCount(b.style);
        }
      }
      if (pick < 0) return self ?? { path: [], length: c.length };
      const picked = await get(item.first + pick);
      return { path: [pick], length: picked?.length ?? c.length };
    }
  }
  // Else inside a child that holds a field read at an offset: the smallest field any of them holds
  let best: Found | null = null;
  if (holdsAt(item)) {
    for (let k = 0; k < item.count; k++) {
      let f = peek(item.first + k, offset);
      if (f instanceof Promise) f = await f;
      if (f < 0) break;
      if (!(f & HOLDS_AT)) continue;
      let c = get(item.first + k);
      if (c instanceof Promise) c = await c;
      if (!c) break;
      const below = await fieldPath(items, c, offset, depth + 1);
      if (below && (!best || below.length < best.length)) best = under(k, below);
      // Nothing holding the byte is smaller than the byte
      if (best && best.length <= 1) break;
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
  const items = pagedItems(record);
  if ((item.flags & FLAG.synthetic) !== 0) {
    const fields = t.format === FORMAT.fields;
    let found: RecordItem | null = null;
    for (let k = 0; k < (fields ? item.count : Math.min(item.count, 256)) && !found; k++) {
      const c = fields ? await items.get(item.first + k) : await itemAt(record, item.first + k);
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
    const below = await fieldPath(items, item, offset, 0);
    if (below === null) return path.length ? path : null;
    return [...path, ...below.path];
  }
  const below = await walkDown(record, items, item, offset, item.offset + item.length, {
    left: BLOCK_LOOK,
  });
  return [...path, ...below.path];
}

/** Items looked at, at most, in the block's containers during one walk */
const BLOCK_LOOK = 65536;

/** A path to an item holding the offset, and that item's length */
interface Hit {
  path: number[];
  size: number;
}

/** `a` is the better hit: its item smaller, or as small and deeper */
const better = (a: Hit, b: Hit | null) =>
  !b || a.size < b.size || (a.size === b.size && a.path.length > b.path.length);

/**
 * The path below `item` (which holds `offset`) to the smallest item holding it: the search of each
 * container's children, then, when it finds none, a look at them (`inBlock`). `inputEnd`: the
 * root's end, past which an item's range is the record's block
 */
async function walkDown(
  record: RecordView,
  items: { get: Get },
  item: RecordItem,
  offset: number,
  inputEnd: number,
  budget: { left: number }
): Promise<Hit> {
  const path: number[] = [];
  for (let depth = 0; depth < 4096 && isContainer(item) && item.count > 0; depth++) {
    // The last child that starts at or before the offset
    let lo = 0;
    let hi: number = item.count - 1;
    let found: { k: number; it: RecordItem } | null = null;
    while (lo <= hi) {
      const mid: number = (lo + hi) >> 1;
      const c = await itemAt(record, item.first + mid);
      if (!c) return { path, size: item.length };
      if (startOf(c) <= offset) {
        found = { k: mid, it: c };
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (!found || offset >= found.it.offset + found.it.length) {
      const below = await inBlock(record, items, item, offset, inputEnd, budget);
      if (below && below.size <= item.length)
        return { path: [...path, ...below.path], size: below.size };
      return { path, size: item.length };
    }
    path.push(found.k);
    item = found.it;
  }
  return { path, size: item.length };
}

const holds = (it: RecordItem, offset: number) =>
  offset >= it.offset && offset < it.offset + it.length;

/**
 * The child of `item` that holds `offset`, by a binary search, when its children's ranges are in
 * the input in its order (its first and last are in the input, the first not after the last).
 * Null when they aren't, or when none found holds it
 */
async function inOrder(
  items: { get: Get },
  item: RecordItem,
  offset: number,
  inputEnd: number,
  budget: { left: number }
): Promise<{ k: number; it: RecordItem } | null> {
  if (item.count < 2) return null;
  const inInput = (c: RecordItem | null): c is RecordItem =>
    !!c && c.length > 0 && c.offset + c.length <= inputEnd;
  const first = await items.get(item.first);
  const last = await items.get(item.first + item.count - 1);
  if (!inInput(first) || !inInput(last) || first.offset > last.offset) return null;
  let lo = 0;
  let hi = item.count - 1;
  let found: { k: number; it: RecordItem } | null = null;
  while (lo <= hi && budget.left > 0) {
    budget.left--;
    const mid = (lo + hi) >> 1;
    const c = await items.get(item.first + mid);
    if (!c) return null;
    if (c.offset <= offset) {
      found = { k: mid, it: c };
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found && holds(found.it, offset) ? found : null;
}

/**
 * The best path through `item`'s children to an item holding `offset`: a child that holds it is
 * walked down, a container whose range is in the block is looked inside. Children in the input's
 * order are searched; others are looked through in turn. Null when none leads to one
 */
async function inBlock(
  record: RecordView,
  items: { get: Get },
  item: RecordItem,
  offset: number,
  inputEnd: number,
  budget: { left: number }
): Promise<Hit | null> {
  const sorted = await inOrder(items, item, offset, inputEnd, budget);
  if (sorted) {
    const below = await walkDown(record, items, sorted.it, offset, inputEnd, budget);
    return { path: [sorted.k, ...below.path], size: below.size };
  }
  let best: Hit | null = null;
  const n = Math.min(item.count, PAGE);
  for (let k = 0; k < n && budget.left > 0; k++) {
    budget.left--;
    const c = await items.get(item.first + k);
    if (!c) break;
    let below: Hit | null = null;
    if (holds(c, offset)) below = await walkDown(record, items, c, offset, inputEnd, budget);
    else if (isContainer(c) && c.offset >= inputEnd)
      below = await inBlock(record, items, c, offset, inputEnd, budget);
    if (below) {
      const hit = { path: [k, ...below.path], size: below.size };
      if (better(hit, best)) best = hit;
    }
  }
  return best;
}
