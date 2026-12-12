/**
 * The `record` value's layout, as the page reads it (ENGINE.md, "Records"; the engine's
 * `src-shared/cpp/bineye/record/record.h`): the source's bytes, then 32 bytes per item, then a
 * 64-byte trailer at the value's end. The page reads a record through ordinary windows: the trailer,
 * a run of items (a container's children are side by side), and the source bytes of the names and
 * values it shows. It never reads the whole value.
 */

import {
  json5JsonNumber,
  json5KeyText,
  json5StringText,
  STYLE,
  tomlJsonNumber,
  tomlStringText,
  yamlJsonNumber,
  yamlScalarText,
} from './scalar-text';
import { htmlItemText, htmlKeyText } from './html-text';
import { xmlItemText } from './xml-text';
import {
  FIELD_STYLE,
  FIELD_STYLE_MASK,
  fieldNumberText,
  fieldText,
  fieldType,
  fieldWidth,
  isIntegerField,
  isLebField,
  isSignedField,
  withFieldBits,
} from './fields-text';
import { normalizedName } from '../../../format/common/jsonpath';

export { STYLE } from './scalar-text';
export { XML_STYLE } from './xml-text';
export { HTML_STYLE } from './html-text';
export { FIELD_STYLE, FIELD_TYPE } from './fields-text';
export { normalizedName } from '../../../format/common/jsonpath';

export const ITEM_SIZE = 32;
export const TRAILER_SIZE = 64;
/** JSON's and JSONC's records' layout; JSON5's, YAML's and TOML's are LAYOUT_VERSION_2 */
export const LAYOUT_VERSION = 1;
export const LAYOUT_VERSION_2 = 2;
/** A record with comments: a comment table, or comment strings */
export const LAYOUT_VERSION_3 = 3;
/** A P-list's data, Base64: a string's date kind (bits 6..8) in a P-list record */
export const DATA_KIND = 5;
/** The trailer's format */
export const FORMAT = {
  json: 1,
  yaml: 2,
  toml: 3,
  xml: 4,
  html: 5,
  csv: 6,
  plist: 7,
  /** What a format description read (Read PQ key's): `fields-text.ts` */
  fields: 8,
} as const;
/** A record whose items' bytes are JSON text: JSON's, and a P-list's (built as JSON text) */
export function jsonItems(format: number): boolean {
  return format === FORMAT.json || format === FORMAT.plist;
}
/** XML's kinds, read by XML's rules or HTML's */
export function isMarkup(format: number): boolean {
  return format === FORMAT.xml || format === FORMAT.html;
}
/** JSON's dialect: the trailer's byte 40 in a JSON record */
export const DIALECT = { json: 0, jsonc: 1, json5: 2 } as const;
/** XML in UTF-16: the trailer's flags; its ranges are of UTF-16 bytes */
export const TRAILER_UTF16LE = 4;
export const TRAILER_UTF16BE = 8;
/** Some string is a comment (a Comments output) */
export const TRAILER_COMMENTS = 16;
/** HTML's document mode: quirks, limited quirks */
export const TRAILER_QUIRKS = 32;
export const TRAILER_LIMITED_QUIRKS = 64;
/**
 * Some container's children aren't inside its range: a Matches record (Find all,
 * Find bytes), whose matches' members are in a block after the input
 */
export const TRAILER_SCATTERED = 128;
/** HTML's parse errors: 16 bytes each after the items, the first 4,096 */
export const HTML_ERROR_SIZE = 16;
export const MAX_HTML_ERRORS = 4096;

export interface HtmlParseError {
  /** The byte it was found at */
  offset: number;
  /** Its name (the HTML Standard's for the tokenizer's, ours for the tree's) */
  code: string;
  line: number;
  column: number;
}

/** html_text.h's Err, in its order: an entry's code is its place here, 1 first */
export const HTML_ERROR_NAMES: readonly string[] = [
  '',
  'abrupt-closing-of-empty-comment',
  'abrupt-doctype-public-identifier',
  'abrupt-doctype-system-identifier',
  'absence-of-digits-in-numeric-character-reference',
  'cdata-in-html-content',
  'character-reference-outside-unicode-range',
  'control-character-in-input-stream',
  'control-character-reference',
  'disallowed-processing-instruction-target',
  'duplicate-attribute',
  'end-tag-with-attributes',
  'end-tag-with-trailing-solidus',
  'eof-before-tag-name',
  'eof-in-cdata',
  'eof-in-comment',
  'eof-in-doctype',
  'eof-in-processing-instruction',
  'eof-in-script-html-comment-like-text',
  'eof-in-tag',
  'incorrectly-closed-comment',
  'incorrectly-opened-comment',
  'invalid-character-sequence-after-doctype-name',
  'invalid-first-character-of-processing-instruction-target',
  'invalid-first-character-of-tag-name',
  'invalid-processing-instruction-target',
  'missing-attribute-value',
  'missing-doctype-name',
  'missing-doctype-public-identifier',
  'missing-doctype-system-identifier',
  'missing-end-tag-name',
  'missing-quote-before-doctype-public-identifier',
  'missing-quote-before-doctype-system-identifier',
  'missing-semicolon-after-character-reference',
  'missing-whitespace-after-doctype-public-keyword',
  'missing-whitespace-after-doctype-system-keyword',
  'missing-whitespace-before-doctype-name',
  'missing-whitespace-between-attributes',
  'missing-whitespace-between-doctype-public-and-system-identifiers',
  'nested-comment',
  'non-void-html-element-start-tag-with-trailing-solidus',
  'noncharacter-character-reference',
  'noncharacter-in-input-stream',
  'null-character-reference',
  'surrogate-character-reference',
  'surrogate-in-input-stream',
  'unexpected-character-after-doctype-system-identifier',
  'unexpected-character-in-attribute-name',
  'unexpected-character-in-unquoted-attribute-value',
  'unexpected-equals-sign-before-attribute-name',
  'unexpected-null-character',
  'unexpected-solidus-in-tag',
  'unknown-named-character-reference',
  'missing-doctype',
  'non-conforming-doctype',
  'unexpected-doctype',
  'unexpected-start-tag',
  'unexpected-end-tag',
  'unexpected-character',
  'foster-parented',
  'end-tag-with-open-elements',
  'eof-with-open-elements',
  'misnested-formatting-element',
  'unexpected-in-foreign-content',
  'xmlns-mismatch',
];

/** HTML's parse errors' table: where it starts, and how many entries it holds */
export function htmlErrorsOffset(t: RecordTrailer): number {
  return commentsOffset(t) + t.comments * COMMENT_SIZE;
}
export function htmlErrorsKept(t: RecordTrailer): number {
  return t.format === FORMAT.html ? Math.min(t.htmlErrors, MAX_HTML_ERRORS) : 0;
}

/** A parse error's entry, from 16 bytes at `at` */
export function decodeHtmlError(b: Uint8Array, at = 0): HtmlParseError {
  const code = b[at + 6] | (b[at + 7] << 8);
  return {
    offset: u48(b, at),
    code: HTML_ERROR_NAMES[code] ?? `error ${code}`,
    line: u32(b, at + 8),
    column: u32(b, at + 12),
  };
}

/** A comment table's entry (record.h, Comment): 16 bytes, in file order, after the items */
export const COMMENT_SIZE = 16;
/** A comment's kind: `//`, `/* *\/`, `#`, `<!-- -->` */
export const COMMENT_KIND = { line: 1, block: 2, hash: 3, xml: 4 } as const;
/** A string that is a comment (style bit 13): bits 14..15 its kind less one */
export const COMMENT_STYLE = 1 << 13;
const COMMENT_SHIFT = 14;

export interface RecordComment {
  /** Its bytes, its markers included (a line comment ends before its line break) */
  offset: number;
  length: number;
  kind: number;
  /** Its text's bytes: past `head`, before `tail` */
  head: number;
  tail: number;
}

/** An item's kind; `alias` is a YAML alias as written (`first` is its anchor's item) */
export type ItemKind =
  | 'null'
  | 'false'
  | 'true'
  | 'number'
  | 'string'
  | 'array'
  | 'object'
  | 'alias'
  // XML's nodes: an element is a container, its attributes its first children
  | 'element'
  | 'attribute'
  | 'text'
  | 'cdata'
  | 'comment'
  | 'pi'
  | 'doctype'
  | 'document';
const KINDS: readonly ItemKind[] = [
  'null',
  'false',
  'true',
  'number',
  'string',
  'array',
  'object',
  'alias',
  'element',
  'attribute',
  'text',
  'cdata',
  'comment',
  'pi',
  'doctype',
  'document',
];

/** An item's flags (record.h's Flag) */
export const FLAG = {
  /** A later member of the same object has the same name: a name selector finds the last */
  dupShadowed: 1,
  keyEscapes: 2,
  valueEscapes: 4,
  integer: 8,
  loneSurrogate: 16,
  keyLoneSurrogate: 32,
  /**
   * A container with no bytes of its own (offset and length 0): a query's list of matches. Its
   * children are the source's items, each with its own bytes
   */
  synthetic: 64,
} as const;

export interface RecordItem {
  kind: ItemKind;
  flags: number;
  /** How YAML or TOML wrote it (STYLE); 0 in JSON */
  style: number;
  /** The record's format (FORMAT), which says how its text is read */
  format: number;
  /** The value's bytes in the record (a string's quotes included) */
  offset: number;
  length: number;
  /** An array's items, an object's members */
  count: number;
  /** The first child's index */
  first: number;
  /** A member's name starts keyDelta bytes before its value; keyLength 0: no name */
  keyDelta: number;
  keyLength: number;
  /** Where the name starts (an alias's name counts from the alias, not its anchor's value) */
  keyOffset: number;
  /** An alias followed (`resolveAlias`): its own bytes (`*name`) and its index */
  alias?: { offset: number; length: number; index: number };
  /** XML: an element's attributes (its first `attrs` children) */
  attrs: number;
  /** XML in UTF-16: its bytes are read as UTF-16 (little- or big-endian) */
  utf16?: 'le' | 'be';
  /** JSON's dialect (DIALECT): JSON5's strings and names are read by their style */
  dialect?: number;
  /** A Fields record's leaf: its enum or flags table (its index + 1; 0: none) */
  table?: number;
}

export interface RecordTrailer {
  format: number;
  /** YAML: the documents in the input (1 in the others) */
  documents: number;
  itemCount: number;
  root: number;
  /** Where the items start: the source's length */
  itemsOffset: number;
  maxDepth: number;
  flags: number;
  /**
   * XML: the encoding the declaration names when the bytes were read as UTF-8 all the
   * same (its first 19 bytes, `…` after them when it's longer); null otherwise
   */
  declared: string | null;
  /** JSON's dialect (DIALECT; 0 in the other formats) */
  dialect: number;
  /** The comment table's entries (0: none), after the items */
  comments: number;
  /** The layout's version (1, 2, or 3 with comments) */
  version: number;
  /** HTML: the parse errors found; the table holds the first MAX_HTML_ERRORS */
  htmlErrors: number;
  /**
   * A Fields record's block: where its names start (= its input's size), where its tables start,
   * and how many there are (0 in the other formats)
   */
  namesAt: number;
  tablesAt: number;
  tables: number;
}

/** A record's input: the bytes before a Fields record's block, the whole source in the others */
export function inputSize(t: RecordTrailer): number {
  return t.format === FORMAT.fields ? t.namesAt : t.itemsOffset;
}

/** A trailer's item reader: decodeItem with what the trailer says of its items */
export function recordItemOf(b: Uint8Array, at: number, t: RecordTrailer): RecordItem {
  return decodeItem(b, at, t.format, t.flags, t.dialect, t.namesAt);
}

/** Where a record's comment table starts (the items' end) */
export function commentsOffset(t: RecordTrailer): number {
  return t.itemsOffset + t.itemCount * ITEM_SIZE;
}

/** A comment table's entry, from 16 bytes at `at` */
export function decodeComment(b: Uint8Array, at = 0): RecordComment {
  const c: RecordComment = {
    offset: u48(b, at),
    length: u48(b, at + 6),
    kind: b[at + 12],
    head: b[at + 13],
    tail: b[at + 14],
  };
  if (c.head + c.tail > c.length) c.head = c.tail = 0;
  return c;
}

function u48(b: Uint8Array, at: number): number {
  let v = 0;
  for (let i = 5; i >= 0; i--) v = v * 256 + b[at + i];
  return v;
}

function u32(b: Uint8Array, at: number): number {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000;
}

function u64(b: Uint8Array, at: number): number {
  return u32(b, at) + u32(b, at + 4) * 0x100000000;
}

/** The trailer (the record's last 64 bytes), or null when the bytes aren't one */
export function decodeTrailer(b: Uint8Array): RecordTrailer | null {
  if (b.byteLength < TRAILER_SIZE) return null;
  if (b[0] !== 0x42 || b[1] !== 0x4d || b[2] !== 0x52 || b[3] !== 0x31) return null;
  const format = b[6] | (b[7] << 8);
  if (format < FORMAT.json || format > FORMAT.fields) return null;
  const dialect = format === FORMAT.json ? b[40] : DIALECT.json;
  if (dialect > DIALECT.json5) return null;
  // Each format's layout: JSON and JSONC 1, JSON5, YAML, TOML and XML 2; 3 with comments (XML
  // has none: its comments are nodes)
  const version = b[4] | (b[5] << 8);
  const base =
    format === FORMAT.json && dialect !== DIALECT.json5 ? LAYOUT_VERSION : LAYOUT_VERSION_2;
  let flags = u32(b, 36);
  let comments = 0;
  if (version === LAYOUT_VERSION_3 && !isMarkup(format)) {
    comments = u64(b, 48);
    if (!comments && !(flags & TRAILER_COMMENTS)) return null;
  } else if (version === base) {
    flags &= ~TRAILER_COMMENTS;
  } else {
    return null;
  }
  const t: RecordTrailer = {
    format,
    documents: format === FORMAT.yaml ? u32(b, 40) : 1,
    itemCount: u64(b, 8),
    root: u64(b, 16),
    itemsOffset: u64(b, 24),
    maxDepth: u32(b, 32),
    flags,
    declared: null,
    dialect,
    comments,
    version,
    htmlErrors: format === FORMAT.html ? u32(b, 40) : 0,
    namesAt: 0,
    tablesAt: 0,
    tables: 0,
  };
  if (format === FORMAT.fields) {
    // Its block (names, tables, computed values) between its input and its items
    t.namesAt = u64(b, 40);
    t.tablesAt = u64(b, 48);
    t.tables = u32(b, 56);
    if (version !== LAYOUT_VERSION_2 || t.namesAt > t.tablesAt || t.tablesAt > t.itemsOffset) {
      return null;
    }
  }
  if (isMarkup(format) && b[44] > 0) {
    const name = String.fromCharCode(...b.subarray(45, 45 + Math.min(b[44], 19)));
    t.declared = b[44] > 19 ? `${name}…` : name;
  }
  return t.itemCount > 0 && t.root < t.itemCount ? t : null;
}

/**
 * One item, from 32 bytes at `at`, as written (an alias stays one: `resolveAlias`). `trailerFlags`:
 * the trailer's, for XML in UTF-16
 */
export function decodeItem(
  b: Uint8Array,
  at = 0,
  format: number = FORMAT.json,
  trailerFlags = 0,
  dialect = 0,
  namesAt = 0
): RecordItem {
  const kind = KINDS[b[at]] ?? 'null';
  if (isMarkup(format)) return decodeXmlItem(b, at, kind, trailerFlags, format);
  if (format === FORMAT.fields) return decodeFieldsItem(b, at, kind, namesAt);
  // The styles a record of its kind has: JSON's only in JSON5, a comment's only where
  // the trailer says there are comment strings, and only on a string
  let style = b[at + 14] | (b[at + 15] << 8);
  const commentBits = COMMENT_STYLE | (3 << COMMENT_SHIFT);
  if (format === FORMAT.json) {
    let keep = 0;
    if (dialect === DIALECT.json5) {
      keep |= STYLE.valueMask | (STYLE.valueMask << STYLE.keyShift) | STYLE.nonFinite;
    }
    if (trailerFlags & TRAILER_COMMENTS) keep |= commentBits;
    style &= keep;
  } else if (format === FORMAT.plist) {
    // A date's or data's kind on a string, a number that isn't finite: nothing else
    style &= kind === 'string' ? 7 << STYLE.dateShift : kind === 'number' ? STYLE.nonFinite : 0;
  } else if (!(trailerFlags & TRAILER_COMMENTS)) {
    style &= ~commentBits;
  }
  if (kind !== 'string') style &= ~commentBits;
  const offset = u48(b, at + 2);
  const keyDelta = u32(b, at + 24);
  const it: RecordItem = {
    kind,
    flags: b[at + 1],
    style,
    format,
    offset,
    length: u48(b, at + 8),
    count: u32(b, at + 16),
    first: u32(b, at + 20),
    keyDelta,
    keyLength: u32(b, at + 28),
    keyOffset: offset - keyDelta,
    attrs: 0,
  };
  if (dialect) it.dialect = dialect;
  // As the engine's reader keeps them: a scalar's count and first are 0, but a YAML block
  // scalar's indentation; an alias's first is its anchor
  const block =
    format === FORMAT.yaml && kind === 'string' && (style & STYLE.valueMask) >= STYLE.literal;
  if (kind !== 'array' && kind !== 'object' && kind !== 'alias') {
    if (!block) it.count = 0;
    it.first = 0;
  }
  if (kind === 'alias') it.count = 0;
  return it;
}

/**
 * The flags a Fields item keeps, as the engine's reader: a name's (JSON text), an integer's, and a
 * query's list of matches; a value's escapes never (a field's value is its bytes)
 */
const FIELDS_FLAGS =
  FLAG.dupShadowed | FLAG.keyEscapes | FLAG.keyLoneSurrogate | FLAG.integer | FLAG.synthetic;

/**
 * A Fields record's item (record.h, format 8): a name is in the block's names table (keyDelta
 * from its start, JSON-quoted); a leaf's bytes 16..19 are its table, its style its type and marks
 */
function decodeFieldsItem(b: Uint8Array, at: number, kind: ItemKind, namesAt: number): RecordItem {
  const offset = u48(b, at + 2);
  const keyDelta = u32(b, at + 24);
  const container = kind === 'array' || kind === 'object';
  const it: RecordItem = {
    kind,
    flags: b[at + 1] & FIELDS_FLAGS,
    style: (b[at + 14] | (b[at + 15] << 8)) & FIELD_STYLE_MASK,
    format: FORMAT.fields,
    offset,
    length: u48(b, at + 8),
    count: container ? u32(b, at + 16) : 0,
    first: container ? u32(b, at + 20) : 0,
    keyDelta,
    keyLength: u32(b, at + 28),
    keyOffset: namesAt + keyDelta,
    attrs: 0,
  };
  if (!container) it.table = u32(b, at + 16);
  // A bit field's shift and count (bytes 20 and 21), kept in its style above its 16 bits, when
  // they're inside its bytes' unsigned integer (as the engine's reader)
  if (it.style & FIELD_STYLE.bits) {
    const type = fieldType(it.style);
    const shift = b[at + 20];
    const count = b[at + 21];
    const ok =
      kind === 'number' &&
      isIntegerField(type) &&
      !isLebField(type) &&
      !isSignedField(type) &&
      count >= 1 &&
      shift + count <= 8 * fieldWidth(type);
    it.style = ok ? withFieldBits(it.style, shift, count) : it.style & ~FIELD_STYLE.bits;
  }
  return it;
}

/** A Fields record's value that is worked out, not read from the input: it marks nothing there */
export function isComputedField(it: RecordItem): boolean {
  return it.format === FORMAT.fields && (it.style & FIELD_STYLE.computed) !== 0;
}

/**
 * An XML item (record.h): an element's bytes 24..27 are its attributes' count and its
 * name is after its `<`; a PI's target after its `<?`; the doctype's name 24..27 bytes in; an
 * attribute's name before its value, as a JSON member's
 */
function decodeXmlItem(
  b: Uint8Array,
  at: number,
  kind: ItemKind,
  flags: number,
  format: number = FORMAT.xml
): RecordItem {
  const offset = u48(b, at + 2);
  const f24 = u32(b, at + 24);
  const unit = flags & (TRAILER_UTF16LE | TRAILER_UTF16BE) ? 2 : 1;
  const container = kind === 'element' || kind === 'document' || kind === 'array';
  const it: RecordItem = {
    kind,
    flags: b[at + 1],
    style: b[at + 14] | (b[at + 15] << 8),
    format,
    offset,
    length: u48(b, at + 8),
    count: container ? u32(b, at + 16) : 0,
    first: container ? u32(b, at + 20) : 0,
    keyDelta: kind === 'attribute' ? f24 : 0,
    keyLength: u32(b, at + 28),
    keyOffset: offset,
    attrs: kind === 'element' ? f24 : 0,
  };
  // HTML's implied element has no bytes, so no name in them
  if (kind === 'element') it.keyOffset = it.keyLength ? offset + unit : offset;
  else if (kind === 'pi') it.keyOffset = offset + 2 * unit;
  else if (kind === 'doctype') it.keyOffset = offset + f24;
  else if (kind === 'attribute') it.keyOffset = offset - f24;
  else it.keyLength = 0;
  it.attrs = Math.min(it.attrs, it.count);
  if (flags & TRAILER_UTF16LE) it.utf16 = 'le';
  if (flags & TRAILER_UTF16BE) it.utf16 = 'be';
  return it;
}

const KEY_FLAGS = 1 | 2 | 32; // dupShadowed, keyEscapes, keyLoneSurrogate

/**
 * An alias as its anchor's item (the engine's Reader::item): the anchor's value, kind and
 * children, with the alias's own name, and its bytes kept in `alias`
 */
export function resolveAlias(raw: RecordItem, target: RecordItem, index: number): RecordItem {
  const keyStyle = STYLE.complexKey | (STYLE.valueMask << STYLE.keyShift);
  return {
    ...target,
    flags: (target.flags & ~KEY_FLAGS) | (raw.flags & KEY_FLAGS),
    style: (target.style & ~keyStyle) | (raw.style & keyStyle),
    keyDelta: raw.keyDelta,
    keyLength: raw.keyLength,
    keyOffset: raw.keyOffset,
    alias: { offset: raw.offset, length: raw.length, index },
  };
}

/** A member's name's range (its quotes included), or null for an array's item and the root */
export function keyRange(it: RecordItem): { offset: number; length: number } | null {
  return it.keyLength > 0 ? { offset: it.keyOffset, length: it.keyLength } : null;
}

export function isContainer(it: RecordItem): boolean {
  return (
    it.kind === 'array' || it.kind === 'object' || it.kind === 'element' || it.kind === 'document'
  );
}

/** An XML item's source bytes as text: UTF-8, or UTF-16 for a UTF-16 input */
export function sourceText(it: RecordItem, raw: Uint8Array): string {
  if (it.utf16) return new TextDecoder(it.utf16 === 'le' ? 'utf-16le' : 'utf-16be').decode(raw);
  return utf8.decode(raw);
}

/** A YAML name that is a mapping or a sequence: shown, never named by a path */
export function isComplexKey(it: RecordItem): boolean {
  return (it.style & STYLE.complexKey) !== 0;
}

/**
 * A TOML date-time's kind: 1 offset date-time, 2 local date-time, 3 local date, 4 local time; in a
 * P-list, 1 a date and 5 data (DATA_KIND)
 */
export function dateKind(it: RecordItem): number {
  return it.kind === 'string' ? (it.style >> STYLE.dateShift) & 7 : 0;
}

const utf8 = new TextDecoder('utf-8', { fatal: false });

/**
 * A JSON string's text from its raw bytes, its opening quote first: the escapes read, a lone
 * surrogate as U+FFFD (as the engine's text pins give it). `whole`: the bytes end with the closing
 * quote; otherwise they're cut short (a preview) and read as far as they go.
 */
export function unescapeJson(raw: Uint8Array, whole = true): string {
  let s = utf8.decode(raw);
  if (s.startsWith('"')) s = s.slice(1);
  if (whole && s.endsWith('"')) s = s.slice(0, -1);
  return unescapeJsonBody(s);
}

/** JSON string contents with complete escapes and surrogate pairs at the window boundaries. */
export function unescapeJsonBody(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\' || i + 1 >= s.length) {
      out += c;
      continue;
    }
    const e = s[++i];
    switch (e) {
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'u': {
        const hex = s.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += '�';
          i = s.length;
          break;
        }
        i += 4;
        const cp = parseInt(hex, 16);
        if (cp >= 0xd800 && cp <= 0xdbff) {
          const lo = s.slice(i + 1, i + 7);
          if (/^\\u[dD][c-fC-F][0-9a-fA-F]{2}$/.test(lo)) {
            out += String.fromCharCode(cp, parseInt(lo.slice(2), 16));
            i += 6;
          } else out += '�';
        } else if (cp >= 0xdc00 && cp <= 0xdfff) out += '�';
        else out += String.fromCharCode(cp);
        break;
      }
      default:
        out += e;
    }
  }
  return out;
}

/**
 * A string's text (or any YAML scalar's) from its bytes, read by its format and style. `whole`:
 * the bytes are all of it; otherwise they're cut short (a preview), read as far as they go
 */
export function textOf(it: RecordItem, raw: Uint8Array, whole = true): string {
  // A comment (a Comments output's): its text less its markers
  if (isCommentString(it)) {
    const kind = ((it.style >> COMMENT_SHIFT) & 3) + 1;
    const head = kind === COMMENT_KIND.hash ? 1 : 2;
    const tail = kind === COMMENT_KIND.block ? 2 : 0;
    return utf8.decode(raw.subarray(head, whole ? Math.max(head, raw.length - tail) : raw.length));
  }
  switch (it.format) {
    case FORMAT.fields:
      return it.kind === 'string'
        ? fieldText(it.style, raw)
        : (fieldNumberText(it.style, raw) ?? '');
    case FORMAT.xml:
      return xmlItemText(it.kind, it.style, it.flags, sourceText(it, raw), whole);
    case FORMAT.html:
      return htmlItemText(it.kind, it.style, sourceText(it, raw), whole);
    case FORMAT.yaml:
      return yamlScalarText(utf8.decode(raw), it.style & STYLE.valueMask, it.count, whole);
    case FORMAT.toml:
      return it.kind === 'string'
        ? tomlStringText(utf8.decode(raw), it.style & STYLE.valueMask, whole)
        : utf8.decode(raw);
    case FORMAT.csv:
      return it.kind === 'string'
        ? csvFieldText(utf8.decode(raw), it.style & STYLE.valueMask, whole)
        : utf8.decode(raw);
    default:
      if (it.kind !== 'string') return utf8.decode(raw);
      // JSON5's strings in either quotes
      return it.dialect === DIALECT.json5
        ? json5StringText(utf8.decode(raw), whole)
        : unescapeJson(raw, whole);
  }
}

/**
 * A CSV field's text: as written, or, quoted (STYLE.double), without its quotes and with a doubled
 * quote as one. `whole`: the closing quote is in the bytes (a preview may end before it)
 */
export function csvFieldText(raw: string, style: number, whole = true): string {
  if (style !== STYLE.double || !raw.startsWith('"')) return raw;
  const inner = whole && raw.length > 1 && raw.endsWith('"') ? raw.slice(1, -1) : raw.slice(1);
  return inner.split('""').join('"');
}

/** A string that is a comment: a Comments output's */
export function isCommentString(it: RecordItem): boolean {
  return it.kind === 'string' && (it.style & COMMENT_STYLE) !== 0;
}

/** A comment's text from its bytes (a comment table's entry, its markers in them) */
export function commentText(c: RecordComment, raw: Uint8Array): string {
  return utf8.decode(raw.subarray(c.head, Math.max(c.head, raw.length - c.tail)));
}

/** A member's name from its bytes, read by its format and style (a complex key: as written) */
export function keyTextOf(it: RecordItem, raw: Uint8Array, whole = true): string {
  const style = (it.style >> STYLE.keyShift) & STYLE.valueMask;
  switch (it.format) {
    case FORMAT.xml:
      // An XML name is its characters
      return sourceText(it, raw);
    case FORMAT.html:
      // HTML's: lowercased, SVG's and MathML's case fixed; an implied element's
      // from its style (it has no bytes)
      return htmlKeyText(it.kind, it.style, sourceText(it, raw));
    case FORMAT.yaml:
      if (isComplexKey(it)) return utf8.decode(raw);
      return yamlScalarText(utf8.decode(raw), style, 0, whole);
    case FORMAT.toml:
      return tomlStringText(utf8.decode(raw), style, whole);
    case FORMAT.csv:
      return csvFieldText(utf8.decode(raw), style, whole);
    default:
      // JSON5's names: an identifier, or a string in either quotes
      if (it.dialect === DIALECT.json5) return json5KeyText(utf8.decode(raw), style, whole);
      return unescapeJson(raw, whole);
  }
}

/** A number's text as JSON writes it (YAML's 0x1F, TOML's 1_000); null for .inf and nan */
export function numberJsonOf(it: RecordItem, raw: Uint8Array): string | null {
  switch (it.format) {
    case FORMAT.yaml:
      return yamlJsonNumber(textOf(it, raw));
    case FORMAT.toml:
      return tomlJsonNumber(utf8.decode(raw));
    case FORMAT.plist:
      // NaN and the infinities (`.nan`, `.inf`, `-.inf`)
      return it.style & STYLE.nonFinite ? null : utf8.decode(raw);
    case FORMAT.fields:
      return fieldNumberText(it.style, raw);
    default:
      // JSON5's hex, sign, dots, Infinity and NaN
      return it.dialect === DIALECT.json5 ? json5JsonNumber(utf8.decode(raw)) : utf8.decode(raw);
  }
}

/** A step of a path: an object member's name, or an array's index */
export type PathStep = { name: string } | { index: number };

/** RFC 9535 2.7: the normalized path of a node, `$['users'][3]['name']` */
export function normalizedPath(steps: readonly PathStep[]): string {
  return '$' + steps.map(s => ('name' in s ? normalizedName(s.name) : `[${s.index}]`)).join('');
}

/** RFC 9535 2.5.1.1: a member-name-shorthand (`.name`): ALPHA / "_" / non-ASCII, then DIGIT too */
const SHORTHAND = /^[A-Za-z_\u0080-퟿-\u{10FFFF}][A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*$/u;

/**
 * The path a click writes: `.name` where the shorthand holds it, `['…']` where it doesn't, `[n]`
 * for an index. The same node as the normalized path, easier to read: `$.users[3].name`
 */
export function friendlyPath(steps: readonly PathStep[]): string {
  return (
    '$' +
    steps
      .map(s =>
        'index' in s
          ? `[${s.index}]`
          : SHORTHAND.test(s.name)
            ? `.${s.name}`
            : normalizedName(s.name)
      )
      .join('')
  );
}
