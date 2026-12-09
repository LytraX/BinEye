import {
  decodeItem,
  decodeTrailer,
  friendlyPath,
  ITEM_SIZE,
  keyRange,
  normalizedPath,
  TRAILER_SIZE,
  unescapeJson,
} from './record';

const enc = new TextEncoder();

// {"a":[1,2]}: the array's two items close first (0, 1), then the root's member (2), the root (3).
// The layout by hand, from record.h's table
function record(): Uint8Array {
  const src = enc.encode('{"a":[1,2]}');
  const items = [
    { kind: 3, flags: 8, offset: 6, length: 1, count: 0, first: 0, kd: 0, kl: 0 },
    { kind: 3, flags: 8, offset: 8, length: 1, count: 0, first: 0, kd: 0, kl: 0 },
    { kind: 5, flags: 0, offset: 5, length: 5, count: 2, first: 0, kd: 4, kl: 3 },
    { kind: 6, flags: 0, offset: 0, length: 11, count: 1, first: 2, kd: 0, kl: 0 },
  ];
  const out = new Uint8Array(src.length + items.length * ITEM_SIZE + TRAILER_SIZE);
  out.set(src);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const at = src.length + i * ITEM_SIZE;
    out[at] = it.kind;
    out[at + 1] = it.flags;
    v.setUint32(at + 2, it.offset, true);
    v.setUint32(at + 8, it.length, true);
    v.setUint32(at + 16, it.count, true);
    v.setUint32(at + 20, it.first, true);
    v.setUint32(at + 24, it.kd, true);
    v.setUint32(at + 28, it.kl, true);
  });
  const t = src.length + items.length * ITEM_SIZE;
  out.set(enc.encode('BMR1'), t);
  v.setUint16(t + 4, 1, true);
  v.setUint16(t + 6, 1, true);
  v.setUint32(t + 8, 4, true);
  v.setUint32(t + 16, 3, true);
  v.setUint32(t + 24, src.length, true);
  v.setUint32(t + 32, 2, true);
  return out;
}

describe('the record layout', () => {
  it('reads the trailer and the items', () => {
    const r = record();
    const t = decodeTrailer(r.subarray(r.length - TRAILER_SIZE));
    expect(t).toEqual({
      declared: null,
      format: 1,
      documents: 1,
      itemCount: 4,
      root: 3,
      itemsOffset: 11,
      maxDepth: 2,
      flags: 0,
      // Strict JSON, no comment table, layout 1
      dialect: 0,
      comments: 0,
      version: 1,
      // HTML's parse errors (none outside HTML)
      htmlErrors: 0,
      // A Fields record's names and tables (none outside format 8)
      namesAt: 0,
      tablesAt: 0,
      tables: 0,
    });
    const root = decodeItem(r, 11 + 3 * ITEM_SIZE);
    expect(root).toMatchObject({ kind: 'object', offset: 0, length: 11, count: 1, first: 2 });
    const arr = decodeItem(r, 11 + root.first * ITEM_SIZE);
    expect(arr).toMatchObject({ kind: 'array', count: 2, first: 0 });
    expect(keyRange(arr)).toEqual({ offset: 1, length: 3 });
    expect(new TextDecoder().decode(r.subarray(1, 4))).toBe('"a"');
    expect(decodeItem(r, 11 + ITEM_SIZE)).toMatchObject({ kind: 'number', offset: 8, length: 1 });
  });

  it('refuses what isn\u2019t a trailer', () => {
    expect(decodeTrailer(new Uint8Array(64))).toBeNull();
    expect(decodeTrailer(new Uint8Array(10))).toBeNull();
  });

  it('unescapes JSON strings as the engine does', () => {
    expect(unescapeJson(enc.encode('"a\\n\\u00e9\\ud83d\\ude00"'))).toBe('a\né😀');
    expect(unescapeJson(enc.encode('"\\ud800x"'))).toBe('\uFFFDx');
    expect(unescapeJson(enc.encode('"\\"\\\\\\/\\b\\f\\r\\t"'))).toBe('"\\/\b\f\r\t');
    // Cut short: as far as it goes
    expect(unescapeJson(enc.encode('"abc\\u00'), false)).toBe('abc\uFFFD');
    expect(unescapeJson(enc.encode('"ends with a quote\\"'), false)).toBe('ends with a quote"');
  });

  it('writes normalized paths (RFC 9535 2.7)', () => {
    expect(normalizedPath([])).toBe('$');
    expect(normalizedPath([{ name: 'users' }, { index: 3 }, { name: 'name' }])).toBe(
      "$['users'][3]['name']"
    );
    // RFC 9535 2.7's escapes: ' and \ and the controls, b f n r t in short, others \u00xx
    expect(normalizedPath([{ name: "it's \\ a\u000b\n" }])).toBe("$['it\\'s \\\\ a\\u000b\\n']");
    expect(normalizedPath([{ name: '"é' }])).toBe("$['\"é']");
  });

  it('writes the friendlier path a click makes', () => {
    expect(friendlyPath([{ name: 'users' }, { index: 3 }, { name: 'name' }])).toBe(
      '$.users[3].name'
    );
    expect(friendlyPath([{ name: 'a b' }, { name: '1x' }, { name: 'ελ' }])).toBe(
      "$['a b']['1x'].ελ"
    );
  });
});
