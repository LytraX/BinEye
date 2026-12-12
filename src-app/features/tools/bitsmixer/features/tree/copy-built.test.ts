import {
  FORMAT,
  ITEM_SIZE,
  STYLE,
  TRAILER_SCATTERED,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { builtJson } from './copy';

const enc = new TextEncoder();
const K = { true: 2, number: 3, string: 4, array: 5, object: 6 };

interface Item {
  kind: number;
  offset: number;
  length: number;
  count?: number;
  first?: number;
  key?: { offset: number; length: number };
  style?: number;
}

/** A built record: the source (the input, then the block), the items, the root last */
function built(source: Uint8Array, items: Item[], format: number) {
  const out = new Uint8Array(source.length + items.length * ITEM_SIZE);
  out.set(source);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const at = source.length + i * ITEM_SIZE;
    out[at] = it.kind;
    v.setUint32(at + 2, it.offset, true);
    v.setUint32(at + 8, it.length, true);
    v.setUint16(at + 14, it.style ?? 0, true);
    v.setUint32(at + 16, it.count ?? 0, true);
    v.setUint32(at + 20, it.first ?? 0, true);
    if (it.key) {
      v.setUint32(at + 24, it.offset - it.key.offset, true);
      v.setUint32(at + 28, it.key.length, true);
    }
  });
  const trailer = {
    format,
    itemsOffset: source.length,
    flags: TRAILER_SCATTERED,
  } as RecordTrailer;
  const reads: number[] = [];
  const read = (offset: number, n: number) => {
    reads.push(n);
    return Promise.resolve(out.slice(offset, offset + n));
  };
  const root = {
    kind: (['array', 'object'] as const)[items[items.length - 1].kind - K.array],
    flags: 0,
    style: 0,
    format,
    offset: 0,
    length: items[items.length - 1].length,
    count: items[items.length - 1].count ?? 0,
    first: items[items.length - 1].first ?? 0,
    keyDelta: 0,
    keyLength: 0,
    keyOffset: 0,
    attrs: 0,
  };
  return { read, trailer, root, reads };
}

/**
 * Parse P-list's record of a 48-byte binary P-list, {"name": "Field Notes", "pages": [12, true, {}],
 * "empty": {}, "big": 18446744073709551615}: the input's bytes, then the block of names and scalars.
 * A named container's range is its two bytes in the block; pages's dict, an array's item, has its
 * range in the input
 */
function plistRecord(big = '18446744073709551615', style = 0) {
  const input = enc.encode('bplist00'.padEnd(48, '\0'));
  const block = `"name""Field Notes""pages"[]12true"empty"{}"big"${big}`;
  const source = new Uint8Array(input.length + block.length);
  source.set(input);
  source.set(enc.encode(block), input.length);
  const at = (s: string) => input.length + block.indexOf(s);
  const items: Item[] = [
    // 0..2: pages's items
    { kind: K.number, offset: at('12'), length: 2 },
    { kind: K.true, offset: at('true'), length: 4 },
    { kind: K.object, offset: 9, length: 3 },
    // 3..6: the root's members
    {
      kind: K.string,
      offset: at('"Field Notes"'),
      length: 13,
      key: { offset: at('"name"'), length: 6 },
    },
    {
      kind: K.array,
      offset: at('[]'),
      length: 2,
      count: 3,
      first: 0,
      key: { offset: at('"pages"'), length: 7 },
    },
    { kind: K.object, offset: at('{}'), length: 2, key: { offset: at('"empty"'), length: 7 } },
    {
      kind: K.number,
      offset: at(big),
      length: big.length,
      key: { offset: at('"big"'), length: 5 },
      style,
    },
    // 7: the root, the whole input
    { kind: K.object, offset: 0, length: input.length, count: 4, first: 3 },
  ];
  return built(source, items, FORMAT.plist);
}

describe('Copy as JSON of a built record', () => {
  it('writes JSON from the items, never the input’s bytes', async () => {
    const r = plistRecord();
    expect(await builtJson(r.read, r.trailer, r.root)).toBe(
      [
        '{',
        '  "name": "Field Notes",',
        '  "pages": [',
        '    12,',
        '    true,',
        '    {}',
        '  ],',
        '  "empty": {},',
        '  "big": 18446744073709551615',
        '}',
      ].join('\n')
    );
  });

  it('reads a container’s names and scalars at once', async () => {
    const r = plistRecord();
    await builtJson(r.read, r.trailer, r.root);
    // The root's items, its block, pages's items, pages's block
    expect(r.reads).toHaveLength(4);
  });

  it('refuses NaN and the infinities, as Format JSON does', async () => {
    const r = plistRecord('.nan', STYLE.nonFinite);
    expect(await builtJson(r.read, r.trailer, r.root)).toBe('nonFinite');
  });

  it('stops past the most it copies', async () => {
    const r = plistRecord();
    expect(await builtJson(r.read, r.trailer, r.root, 40)).toBe('tooLarge');
  });

  it('refuses a container too large to copy before reading its items', async () => {
    // 9 million items write at least 18 million characters, past the 16 MiB a copy takes
    const r = plistRecord();
    const huge = { ...r.root, kind: 'array' as const, count: 9_000_000 };
    expect(await builtJson(r.read, r.trailer, huge)).toBe('tooLarge');
    expect(r.reads).toEqual([]);
  });
});
