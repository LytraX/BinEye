/**
 * What a `record` value says of itself, for the places that would otherwise show its bytes or its
 * size (task 124 fix 1; UI.md, "A record in a Hex or Text view"): its format, how many items it
 * holds (a Query's result: its matches), the size of the text it was parsed from (the source,
 * up to the items) and its size in all. A record isn't text: its bytes are its source, then its
 * index, and a Query's or a record pin's record carries the whole source, so neither its bytes
 * nor its byte size say what it is.
 *
 * Read with one window: the record's last 96 bytes, the trailer and, before it, the root item
 * (always the last item a parser or a Query writes; a Query's root counts its matches).
 */
import { useEffect, useState } from 'react';
import {
  decodeItem,
  decodeTrailer,
  DIALECT,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SIZE,
  TRAILER_UTF16BE,
  TRAILER_UTF16LE,
} from '@shared/bitsmixer/record/record';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

/** The op whose record is a list of matches */
export { QUERY_OP } from '@/bitsmixer/features/query/use-query-count';
const PRIORITY = 10;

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
   * XML (task 125): the encoding the declaration names, when the bytes were read as UTF-8 all the
   * same (Parse XML's note); null otherwise
   */
  declared: string | null;
  /** JSON's dialect (DIALECT, task 127): the name says JSONC or JSON5 */
  dialect?: number;
  /** HTML (task 129): the parse errors the parser found and repaired */
  htmlErrors?: number;
  /**
   * XML or HTML of a UTF-16 input (the trailer's flags, task 125): its source is UTF-16, so the
   * strip's line is read as UTF-16 (task 130)
   */
  utf16?: 'le' | 'be';
}

/** The format's name, as the views show it (JSON's by its dialect, task 127) */
export function formatName(format: number, dialect = 0): string {
  if (format === FORMAT.yaml) return 'YAML';
  if (format === FORMAT.toml) return 'TOML';
  if (format === FORMAT.xml) return 'XML';
  if (format === FORMAT.html) return 'HTML';
  if (dialect === DIALECT.jsonc) return 'JSONC';
  if (dialect === DIALECT.json5) return 'JSON5';
  return 'JSON';
}

/**
 * The facts from a record's last bytes (up to `ITEM_SIZE + TRAILER_SIZE`, ending at its end) and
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
      matches = decodeItem(tail, before, t.format).count;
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
  };
}

/**
 * The facts of the record a node gives (its first output), read once its size is known and again
 * with each new value; null while they aren't known, or when the value isn't a record
 */
export function useRecordFacts(
  node: string | null,
  enabled: boolean,
  query: boolean
): RecordFacts | null {
  const result = useEngineStore(s => (node ? s.results[node] : undefined));
  const size = enabled && result && !result.error ? result.size : null;
  const [facts, setFacts] = useState<{ key: unknown; facts: RecordFacts | null }>({
    key: null,
    facts: null,
  });

  useEffect(() => {
    if (!node || size === null || size < TRAILER_SIZE) return;
    let gone = false;
    const from = Math.max(0, size - TRAILER_SIZE - ITEM_SIZE);
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const r = client.request(node, undefined, from, size - from, { priority: PRIORITY });
      r.result.then(
        w => {
          if (!gone) setFacts({ key: result, facts: recordFactsOf(w.bytes, size, query) });
        },
        () => undefined
      );
    });
    return () => {
      gone = true;
    };
    // result: a new value (a new generation of the same size too)
  }, [node, size, query, result]);

  return facts.key === result && size !== null ? facts.facts : null;
}
