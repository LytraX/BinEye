/**
 * A record's facts in place of its bytes (task 124 fix 1): read from its last bytes (the trailer,
 * the root before it), and the texts the views, the strip and an op's input row show
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { i18n } from '@i18n';
import {
  decodeTrailer,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import { answerEnds } from '@/bitsmixer/features/text/use-line-index';
import { formatName, recordFactsOf } from './record-facts';
import { recordChipText, recordLineText } from './record-in-view';

const enc = new TextEncoder();
const KIND = { number: 3, string: 4, array: 5, object: 6 };

interface Item {
  kind: number;
  offset: number;
  length: number;
  count?: number;
  first?: number;
  flags?: number;
}

/**
 * A record by hand, from record.h's layout: the source, the items, the trailer. `root`: its index
 * (the last item when not given)
 */
function record(source: string, items: Item[], format: number, root = items.length - 1) {
  const src = enc.encode(source);
  const out = new Uint8Array(src.length + items.length * ITEM_SIZE + TRAILER_SIZE);
  out.set(src);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const at = src.length + i * ITEM_SIZE;
    out[at] = it.kind;
    out[at + 1] = it.flags ?? 0;
    v.setUint32(at + 2, it.offset, true);
    v.setUint32(at + 8, it.length, true);
    v.setUint32(at + 16, it.count ?? 0, true);
    v.setUint32(at + 20, it.first ?? 0, true);
  });
  const t = src.length + items.length * ITEM_SIZE;
  out.set(enc.encode('BMR1'), t);
  v.setUint16(t + 4, format === FORMAT.json ? 1 : 2, true);
  v.setUint16(t + 6, format, true);
  v.setBigUint64(t + 8, BigInt(items.length), true);
  v.setBigUint64(t + 16, BigInt(root), true);
  v.setBigUint64(t + 24, BigInt(src.length), true);
  v.setUint32(t + 32, 2, true);
  if (format === FORMAT.yaml) v.setUint32(t + 40, 1, true);
  return { bytes: out, source: src.length };
}

/** The last 96 bytes, as the hook reads them */
const tail = (b: Uint8Array) => b.subarray(Math.max(0, b.length - TRAILER_SIZE - ITEM_SIZE));

// {"a":[1,2]}: the two numbers, the array, the root
const JSON_SRC = '{"a":[1,2]}';
const jsonItems: Item[] = [
  { kind: KIND.number, offset: 6, length: 1 },
  { kind: KIND.number, offset: 8, length: 1 },
  { kind: KIND.array, offset: 5, length: 5, count: 2, first: 0 },
  { kind: KIND.object, offset: 0, length: 11, count: 1, first: 2 },
];

describe("a record's facts, from its last bytes", () => {
  it('JSON, YAML and TOML: the format, the items, the text and the size in all', () => {
    const cases: [string, number, Item[]][] = [
      [JSON_SRC, FORMAT.json, jsonItems],
      ['a:\n  - 1\n  - 2\n', FORMAT.yaml, jsonItems],
      ['a = [1, 2]\n', FORMAT.toml, jsonItems],
    ];
    for (const [src, format, items] of cases) {
      const r = record(src, items, format);
      const facts = recordFactsOf(tail(r.bytes), r.bytes.length, false);
      expect(facts).toEqual({
        declared: null,
        format,
        items: 4,
        matches: null,
        text: enc.encode(src).length,
        total: r.bytes.length,
        dialect: 0,
      });
    }
  });

  it("a Query's result: its matches, the root's count (the root is the last item)", () => {
    // The input's four items shared, then the two matches (the numbers) and the root
    const items: Item[] = [
      ...jsonItems,
      { kind: KIND.number, offset: 6, length: 1 },
      { kind: KIND.number, offset: 8, length: 1 },
      { kind: KIND.array, offset: 0, length: 0, count: 2, first: 4, flags: 64 },
    ];
    const r = record(JSON_SRC, items, FORMAT.json);
    const facts = recordFactsOf(tail(r.bytes), r.bytes.length, true);
    expect(facts).toMatchObject({ matches: 2, items: 7, text: 11, total: r.bytes.length });
    // Not a Query: the same bytes give no matches
    expect(recordFactsOf(tail(r.bytes), r.bytes.length, false)?.matches).toBeNull();
    // A root that isn't the last item: no count read from the wrong one
    const odd = record(JSON_SRC, items, FORMAT.json, 3);
    expect(recordFactsOf(tail(odd.bytes), odd.bytes.length, true)?.matches).toBeNull();
  });

  it('an empty source: 0 B of text, its index only', () => {
    const r = record('', [{ kind: KIND.array, offset: 0, length: 0 }], FORMAT.yaml);
    expect(recordFactsOf(tail(r.bytes), r.bytes.length, false)).toMatchObject({
      text: 0,
      items: 1,
      total: ITEM_SIZE + TRAILER_SIZE,
    });
  });

  it('XML or HTML of a UTF-16 input: the trailer says which, for the strip (task 130)', () => {
    for (const [flag, utf16] of [
      [4, 'le'],
      [8, 'be'],
      [0, undefined],
    ] as const) {
      for (const format of [FORMAT.xml, FORMAT.html]) {
        const r = record('<a/>', [{ kind: 15, offset: 0, length: 4 }], format);
        const t = r.bytes.length - TRAILER_SIZE;
        new DataView(r.bytes.buffer).setUint32(t + 36, flag, true);
        expect(recordFactsOf(tail(r.bytes), r.bytes.length, false)?.utf16).toBe(utf16);
      }
    }
  });

  it("bytes that aren't a record, or a trailer that doesn't fit the size: none", () => {
    const plain = enc.encode('x'.repeat(200));
    expect(recordFactsOf(tail(plain), plain.length, false)).toBeNull();
    expect(recordFactsOf(enc.encode('short'), 5, false)).toBeNull();
    const r = record(JSON_SRC, jsonItems, FORMAT.json);
    // A size smaller than the source and the trailer: not this record's
    expect(recordFactsOf(tail(r.bytes), 70, false)).toBeNull();
  });
});

describe("a record's texts", () => {
  const facts = {
    format: FORMAT.yaml,
    items: 214,
    matches: null,
    text: 3315,
    total: 6711,
    declared: null,
  };

  it('the chip: the format and the items; the hover: both sizes', () => {
    expect(recordChipText(facts)).toEqual({
      text: 'YAML · 214 items',
      hint: '3.2 KiB of text, 6.6 KiB in all',
    });
    expect(recordChipText({ ...facts, format: FORMAT.toml, items: 1 }).text).toBe('TOML · 1 item');
    expect(recordChipText({ ...facts, format: FORMAT.json, items: 1234567 }).text).toBe(
      'JSON · 1,234,567 items'
    );
  });

  it("the view's line, and a Query's", () => {
    expect(recordLineText(facts)).toBe('Parsed YAML: 214 items from 3.2 KiB of text');
    expect(recordLineText({ ...facts, matches: 12 })).toBe('12 matches');
    expect(recordLineText({ ...facts, matches: 1 })).toBe('1 match');
    expect(recordChipText({ ...facts, matches: 12 }).text).toBe('12 matches');
  });

  it('the format names', () => {
    expect([FORMAT.json, FORMAT.yaml, FORMAT.toml].map(formatName)).toEqual([
      'JSON',
      'YAML',
      'TOML',
    ]);
  });
});

describe('the line index\'s answers (part 2: "1 line")', () => {
  it('a full answer asks on', () => {
    expect(answerEnds(0, 1024, 1024, true, 4000)).toBe('more');
  });

  it("a short answer ends a stream's counts (its size unknown)", () => {
    expect(answerEnds(0, 1024, 3, false, Number.MAX_SAFE_INTEGER)).toBe('end');
  });

  it('a short answer for a value of known size: the index had nothing to count, not the end', () => {
    // The user's case: an index the engine refused answered 0 counts for a 1-block value
    expect(answerEnds(0, 1, 0, true, 1)).toBe('short');
    expect(answerEnds(1024, 1024, 10, true, 2000)).toBe('short');
    // The value's last blocks: short of the chunk, but every block counted
    expect(answerEnds(1024, 976, 976, true, 2000)).toBe('more');
    expect(answerEnds(0, 2, 1, true, 1)).toBe('end');
  });
});

describe("Parse XML's note: a declared encoding read as UTF-8 (task 125)", () => {
  // Parse XML's own vectors (xml-oracle.py writes the trailer from the text)
  const made = JSON.parse(
    readFileSync(
      join(__dirname, '../../../../../../src-shared/ops/parse/xml-parse/vectors/made.json'),
      'utf8'
    )
  ) as { cases: { name: string; out?: { out: { hex?: string } } }[] };
  const recordOf = (pick: (name: string) => boolean): Uint8Array => {
    const hex = made.cases.find(c => pick(c.name))?.out?.out.hex ?? '';
    return Uint8Array.from(hex.match(/../g) ?? [], h => parseInt(h, 16));
  };

  it('names the declared encoding, and the note says it was read as UTF-8', () => {
    const r = recordOf(n => n.includes('names it for the note'));
    const facts = recordFactsOf(tail(r), r.length, false);
    expect(facts?.declared).toBe('ISO-8859-1');
    expect(i18n.t('tools.bitsmixer.record.declared', { name: facts?.declared })).toBe(
      'Declared ISO-8859-1, read as UTF-8'
    );
  });

  it('no note for a declaration of UTF-8, none at all, or UTF-16 with its BOM', () => {
    for (const name of [
      'an element',
      'the XML declaration, a comment and a PI around the root',
      'UTF-16LE with a BOM',
    ]) {
      const r = recordOf(n => n === name);
      expect(recordFactsOf(tail(r), r.length, false)?.declared).toBeNull();
    }
  });

  it('cuts a long name at 19 bytes', () => {
    const t = new Uint8Array(TRAILER_SIZE);
    t.set(enc.encode('BMR1'), 0);
    t.set([2, 0, FORMAT.xml, 0, 1], 4);
    t[44] = 25;
    t.set(enc.encode('ISO-8859-1-Windows-3.1'.slice(0, 19)), 45);
    expect(decodeTrailer(t)?.declared).toBe('ISO-8859-1-Windows-…');
  });
});
