import {
  decodeTrailer,
  FIELD_STYLE,
  FLAG,
  recordItemOf,
  FIELD_TYPE,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import { deepestPath } from './locate';
import type { RecordView } from './use-record';

/**
 * A Fields record shaped as Read PQ key's: the computed `k` and `parameter_set` first (their ranges
 * in the block after the input), then `t_hat` (bytes 0..3) and `rho` (bytes 4..5) of a six-byte
 * input. As a query's (`$.*`), its root is the synthetic list of the four matches instead: an array
 * with no bytes of its own
 */
function pqLikeRecord(query = false): Uint8Array {
  const input = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const names = new TextEncoder().encode('"k""t_hat""rho""parameter_set"');
  const namesAt = input.length;
  const tablesAt = namesAt + names.length;
  const computedAt = tablesAt;
  const itemsOffset = computedAt + 16;
  const items = new Uint8Array(5 * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  const item = (
    i: number,
    kind: number,
    style: number,
    offset: number,
    length: number,
    key: [number, number] | null,
    count = 0,
    flags = 0
  ) => {
    const at = i * ITEM_SIZE;
    items[at] = kind;
    items[at + 1] = flags;
    iv.setUint32(at + 2, offset, true);
    iv.setUint32(at + 8, length, true);
    iv.setUint16(at + 14, style, true);
    iv.setUint32(at + 16, count, true);
    if (key) {
      iv.setUint32(at + 24, key[0], true);
      iv.setUint32(at + 28, key[1], true);
    }
  };
  item(0, 3, FIELD_TYPE.i64le | FIELD_STYLE.computed, computedAt, 8, [0, 3], 0, FLAG.integer);
  item(1, 3, FIELD_TYPE.i64le | FIELD_STYLE.computed, computedAt + 8, 8, [15, 15], 0, FLAG.integer);
  item(2, 4, FIELD_TYPE.bytes, 0, 4, [3, 7]);
  item(3, 4, FIELD_TYPE.bytes, 4, 2, [10, 5]);
  if (query) item(4, 5, 0, 0, 0, null, 4, FLAG.synthetic);
  else item(4, 6, 0, 0, input.length, null, 4);
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, 5, true);
  tv.setUint32(16, 4, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, namesAt, true);
  tv.setUint32(48, tablesAt, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(input);
  all.set(names, namesAt);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

function viewOf(rec: Uint8Array): RecordView {
  const trailer = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
  return {
    trailer,
    read: (offset: number, n: number) => Promise.resolve(rec.slice(offset, offset + n)),
  } as unknown as RecordView;
}

describe('the deepest row of a Fields record', () => {
  const view = viewOf(pqLikeRecord());

  it('finds the field whose bytes hold the offset, past a computed value listed first', async () => {
    expect(await deepestPath(view, 0)).toEqual([2]);
    expect(await deepestPath(view, 3)).toEqual([2]);
    expect(await deepestPath(view, 4)).toEqual([3]);
    expect(await deepestPath(view, 5)).toEqual([3]);
  });

  it('gives nothing outside the input', async () => {
    expect(await deepestPath(view, 6)).toBeNull();
  });
});

describe("a query's matches over a Fields record", () => {
  const rec = pqLikeRecord(true);
  const view = viewOf(rec);

  it('keeps the root synthetic and an integer an integer, as the engine reads them', () => {
    const t = view.trailer;
    if (!t) throw new Error('no trailer');
    const root = recordItemOf(rec, t.itemsOffset + t.root * ITEM_SIZE, t);
    expect(root.kind).toBe('array');
    expect(root.flags & FLAG.synthetic).toBe(FLAG.synthetic);
    const k = recordItemOf(rec, t.itemsOffset, t);
    expect(k.flags & FLAG.integer).toBe(FLAG.integer);
  });

  it('finds the match whose bytes hold the offset', async () => {
    expect(await deepestPath(view, 1)).toEqual([2]);
    expect(await deepestPath(view, 4)).toEqual([3]);
    expect(await deepestPath(view, 6)).toBeNull();
  });
});

/**
 * A Fields record shaped as a ZIP's (no names): a 20-byte input whose root holds `cd`, an array read
 * at 10 (bytes 10..19) of two entries; each entry is 5 bytes there, and its `local` struct is read
 * at an offset before the directory (0..4 and 5..9), with one 5-byte field. The containers that
 * hold a field read at an offset are marked so, as the engine's writer marks them
 */
function zipLikeRecord(): Uint8Array {
  const input = new Uint8Array(20);
  const at = FIELD_STYLE.at;
  const holds = FIELD_STYLE.holdsAt;
  // kind, style, offset, length, count, first
  const list: [number, number, number, number, number, number][] = [
    [4, FIELD_TYPE.bytes, 0, 5, 0, 0], // 0: entry 0's local.signature
    [4, FIELD_TYPE.bytes, 5, 5, 0, 0], // 1: entry 1's local.signature
    [4, FIELD_TYPE.bytes, 10, 5, 0, 0], // 2: entry 0's name
    [6, at, 0, 5, 1, 0], // 3: entry 0's local
    [4, FIELD_TYPE.bytes, 15, 5, 0, 0], // 4: entry 1's name
    [6, at, 5, 5, 1, 1], // 5: entry 1's local
    [6, holds, 10, 5, 2, 2], // 6: entry 0
    [6, holds, 15, 5, 2, 4], // 7: entry 1
    [5, at | holds, 10, 10, 2, 6], // 8: cd
    [6, holds, 0, 20, 1, 8], // 9: the root
  ];
  const items = new Uint8Array(list.length * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  list.forEach(([kind, style, offset, length, count, first], i) => {
    const p = i * ITEM_SIZE;
    items[p] = kind;
    iv.setUint32(p + 2, offset, true);
    iv.setUint32(p + 8, length, true);
    iv.setUint16(p + 14, style, true);
    iv.setUint32(p + 16, count, true);
    iv.setUint32(p + 20, first, true);
  });
  const itemsOffset = input.length;
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, list.length, true);
  tv.setUint32(16, list.length - 1, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, input.length, true);
  tv.setUint32(48, input.length, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

describe('a Fields record whose fields are read at offsets outside their parents', () => {
  const view = viewOf(zipLikeRecord());

  it('finds a field read at an offset, through the containers marked as holding one', async () => {
    // Entry 0's local header (bytes 0..4), entry 1's (5..9): outside the directory's range
    expect(await deepestPath(view, 2)).toEqual([0, 0, 1, 0]);
    expect(await deepestPath(view, 7)).toEqual([0, 1, 1, 0]);
  });

  it('finds a field by its range as before', async () => {
    expect(await deepestPath(view, 12)).toEqual([0, 0, 0]);
    expect(await deepestPath(view, 19)).toEqual([0, 1, 0]);
  });
});

/**
 * A Fields record shaped as a PE's (no names): a 30-byte input whose root holds `headers` (bytes
 * 0..1) with a section's `data` read at 10 (bytes 10..29), then `imports` (bytes 2..3) with a DLL's
 * `name` read at 14 (bytes 14..15), inside that section's data. Both containers hold a field read
 * at an offset, and the two fields overlap
 */
function peLikeRecord(): Uint8Array {
  const at = FIELD_STYLE.at;
  const holds = FIELD_STYLE.holdsAt;
  // kind, style, offset, length, count, first
  const list: [number, number, number, number, number, number][] = [
    [4, FIELD_TYPE.bytes | at, 10, 20, 0, 0], // 0: the section's data
    [4, FIELD_TYPE.bytes | at, 14, 2, 0, 0], // 1: the DLL's name
    [6, holds, 0, 2, 1, 0], // 2: headers
    [6, holds, 2, 2, 1, 1], // 3: imports
    [6, holds, 0, 30, 2, 2], // 4: the root
  ];
  const items = new Uint8Array(list.length * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  list.forEach(([kind, style, offset, length, count, first], i) => {
    const p = i * ITEM_SIZE;
    items[p] = kind;
    iv.setUint32(p + 2, offset, true);
    iv.setUint32(p + 8, length, true);
    iv.setUint16(p + 14, style, true);
    iv.setUint32(p + 16, count, true);
    iv.setUint32(p + 20, first, true);
  });
  const itemsOffset = 30;
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, list.length, true);
  tv.setUint32(16, list.length - 1, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, 30, true);
  tv.setUint32(48, 30, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

describe('fields read at offsets that overlap', () => {
  const view = viewOf(peLikeRecord());

  it("finds the smallest of them: a DLL's name inside its section's data", async () => {
    expect(await deepestPath(view, 14)).toEqual([1, 0]);
    expect(await deepestPath(view, 15)).toEqual([1, 0]);
  });

  it("finds the section's data where nothing smaller holds the byte", async () => {
    expect(await deepestPath(view, 10)).toEqual([0, 0]);
    expect(await deepestPath(view, 16)).toEqual([0, 0]);
    expect(await deepestPath(view, 29)).toEqual([0, 0]);
  });
});

/**
 * A Fields record of integers read as bit fields, as Read format writes them: `characteristics` as
 * in pe-x64.dll's first section header (0x22c: `20 flags; 4 align; 8 memory;` of a u32le, each bit
 * field's range the whole bytes that hold its bits), then a big-endian `u16be y { 4 low; 12 high;
 * }` at 0x230
 */
function bitFieldsRecord(): Uint8Array {
  const bits = FIELD_STYLE.bits;
  // kind, style, offset, length, count or [shift, bits], first
  const list: [number, number, number, number, number | [number, number], number][] = [
    [3, FIELD_TYPE.u32le | bits, 0x22c, 4, [0, 20], 0], // 0: flags
    [3, FIELD_TYPE.u8 | bits, 0x22e, 1, [4, 4], 0], // 1: align
    [3, FIELD_TYPE.u8 | bits, 0x22f, 1, [0, 8], 0], // 2: memory
    [3, FIELD_TYPE.u8 | bits, 0x231, 1, [0, 4], 0], // 3: y.low
    [3, FIELD_TYPE.u16be | bits, 0x230, 2, [4, 12], 0], // 4: y.high
    [6, 0, 0x22c, 4, 3, 0], // 5: characteristics
    [6, 0, 0x230, 2, 2, 3], // 6: y
    [6, 0, 0x22c, 6, 2, 5], // 7: the root
  ];
  const items = new Uint8Array(list.length * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  list.forEach(([kind, style, offset, length, count, first], i) => {
    const p = i * ITEM_SIZE;
    items[p] = kind;
    iv.setUint32(p + 2, offset, true);
    iv.setUint32(p + 8, length, true);
    iv.setUint16(p + 14, style, true);
    if (typeof count === 'number') {
      iv.setUint32(p + 16, count, true);
      iv.setUint32(p + 20, first, true);
    } else {
      items[p + 20] = count[0];
      items[p + 21] = count[1];
    }
  });
  const end = 0x232;
  const all = new Uint8Array(end + items.length + TRAILER_SIZE);
  all.set(items, end);
  const tv = new DataView(all.buffer, end + items.length);
  all.set(new TextEncoder().encode('BMR1'), end + items.length);
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, list.length, true);
  tv.setUint32(16, list.length - 1, true);
  tv.setUint32(24, end, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, end, true);
  tv.setUint32(48, end, true);
  return all;
}

describe('bit fields, whose ranges overlap', () => {
  const view = viewOf(bitFieldsRecord());

  it('finds the bit field with bits in the byte: flags, align, memory', async () => {
    expect(await deepestPath(view, 0x22c)).toEqual([0, 0]);
    expect(await deepestPath(view, 0x22d)).toEqual([0, 0]);
    expect(await deepestPath(view, 0x22e)).toEqual([0, 1]);
    expect(await deepestPath(view, 0x22f)).toEqual([0, 2]);
  });

  it("reads a big-endian integer's bytes from its highest", async () => {
    expect(await deepestPath(view, 0x230)).toEqual([1, 1]);
    expect(await deepestPath(view, 0x231)).toEqual([1, 0]);
  });
});

/**
 * A Fields record shaped as Read format's errors: a list with no bytes of its own (synthetic) of
 * errors in the order the parse met them, each its range in the input with a computed `message`
 * (its words in the block after the input). `ranges` are the errors' [offset, length], in order
 */
function errorsRecord(inputSize: number, ranges: [number, number][]): Uint8Array {
  const n = ranges.length;
  const names = new TextEncoder().encode('"message"');
  const namesAt = inputSize;
  const blockAt = namesAt + names.length;
  const itemsOffset = blockAt + n;
  const items = new Uint8Array((2 * n + 1) * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  const put = (
    i: number,
    kind: number,
    style: number,
    offset: number,
    length: number,
    count: number,
    first: number,
    flags = 0,
    key: [number, number] | null = null
  ) => {
    const p = i * ITEM_SIZE;
    items[p] = kind;
    items[p + 1] = flags;
    iv.setUint32(p + 2, offset, true);
    iv.setUint32(p + 8, length, true);
    iv.setUint16(p + 14, style, true);
    iv.setUint32(p + 16, count, true);
    iv.setUint32(p + 20, first, true);
    if (key) {
      iv.setUint32(p + 24, key[0], true);
      iv.setUint32(p + 28, key[1], true);
    }
  };
  // The messages (one byte of words each), then the errors, then the list
  ranges.forEach((_, k) =>
    put(k, 4, FIELD_TYPE.utf8 | FIELD_STYLE.computed, blockAt + k, 1, 0, 0, 0, [0, 9])
  );
  ranges.forEach(([offset, length], k) => put(n + k, 6, 0, offset, length, 1, k));
  put(2 * n, 5, 0, 0, 0, n, n, FLAG.synthetic);
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, 2 * n + 1, true);
  tv.setUint32(16, 2 * n, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, namesAt, true);
  tv.setUint32(48, blockAt, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(names, namesAt);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

describe("Read format's errors, in the order the parse met them", () => {
  it('finds an error earlier in the file listed after one at its end', async () => {
    const view = viewOf(
      errorsRecord(100, [
        [90, 10],
        [10, 5],
      ])
    );
    expect(await deepestPath(view, 12)).toEqual([1]);
    expect(await deepestPath(view, 95)).toEqual([0]);
    expect(await deepestPath(view, 50)).toBeNull();
  });

  it('finds an error past the first 256, the list in reverse order', async () => {
    const ranges: [number, number][] = [];
    for (let k = 0; k < 300; k++) ranges.push([(299 - k) * 10, 10]);
    const view = viewOf(errorsRecord(3000, ranges));
    expect(await deepestPath(view, 5)).toEqual([299]);
    expect(await deepestPath(view, 2995)).toEqual([0]);
  });
});

/**
 * A Fields record shaped as a symbol table's (no names): `symbols`, an array of `n` 8-byte entries
 * at 0, each with its `name` read at an offset past the table (8n + i * nameLength). The names come
 * first in the items, then the entries, the array and the root, as the engine's writer puts a
 * container after its children
 */
function symbolsLikeRecord(n: number, nameLength: number): Uint8Array {
  const at = FIELD_STYLE.at;
  const holds = FIELD_STYLE.holdsAt;
  const count = 2 * n + 2;
  const items = new Uint8Array(count * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  const put = (
    i: number,
    kind: number,
    style: number,
    offset: number,
    length: number,
    children = 0,
    first = 0
  ) => {
    const p = i * ITEM_SIZE;
    items[p] = kind;
    iv.setUint32(p + 2, offset, true);
    iv.setUint32(p + 8, length, true);
    iv.setUint16(p + 14, style, true);
    iv.setUint32(p + 16, children, true);
    iv.setUint32(p + 20, first, true);
  };
  for (let i = 0; i < n; i++) {
    put(i, 4, FIELD_TYPE.bytes | at, 8 * n + i * nameLength, nameLength);
    put(n + i, 6, holds, 8 * i, 8, 1, i);
  }
  put(2 * n, 5, holds, 0, 8 * n, n, n);
  const size = 8 * n + n * nameLength;
  put(2 * n + 1, 6, holds, 0, size, 1, 2 * n);
  const itemsOffset = size;
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 2, true);
  tv.setUint16(6, FORMAT.fields, true);
  tv.setUint32(8, count, true);
  tv.setUint32(16, count - 1, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  tv.setUint32(40, size, true);
  tv.setUint32(48, size, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

/** A view that counts its reads: each is a request to the engine */
function countedViewOf(rec: Uint8Array): { view: RecordView; reads: () => number } {
  let reads = 0;
  const view = viewOf(rec);
  return {
    view: {
      ...view,
      trailer: view.trailer,
      read: (o: number, k: number) => (reads++, view.read(o, k)),
    },
    reads: () => reads,
  };
}

describe('a walk through many fields read at offsets', () => {
  it('reads the items in few requests when it looks through every entry', async () => {
    const n = 20000;
    const { view, reads } = countedViewOf(symbolsLikeRecord(n, 2));
    // The 12,345th entry's name: every entry is looked inside, as one of a later entry's could be
    // smaller; 40,002 items
    expect(await deepestPath(view, 8 * n + 12345 * 2 + 1)).toEqual([0, 12345, 0]);
    expect(reads()).toBeLessThanOrEqual(12);
  });

  it('stops at a field of one byte, as nothing holding the byte is smaller', async () => {
    const n = 20000;
    const { view, reads } = countedViewOf(symbolsLikeRecord(n, 1));
    expect(await deepestPath(view, 8 * n + 5)).toEqual([0, 5, 0]);
    // The root, the entries' six pages (each entry's own range is looked at first), then the
    // names' first page only: a walk to the end would read four more
    expect(reads()).toBeLessThanOrEqual(8);
  });
});

/**
 * A record shaped as Parse media's: a 12-byte input; the root's members are named sections whose
 * own ranges are in the block after it (`format`, `pictures`, `structure`); `pictures` names bytes
 * 4..11 once, and `structure` holds nodes 0..3 and 4..11, the second with its named `children`
 * (in the block too) of 4..5 and 6..11
 */
function mediaLikeRecord(): Uint8Array {
  const input = new Uint8Array(12);
  const block = new TextEncoder().encode('"jpeg"[][]{}[]"x"');
  const itemsOffset = input.length + block.length;
  const n = 10;
  const items = new Uint8Array(n * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  // kind: 4 string, 5 array, 6 object
  const item = (i: number, kind: number, offset: number, length: number, count = 0, first = 0) => {
    const at = i * ITEM_SIZE;
    items[at] = kind;
    iv.setUint32(at + 2, offset, true);
    iv.setUint32(at + 8, length, true);
    iv.setUint32(at + 16, count, true);
    iv.setUint32(at + 20, first, true);
  };
  item(0, 6, 0, 12, 3, 1);
  item(1, 4, 12, 6);
  item(2, 5, 18, 2, 1, 4);
  item(3, 5, 20, 2, 2, 5);
  item(4, 6, 4, 8);
  item(5, 6, 0, 4);
  item(6, 6, 4, 8, 1, 7);
  item(7, 5, 24, 2, 2, 8);
  item(8, 6, 4, 2);
  item(9, 6, 6, 6);
  const t = new Uint8Array(TRAILER_SIZE);
  const tv = new DataView(t.buffer);
  t.set(new TextEncoder().encode('BMR1'));
  tv.setUint16(4, 1, true);
  tv.setUint16(6, FORMAT.json, true);
  tv.setUint32(8, n, true);
  tv.setUint32(16, 0, true);
  tv.setUint32(24, itemsOffset, true);
  tv.setUint32(36, TRAILER_SCATTERED, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all.set(block, input.length);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

describe("a record whose sections' ranges are in its block (Parse media's)", () => {
  const view = viewOf(mediaLikeRecord());

  it('finds the deepest node through the named sections, not the root', async () => {
    expect(await deepestPath(view, 1)).toEqual([2, 0]);
    expect(await deepestPath(view, 4)).toEqual([2, 1, 0, 0]);
    expect(await deepestPath(view, 7)).toEqual([2, 1, 0, 1]);
  });

  it('takes the longest path: the structure node, not the section that names its bytes once', async () => {
    // pictures/0 holds byte 11 too, a level less deep
    expect(await deepestPath(view, 11)).toEqual([2, 1, 0, 1]);
  });

  it('gives nothing outside the root', async () => {
    expect(await deepestPath(view, 12)).toBeNull();
  });
});
