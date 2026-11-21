/**
 * The `record` value's layout, as the page reads it (ENGINE.md, "Records"; the engine's
 * `src-shared/cpp/engine/record/record.h`): the source's bytes, then 32 bytes per item, then a
 * 64-byte trailer at the value's end. The page reads a record through ordinary windows: the trailer,
 * a run of items (a container's children are side by side), and the source bytes of the names and
 * values it shows. It never reads the whole value.
 */

export const ITEM_SIZE = 32;
export const TRAILER_SIZE = 64;
export const LAYOUT_VERSION = 1;

export type ItemKind = 'null' | 'false' | 'true' | 'number' | 'string' | 'array' | 'object';
const KINDS: readonly ItemKind[] = ['null', 'false', 'true', 'number', 'string', 'array', 'object'];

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
   * A container with no bytes of its own (offset and length 0): a query's list of matches (task
   * 121). Its children are the source's items, each with its own bytes
   */
  synthetic: 64,
} as const;

export interface RecordItem {
  kind: ItemKind;
  flags: number;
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
}

export interface RecordTrailer {
  format: number;
  itemCount: number;
  root: number;
  /** Where the items start: the source's length */
  itemsOffset: number;
  maxDepth: number;
  flags: number;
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
  if ((b[4] | (b[5] << 8)) !== LAYOUT_VERSION) return null;
  const t: RecordTrailer = {
    format: b[6] | (b[7] << 8),
    itemCount: u64(b, 8),
    root: u64(b, 16),
    itemsOffset: u64(b, 24),
    maxDepth: u32(b, 32),
    flags: u32(b, 36),
  };
  return t.itemCount > 0 && t.root < t.itemCount ? t : null;
}

/** One item, from 32 bytes at `at` */
export function decodeItem(b: Uint8Array, at = 0): RecordItem {
  return {
    kind: KINDS[b[at]] ?? 'null',
    flags: b[at + 1],
    offset: u48(b, at + 2),
    length: u48(b, at + 8),
    count: u32(b, at + 16),
    first: u32(b, at + 20),
    keyDelta: u32(b, at + 24),
    keyLength: u32(b, at + 28),
  };
}

/** A member's name's range (its quotes included), or null for an array's item and the root */
export function keyRange(it: RecordItem): { offset: number; length: number } | null {
  return it.keyLength > 0 ? { offset: it.offset - it.keyDelta, length: it.keyLength } : null;
}

export function isContainer(it: RecordItem): boolean {
  return it.kind === 'array' || it.kind === 'object';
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

/** A step of a path: an object member's name, or an array's index */
export type PathStep = { name: string } | { index: number };

/** RFC 9535 2.7: a name in a normalized path, `['...']` with its escapes */
export function normalizedName(name: string): string {
  let out = "['";
  for (const ch of name) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === "'") out += "\\'";
    else if (ch === '\\') out += '\\\\';
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + "']";
}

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
