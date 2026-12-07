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
import { useEffect, useState } from 'react';
import {
  decodeItem,
  decodeTrailer,
  DIALECT,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
  TRAILER_UTF16BE,
  TRAILER_UTF16LE,
} from '@shared/tools/bitsmixer/record/record';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';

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
    ...(t.flags & TRAILER_SCATTERED ? { built: true } : {}),
  };
}

/**
 * The facts of the record a node gives, read once its size is known and again with each new
 * value; null while they aren't known, or when the value isn't a record. `port`: another output
 * than the node's first (Detect encoding's Candidates, Find bytes' Matches), whose
 * size is its own, learnt by its own window; before, the first output was read whatever port was
 * wired, so a Text view on Candidates read Encoding's 5 bytes and said "Reading…" for ever
 */
export function useRecordFacts(
  node: string | null,
  enabled: boolean,
  query: boolean,
  port?: string,
  /** Nothing new is asked while paused */
  paused = false
): RecordFacts | null {
  const result = useHeld(
    useEngineStore(s => (node ? s.results[node] : undefined)),
    paused
  );
  const firstSize = enabled && result && !result.error ? result.size : null;
  const ready = enabled && !!result && !result.error;
  const [facts, setFacts] = useState<{ key: unknown; facts: RecordFacts | null }>({
    key: null,
    facts: null,
  });

  useEffect(() => {
    if (!node || !ready) return;
    if (port === undefined && (firstSize === null || firstSize < TRAILER_SIZE)) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        // The port's own size: a window of its start says it once the value is complete
        const size =
          port === undefined
            ? (firstSize as number)
            : (await client.request(node, port, 0, 1, { priority: PRIORITY }).result).size;
        if (gone || size === null || size < TRAILER_SIZE) return;
        const from = Math.max(0, size - TRAILER_SIZE - ITEM_SIZE);
        const w = await client.request(node, port, from, size - from, { priority: PRIORITY })
          .result;
        if (!gone) setFacts({ key: result, facts: recordFactsOf(w.bytes, size, query) });
      } catch {
        // No value (an error, a new one on its way): the strip or the view says why
      }
    });
    return () => {
      gone = true;
    };
    // result: a new value (a new generation of the same size too)
  }, [node, port, ready, firstSize, query, result]);

  return facts.key === result && ready ? facts.facts : null;
}
