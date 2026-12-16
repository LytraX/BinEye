/**
 * What a `record` value says of itself, for the places that would otherwise show its bytes or its
 * size (UI.md, "A record in a Hex or Text view"): its format, how many items it
 * holds (a Query's result: its matches), the size of the text it was parsed from (the source,
 * up to the items) and its size in all. A record isn't text: its bytes are its source, then its
 * index, and a Query's or a record pin's record carries the whole source, so neither its bytes
 * nor its byte size say what it is.
 *
 * Read with one window: the record's last 96 bytes, the trailer and, before it, the root item
 * (always the last item a parser or a Query writes; a Query's root counts its matches).
 */
import {
  recordItemOf,
  decodeTrailer,
  DIALECT,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
  TRAILER_UTF16BE,
  TRAILER_UTF16LE,
} from './record';

/** The op whose record is a list of matches */
export const QUERY_OP = 'record.path.query';

/** The bytes at a record's end that `recordFactsOf` reads: the trailer, and the root item before it */
export const FACTS_TAIL = ITEM_SIZE + TRAILER_SIZE;

export interface RecordFacts {
  /** The trailer's format: 1 JSON, 2 YAML, 3 TOML */
  format: number;
  /** The record's items (the Tree view's count) */
  items: number;
  /** A Query's result: its matches (its root's count); null for any other record */
  matches: number | null;
  /** The text it was parsed from: the source, the bytes before the items */
  text: number;
  /** The record's size in all: its source, its items and its trailer */
  total: number;
  /**
   * XML: the encoding the declaration names, when the bytes were read as UTF-8 all the
   * same (Parse XML's note); null otherwise
   */
  declared: string | null;
  /** JSON's dialect (DIALECT): the name says JSONC or JSON5 */
  dialect?: number;
  /** HTML: the parse errors the parser found and repaired */
  htmlErrors?: number;
  /**
   * XML or HTML of a UTF-16 input (the trailer's flags): its source is UTF-16, so the
   * strip's line is read as UTF-16
   */
  utf16?: 'le' | 'be';
  /**
   * An op built it about its input (the trailer's TRAILER_SCATTERED: Parse media, List
   * archive, Strings, …): its source is the whole input and the values the op wrote, not a text
   */
  built?: boolean;
}

/** The format's name, as the views show it (JSON's by its dialect) */
export function formatName(format: number, dialect = 0): string {
  if (format === FORMAT.yaml) return 'YAML';
  if (format === FORMAT.toml) return 'TOML';
  if (format === FORMAT.xml) return 'XML';
  if (format === FORMAT.html) return 'HTML';
  if (format === FORMAT.csv) return 'CSV';
  if (format === FORMAT.plist) return 'P-list';
  if (dialect === DIALECT.jsonc) return 'JSONC';
  if (dialect === DIALECT.json5) return 'JSON5';
  return 'JSON';
}

/**
 * The facts from a record's last bytes (up to `FACTS_TAIL`, ending at its end) and
 * its size; null when they aren't a record's. `query`: the record is a Query's result
 */
export function recordFactsOf(tail: Uint8Array, total: number, query: boolean): RecordFacts | null {
  if (tail.byteLength < TRAILER_SIZE || total < TRAILER_SIZE) return null;
  const t = decodeTrailer(tail.subarray(tail.byteLength - TRAILER_SIZE));
  if (!t) return null;
  // The source ends where the items start, and the items and the trailer fill the rest
  if (t.itemsOffset > total - TRAILER_SIZE) return null;
  let matches: number | null = null;
  if (query) {
    const before = tail.byteLength - TRAILER_SIZE - ITEM_SIZE;
    const last = t.itemsOffset + (t.itemCount - 1) * ITEM_SIZE;
    // The root is the last item, right before the trailer
    if (before >= 0 && t.root === t.itemCount - 1 && last === total - TRAILER_SIZE - ITEM_SIZE) {
      matches = recordItemOf(tail, before, t).count;
    }
  }
  return {
    format: t.format,
    items: t.itemCount,
    matches,
    text: t.itemsOffset,
    total,
    declared: t.declared,
    dialect: t.dialect,
    htmlErrors: t.format === FORMAT.html ? t.htmlErrors : undefined,
    utf16: t.flags & TRAILER_UTF16LE ? 'le' : t.flags & TRAILER_UTF16BE ? 'be' : undefined,
    ...(t.flags & TRAILER_SCATTERED ? { built: true } : {}),
  };
}
