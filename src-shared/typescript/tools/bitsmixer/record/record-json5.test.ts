import fs from 'node:fs';
import path from 'node:path';
import {
  COMMENT_SIZE,
  commentsOffset,
  commentText,
  decodeComment,
  decodeItem,
  decodeTrailer,
  DIALECT,
  isCommentString,
  isContainer,
  ITEM_SIZE,
  keyTextOf,
  LAYOUT_VERSION,
  LAYOUT_VERSION_2,
  LAYOUT_VERSION_3,
  numberJsonOf,
  textOf,
  TRAILER_COMMENTS,
  TRAILER_SIZE,
  type RecordItem,
} from './record';
import { json5JsonNumber, json5KeyText, json5StringText } from './scalar-text';

/** Format JSON's quoting (record/format.cpp jsonQuoted) */
function quoted(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** A record's JSON, minified, read the way the page reads one: JSONC as written, JSON5 by its text */
function minified(rec: Uint8Array): string {
  const t = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
  if (!t) throw new Error('not a record');
  const item = (i: number) =>
    decodeItem(rec, t.itemsOffset + i * ITEM_SIZE, t.format, t.flags, t.dialect);
  const bytes = (o: number, n: number) => rec.subarray(o, o + n);
  const raw = (it: RecordItem) => new TextDecoder().decode(bytes(it.offset, it.length));
  // As Format JSON does: JSON's and JSONC's values as written; JSON5's and comments by their text
  const asWritten = t.dialect !== DIALECT.json5 && !(t.flags & TRAILER_COMMENTS);
  const write = (it: RecordItem): string => {
    if (isContainer(it)) {
      const kids: string[] = [];
      for (let k = 0; k < it.count; k++) {
        const c = item(it.first + k);
        let head = '';
        if (it.kind === 'object') {
          const name = bytes(c.keyOffset, c.keyLength);
          head = `${asWritten ? new TextDecoder().decode(name) : quoted(keyTextOf(c, name))}:`;
        }
        kids.push(head + write(c));
      }
      return it.kind === 'object' ? `{${kids.join(',')}}` : `[${kids.join(',')}]`;
    }
    if (asWritten) return raw(it);
    if (it.kind === 'string') return quoted(textOf(it, bytes(it.offset, it.length)));
    if (it.kind === 'number') {
      const n = numberJsonOf(it, bytes(it.offset, it.length));
      if (n === null) throw new Error('nonFinite');
      return n;
    }
    return it.kind;
  };
  return write(item(t.root));
}

interface FormatCase {
  name: string;
  params: { style: string };
  in: { in: { hex: string } };
  out?: { out: { text: string } };
  error?: unknown;
}

// Format JSON's dialect cases (json5-oracle.py's records and texts, the engine runs them too)
const formatCases = (
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '../../../../ops/parse/json-format/vectors/dialects.json'),
      'utf8'
    )
  ) as { cases: FormatCase[] }
).cases.filter(c => c.params.style === 'minified');

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], h => parseInt(h, 16));

describe("JSONC's and JSON5's records, as the page reads them (task 127)", () => {
  it.each(formatCases.map(c => [c.name, c] as const))('%s', (_, c) => {
    const rec = fromHex(c.in.in.hex);
    if (c.error) expect(() => minified(rec)).toThrow('nonFinite');
    else expect(minified(rec)).toBe(c.out?.out.text);
  });

  it("reads a JSONC record's dialect, version and comment table", () => {
    const jsonc = formatCases.find(c => c.name.includes('(jsonc): minified'));
    if (!jsonc) throw new Error('no JSONC case');
    const rec = fromHex(jsonc.in.in.hex);
    const t = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
    if (!t) throw new Error('not a record');
    expect(t).toMatchObject({ dialect: DIALECT.jsonc, version: LAYOUT_VERSION_3, comments: 3 });
    const comments = [0, 1, 2].map(k => decodeComment(rec, commentsOffset(t) + k * COMMENT_SIZE));
    expect(comments.map(c => commentText(c, rec.subarray(c.offset, c.offset + c.length)))).toEqual([
      ' c',
      ' x ',
      ' y',
    ]);
    // The items fill the room up to the table, the table up to the trailer
    expect(commentsOffset(t) + t.comments * COMMENT_SIZE).toBe(rec.length - TRAILER_SIZE);
  });

  it("reads a Comments output's strings as the comments' texts", () => {
    const c = formatCases.find(x => x.name.includes('Comments output'));
    if (!c) throw new Error('no Comments output case');
    const rec = fromHex(c.in.in.hex);
    const t = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
    if (!t) throw new Error('not a record');
    const root = decodeItem(rec, t.itemsOffset + t.root * ITEM_SIZE, t.format, t.flags, t.dialect);
    const first = decodeItem(rec, t.itemsOffset, t.format, t.flags, t.dialect);
    expect(root.count).toBe(t.itemCount - 1);
    expect(isCommentString(first)).toBe(true);
    expect(textOf(first, rec.subarray(first.offset, first.offset + first.length))).toBe(' c');
  });

  it('refuses a version that its dialect and comments don’t give', () => {
    const tr = (version: number, dialect: number, comments: number, flags = 0) => {
      const b = new Uint8Array(TRAILER_SIZE);
      const v = new DataView(b.buffer);
      b.set(new TextEncoder().encode('BMR1'));
      v.setUint16(4, version, true);
      v.setUint16(6, 1, true);
      v.setUint32(8, 1, true);
      v.setUint32(36, flags, true);
      b[40] = dialect;
      v.setUint32(48, comments, true);
      return decodeTrailer(b);
    };
    expect(tr(LAYOUT_VERSION, DIALECT.json, 0)).not.toBeNull();
    expect(tr(LAYOUT_VERSION, DIALECT.jsonc, 0)).not.toBeNull();
    expect(tr(LAYOUT_VERSION, DIALECT.json5, 0)).toBeNull();
    expect(tr(LAYOUT_VERSION_2, DIALECT.json5, 0)).not.toBeNull();
    expect(tr(LAYOUT_VERSION_3, DIALECT.jsonc, 3)?.comments).toBe(3);
    expect(tr(LAYOUT_VERSION_3, DIALECT.json, 0)).toBeNull();
    expect(tr(LAYOUT_VERSION_3, DIALECT.json, 0, 16)).not.toBeNull();
    expect(tr(LAYOUT_VERSION, 3, 0)).toBeNull();
    // A version 1 or 2 record has no table, whatever its bytes there
    expect(tr(LAYOUT_VERSION, DIALECT.json, 5)?.comments).toBe(0);
  });
});

interface ScalarCase {
  raw: string;
  key?: boolean;
  style?: number;
  text: string;
}

// The cases the engine's reader runs too (tests/suite_tests.cpp; json5-oracle.py's texts)
const scalars = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'scalar-text-vectors.json'), 'utf8')
) as {
  json5: ScalarCase[];
  json5Numbers: { raw: string; json: string | null }[];
};

describe("JSON5's texts, as the engine reads them (task 127)", () => {
  it.each(scalars.json5.map(c => [JSON.stringify(c.raw), c] as const))('%s', (_, c) => {
    expect(c.key ? json5KeyText(c.raw, c.style ?? 0) : json5StringText(c.raw)).toBe(c.text);
  });

  it.each(scalars.json5Numbers.map(c => [c.raw, c] as const))('the number %s', (_, c) => {
    expect(json5JsonNumber(c.raw)).toBe(c.json);
  });
});
